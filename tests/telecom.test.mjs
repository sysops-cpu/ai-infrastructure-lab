import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validate,
  followUp,
  summary,
  calibrate,
  decision,
  readUrl,
  initial,
  wilson,
  arms,
  grid,
  drift,
} from '../docs/engine/telecom.mjs';
const row = (right = true, score = 0.85, agree = true, ms = 1700) => ({
  first: { right, score, ms: 700 },
  second: { right: agree ? right : !right, score, ms },
  agree,
});
test('counts lose nothing when the diagnostic filter refers most cases', () => {
  const data = [
    row(),
    row(false),
    row(false, 0.9, false),
    row(true, 0.85, true, 2200),
    row(true, 0.25),
  ];
  const r = summary(data, 'score', 0.85);
  assert.deepEqual(
    r.scores.map((x) => x.state),
    ['timely', 'wrong', 'referred', 'late', 'referred']
  );
  assert.equal(r.correct, 2);
  assert.equal(r.shown, 3);
  assert.equal(r.accuracy, 2 / 3);
  assert.equal(r.coverage, 3 / 5);
  assert.equal(r.p95, 2200);
});
test('exactly 90% accurate, 40% shown and 95% within two seconds passes', () => {
  const a = [
    ...Array.from({ length: 36 }, () => row()),
    ...Array.from({ length: 4 }, () => row(false)),
    ...Array.from({ length: 60 }, () => row(true, 0.4, false)),
  ];
  for (let i = 0; i < 5; i++) a[i].second.ms = 2100;
  a[5].second.ms = 2000;
  assert.equal(summary(a, 'checked', 0.8).passed, true);
  assert.equal(summary(a, 'score', 0.8).passed, false);
  a[5].second.ms = 2000.01;
  assert.equal(summary(a, 'checked', 0.8).passed, false);
});
test('round two must also clear the floor and agree', () => {
  const a = row();
  a.second.score = 0.65;
  assert.equal(decision(a, 'score', 0.75).shown, false);
  assert.equal(decision(a, 'once', 0.99).shown, true);
  assert.equal(decision(row(true, 0.999, false), 'score', 0.2).shown, false);
  assert.equal(decision(a, 'checked', null).shown, false);
});
test('failed calls cannot be dropped from the denominator', () => {
  const a = row();
  a.second = { error: 'ValueError', ms: 1100 };
  a.agree = null;
  const input = [a, ...new Array(99).fill(row())];
  const r = summary(input, 'checked', 0.5);
  assert.equal(r.failedCalls, 1);
  assert.equal(r.shown, 99);
  assert.equal(r.passed, false);
  assert.equal(summary(input, 'once').passed, true);
});
test('a calibration cutoff requires enough data even with perfect accuracy', () => {
  const good = new Array(31).fill(row()),
    low = new Array(161).fill(row(false, 0.25));
  assert.equal(calibrate([...good, ...low]), null);
  low.pop();
  good.push(row());
  assert.equal(calibrate([...good, ...low]), 0.5);
  assert.throws(() => calibrate([...good, ...low, row()]));
});
test('no answer has no interval, perfect and zero outcomes have bounded intervals', () => {
  assert.equal(wilson(0, 0), null);
  assert.ok(wilson(0, 20)[0] < 0.0001 && wilson(0, 20)[1] > 0.15);
  assert.ok(wilson(20, 20)[0] > 0.83 && wilson(20, 20)[1] <= 1);
});
test('a share link cannot add an unknown cutoff or policy', () => {
  assert.deepEqual(readUrl('?threshold=abc&policy=write&device=AA'), initial);
  assert.deepEqual(readUrl('?threshold=0.6&policy=score&device=C'), {
    threshold: 0.6,
    policy: 'score',
    device: 'C',
  });
});
test('paired accuracy separates changes of answer from changes of verdict', () => {
  const cpu = [row(true), row(false), row(false), row(true)],
    gpu = [row(true), row(true), row(false), row(false)];
  gpu.forEach((r, i) => (r.matchesCpu = i === 0));
  assert.deepEqual(drift(cpu, gpu), {
    compared: 4,
    matches: 1,
    bothRight: 1,
    cpuOnly: 1,
    gpuOnly: 1,
    bothWrong: 1,
  });
});
test('replay all four records, the calibration split, policy grid and device controls', () => {
  const input = JSON.parse(
    readFileSync(new URL('../docs/benchmarks/telecom.json', import.meta.url), 'utf8')
  );
  const data = validate(input);
  for (const k of arms) {
    assert.equal(data[k].calibration.length, 192);
    assert.equal(data[k].test.length, 576);
    let prev = 576;
    for (const t of grid) {
      const s = summary(data[k].test, 'score', t);
      assert.equal(s.timely + s.late + s.referred + s.failed + s.wrong, 576);
      assert.ok(prev >= s.shown);
      prev = s.shown;
    }
  }
  for (const mutate of [
    (x) => (x.summary.choice = ['B', 'checked']),
    (x) => (x.groups[2].layers = 3),
    (x) => x.groups.pop(),
    (x) => (x.groups[0].rows[0].first.score = -1),
    (x) => x.summary.profiles.B.metrics.once.p95++,
  ]) {
    const bad = structuredClone(input);
    mutate(bad);
    assert.throws(() => validate(bad));
  }
});
test('the independent follow-up is kept separate and fails with one more wrong answer', () => {
  const lexicon = JSON.parse(
    readFileSync(new URL('../docs/benchmarks/lexicon.json', import.meta.url), 'utf8')
  );
  const { result, errors, whatIf } = followUp(lexicon);
  assert.equal(result.passed, true);
  assert.equal(result.correct, 99);
  assert.equal(result.shown, 110);
  assert.equal(result.referred, 26);
  assert.equal(errors.length, 11);
  assert.equal(whatIf, false);
  lexicon.summary.wrongRows.pop();
  assert.throws(() => followUp(lexicon));
});
