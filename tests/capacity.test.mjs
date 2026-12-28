import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { base, compare, cost, designs, quantile, replay, trace } from '../docs/engine/capacity.mjs';
import { plans } from '../docs/engine/scenarios.mjs';

const job = (at, service, first = 0.1) => ({ at, peak: true, first, service });
const single = { count: 1 };
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-7);

test('replica availability adds waiting time to first-token latency', () => {
  const r = replay([job(0, 1), job(0.5, 1)], single, base);
  close(r.p95, 600);
  assert.equal(r.complete, 2);
  close(r.busy, 2);
});
test('over-budget jobs do not consume capacity or vanish from the denominator', () => {
  const r = replay([job(0, 3), job(0.1, 8), job(1, 1)], single, base);
  assert.equal(r.rejects, 1);
  assert.equal(r.complete, 2);
  assert.equal(r.attempts, 3);
  close(r.busy, 4);
  close(r.completion, 200 / 3);
  assert.equal(r.pass, false);
});
test('a job starting at exactly the queue limit is admitted', () => {
  const r = replay([job(0, 2), job(0, 1)], single, base);
  assert.equal(r.rejects, 0);
  close(r.p95, 2100);
});
test('available sixth lane accepts a job within its scheduled interval', () => {
  const trial = (at) => replay([job(at, 5), job(at, 2)], { count: 1, timed: true }, base);
  assert.equal(trial(1199).rejects, 1);
  assert.equal(trial(1200).rejects, 0);
  assert.equal(trial(2098).rejects, 0);
  assert.equal(trial(2099).rejects, 1);
  assert.equal(trial(2100).rejects, 1);
});
test('empty burst cannot produce an eligible design', () => {
  const r = replay([], single, base);
  assert.equal(r.p95, null);
  assert.equal(r.pass, false);
});
test('nearest rank is stable at a tail boundary', () => {
  assert.equal(quantile([100, ...Array(19).fill(50)], 0.95), 50);
  assert.equal(quantile([100, ...Array(18).fill(50)], 0.95), 100);
});
test('time shift preserves the same peak service and arrival gaps', () => {
  const peak = (c) => trace(c, 771).filter((r) => r.peak);
  const a = peak(base),
    b = peak(plans.late);
  assert.equal(a.length, b.length);
  a.forEach((v, i) => {
    close(b[i].at - v.at, 300);
    assert.equal(b[i].service, v.service);
  });
});
test('seed reproducibility and separation', () => {
  assert.deepEqual(trace(base, 31), trace(base, 31));
  assert.notEqual(trace(base, 31)[0].at, trace(base, 32)[0].at);
});
test('invalid parameters fail before simulation', () => {
  for (const invalid of [
    { peak: 0 },
    { steady: 6 },
    { price: NaN },
    { lead: -0.1 },
    { offset: 30 },
  ]) {
    assert.throws(() => trace({ ...base, ...invalid }, 5), RangeError);
  }
  assert.throws(() => trace(base, 0), RangeError);
  assert.throws(() => compare(base, [3, 3]));
  assert.throws(() => replay([job(2, 1), job(0, 1)], single, base));
});
test('billing includes the five paid warm-up minutes', () => {
  close(cost(designs[2], base), 14040);
  close(cost(designs[2], { ...base, premium: 3 }), cost(designs[1], base));
});
test('a lower hourly bill cannot override the pass threshold', () => {
  assert.equal(compare(plans.planned).decision, 'window');
  assert.equal(compare(plans.late).decision, 'six');
  assert.equal(compare(plans.long).decision, null);
  assert.equal(compare(plans.light).decision, 'five');
  assert.equal(compare(plans.premium).decision, 'six');
});
test('regenerate each published scenario using the audited input settings', () => {
  const saved = JSON.parse(readFileSync(new URL('../results/capacity.json', import.meta.url)));
  for (const [name, { config, decision, options }] of Object.entries(saved.experiments)) {
    assert.deepEqual(plans[name], config);
    const out = compare(config);
    assert.equal(out.decision, decision);
    out.options.forEach((item, i) => {
      for (const prop of ['attempts', 'passes', 'rejected', 'id', 'eligible'])
        assert.equal(item[prop], options[i][prop]);
      for (const prop of ['cost', 'p95', 'completion'])
        assert.ok(Math.abs(item[prop] - options[i][prop]) < 1e-5);
    });
  }
});
