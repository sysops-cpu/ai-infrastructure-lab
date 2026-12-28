import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  HEADER,
  PERIOD,
  sampleTerms,
  sampleFiles,
  assess,
  decide,
  maxOffer,
  parseCounts,
  freezeTerms,
  TARGETS,
} from '../experiments/workshop/core.mjs';
import { windows, WEEK } from '../docs/engine/fleet.mjs';
test('a good sizing file can still be followed by a bad holdout', () => {
  const [sizing, later] = sampleFiles.map((t) => parseCounts(t, 64));
  const a = assess(sampleTerms, sizing),
    b = assess(sampleTerms, later);
  assert.equal(maxOffer(sampleTerms, sizing), 60);
  assert.equal(a.passed, true);
  assert.equal(b.passed, false);
  assert.equal(b.lost, 740);
  assert.equal(b.missing, 880);
  assert.equal(b.longest, 740);
  assert.equal(b.budget, 604.8);
  assert.equal(decide(a, b), 'Decline this commitment');
  assert.equal(decide(a, a, true), 'Verify that the periods are distinct');
  assert.equal(assess({ ...sampleTerms, calendar: 'pooled' }, later).passed, true);
});
test('files with gaps, overlaps, partial weeks, unsafe cells or metadata cannot reach a verdict', () => {
  for (const body of [
    '',
    '0,3,2\n4,604800,0',
    '0,600,0\n599,604800,0',
    '1,604800,0',
    '0,0,1',
    '0,604800,65',
    '0,604800,2,extra',
    '0,604800,-1',
    '0,604800,1.3',
    '0,604800,=1',
    '0,604800,<b>',
    '0,10,01',
    '0,604799,1',
    '0,604800,1\n\n',
    '0,63504000,1',
    '0,604800,2\n0,604800,0',
  ])
    assert.throws(() => parseCounts(HEADER + '\n' + body, 64));
  assert.throws(() => parseCounts('t,end_s,offline\n0,604800,1', 64));
  assert.deepEqual(parseCounts('\uFEFF' + HEADER + '\r\n0,800,1\r\n800,604800,1\r\n', 64), [
    [0, 604800, 1],
  ]);
});
test('valid terms are immutable and malformed targets do not round', () => {
  const t = freezeTerms('64', '60', '9990', 'weekly');
  assert.throws(() => (t.offer = 61));
  for (const terms of [
    ['3', '4', '9990', 'weekly'],
    ['100001', '1', '9990', 'weekly'],
    ['1', '1', '9991', 'weekly'],
    ['4', '2', '9990', 'daily'],
    ['1', '1e0', '9990', 'weekly'],
    ['0', '0', '9990', 'weekly'],
  ])
    assert.throws(() => freezeTerms(...terms));
});
test('seconds do not round down at the availability boundary', () => {
  for (const seconds of [604, 605]) {
    const s = [
      [0, seconds, 7],
      [seconds, PERIOD, 0],
    ];
    const r = assess(sampleTerms, s);
    assert.equal(r.passed, seconds === 604);
    assert.equal(r.missing, 3 * seconds);
  }
  assert.equal(maxOffer(sampleTerms, [[0, PERIOD, 64]]), 0);
  assert.equal(maxOffer(sampleTerms, [[0, PERIOD, 0]]), 64);
});
test('a continuous shortage can span two weekly budgets', () => {
  const w = PERIOD;
  const r = assess(sampleTerms, [
    [0, w - 590, 4],
    [w - 590, w + 590, 5],
    [w + 590, w * 2, 0],
  ]);
  assert.equal(r.longest, 1180);
  assert.equal(r.episodes, 1);
  assert.equal(r.passed, true);
  assert.deepEqual(r.weeks, [590, 590]);
});
test('when expressed in whole seconds and trace units, the two implementations agree', () => {
  let seed = 124;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const countWeeks = 5;
  // 25 units of 8.64 seconds are exactly 216 seconds.
  const ticks = countWeeks * WEEK;
  const spans = [];
  for (let a = 0; a < ticks;) {
    const b = Math.min(ticks, a + (1 + Math.floor(rand() * 30)) * 25);
    spans.push([a, b, Math.floor(rand() * 38)]);
    a = b;
  }
  const seconds = spans.map(([a, b, n]) => [(a / 25) * 216, (b / 25) * 216, n]);
  const w = { spans, begin: 0, end: ticks };
  for (const target of TARGETS)
    for (const period of ['pooled', 'weekly']) {
      const result = maxOffer({ fleet: 400, target, calendar: period }, seconds);
      for (let offer = 360; offer <= 400; offer++) {
        const a = assess({ fleet: 400, offer, target, calendar: period }, seconds);
        const b = windows(w, { target, offer, period });
        assert.equal(a.longest, (b.longest / 25) * 216);
        assert.equal(a.badWeeks, b.missed);
        assert.equal(a.missing, (b.shortfall / 25) * 216);
        assert.equal(a.passed, b.pass);
        assert.equal(a.passed, offer <= result);
      }
    }
});
test('the shipped file is reproducible, local-only and both embedded blocks match their policy', () => {
  const build = fileURLToPath(new URL('../experiments/workshop/build.mjs', import.meta.url));
  execFileSync(process.execPath, [build, '--check']);
  const html = readFileSync(
    new URL('../docs/fleet/workshop.html', import.meta.url),
    'utf8'
  ).replaceAll('\r\n', '\n');
  for (const tag of ['script', 'style']) {
    const code = html.split('<' + tag + '>')[1].split('</' + tag + '>')[0];
    assert.ok(
      html.includes(
        tag + "-src 'sha256-" + createHash('sha256').update(code).digest('base64') + "'"
      )
    );
  }
  assert.match(html, /connect-src 'none'/);
  assert.doesNotMatch(
    html,
    /\b(?:indexedDB|localStorage|sessionStorage|fetch|WebSocket|sendBeacon)\b|\bhttps?:\/\//
  );
});
