import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  compare,
  covered,
  defaults,
  duration,
  exposure,
  fromSearch,
  presets,
  targets,
  validate,
  windows,
  WEEK,
} from '../docs/engine/fleet.mjs';
const recorded = JSON.parse(
  readFileSync(new URL('../docs/benchmarks/fleet.json', import.meta.url), 'utf8')
);
test('browser recomputes the three preselected proposals from raw anonymous spans', () => {
  const data = validate(recorded);
  assert.deepEqual(
    presets.map((offer) => compare(data, { ...defaults, offer }).count),
    [0, 0, 2]
  );
  const r = compare(data, defaults).records[1];
  assert.equal(r.breach, 3912);
  assert.equal(r.episodes, 1);
  assert.equal(r.worst, 8);
  assert.equal(r.omit, true);
  assert.equal(duration(r.breach), '9 h 23 min');
  assert.equal(duration(r.budget), '3 h 32 min');
});
test('changing the accounting period can reverse a sizing decision', () => {
  const cfg = { ...defaults, offer: 367, period: 'weekly' };
  const result = compare(recorded, cfg);
  assert.equal(result.count, 1);
  assert.equal(result.locked, false);
  assert.equal(result.records[0].pooled, true);
  assert.equal(result.records[0].missed, 1);
  assert.equal(result.records[0].worst, 11);
  assert.equal(result.records[0].budget, 70);
});
test('exact time and spare limits count as passes', () => {
  assert.equal(covered(1000, 1, 9990), true);
  assert.equal(covered(999, 1, 9990), false);
  assert.equal(covered(1000, 0, 10000), true);
  assert.equal(covered(100000, 1, 10000), false);
  assert.equal(exposure([[0, 10, 22]], 22).breach, 0);
  assert.equal(duration(0), '0 min');
  assert.equal(duration(1), '9 sec');
});
test('crossing a week does not split the overall continuous episode', () => {
  const spans = [
    [0, WEEK - 10, 22],
    [WEEK - 10, WEEK + 9, 24],
    [WEEK + 9, WEEK * 2, 1],
  ];
  const r = windows({ spans, begin: 0, end: WEEK * 2 }, defaults);
  assert.equal(r.longest, 19);
  assert.equal(r.shortfall, 38);
  assert.deepEqual(
    r.weeks.map((w) => w.breach),
    [10, 9]
  );
});
test('every slider position and target preserves time and monotonicity', () => {
  for (const w of Object.values(recorded.windows)) {
    for (const target of targets) {
      let prev = 0;
      for (let offer = 360; offer <= 400; offer++) {
        const r = windows(w, { ...defaults, target, offer });
        assert.ok(r.breach >= prev);
        assert.equal(
          r.breach,
          r.weeks.reduce((s, v) => s + v.breach, 0)
        );
        assert.equal(
          r.shortfall,
          r.weeks.reduce((s, v) => s + v.shortfall, 0)
        );
        assert.ok(r.missed || r.pooled);
        prev = r.breach;
      }
    }
  }
});
test('sharing an invalid scenario cannot bypass the control ranges', () => {
  assert.deepEqual(fromSearch('?offer=399&target=9999&period=weekly'), {
    offer: 399,
    target: 9999,
    period: 'weekly',
  });
  assert.deepEqual(fromSearch('?offer=401&target=10001&period=bad'), defaults);
  assert.deepEqual(fromSearch('?offer=3.9e2&target=1&period=%3Cdiv%3E'), defaults);
  assert.throws(() => windows(recorded.windows.sizing, { ...defaults, offer: 401 }));
});
test('malformed intervals, incorrect reports and excessive sensitivity results fail closed', () => {
  for (const mutate of [
    (x) => x.windows.sizing.spans[1][0]++,
    (x) => x.windows.sizing.reports[1].breach++,
    (x) => (x.windows.evaluation.spans[1][2] = -1),
    (x) => (x.exploratory[1].evaluation = 3913),
    (x) => x.proposals.reverse(),
  ]) {
    const bad = structuredClone(recorded);
    mutate(bad);
    assert.throws(() => validate(bad));
  }
});
