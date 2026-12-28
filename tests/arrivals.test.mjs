import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calculate, verifyTraffic, rates } from '../docs/engine/arrivals.mjs';

const record = JSON.parse(
  readFileSync(new URL('../docs/benchmarks/arrivals.json', import.meta.url))
);
test('derive each rate and the failover drills from all anonymous records', () => {
  const summary = verifyTraffic(record);
  assert.deepEqual(summary, record.summary);
  for (const r of rates) {
    const v = summary.rates[r];
    assert.equal(v.arrivals, 136);
    assert.equal(
      Object.values(v.counts).reduce((a, b) => a + b),
      136
    );
    assert.equal(v.correct + v.wrong, v.counts.shown);
  }
});

test('a withheld answer, missing prompt or late suggestion cannot inflate the outcome', () => {
  for (const mutate of [
    (x) => x.blocks.pop(),
    (x) => x.blocks.reverse(),
    (x) => x.blocks[0].rows.pop(),
    (x) => (x.blocks[0].rows[0].choice = 2),
    (x) => (x.drills.stall[0].correct = true),
    (x) => (x.drills.loss[0].route = 'shown'),
    (x) => (x.drills.recovery[0].route = 'shown'),
    (x) => x.summary.rates['1'].correct++,
    (x) => (x.starts[1].layers = 0),
  ]) {
    const copy = structuredClone(record);
    mutate(copy);
    assert.throws(() => verifyTraffic(copy));
  }
});

const item = {
  arrival_us: 15,
  decision_us: 500000,
  route: 'shown',
  correct: true,
  valid: 2,
  attempts: 2,
  worker_us: 499995,
  worker_result: 'shown',
};
const deprioritized = {
  arrival_us: 10,
  decision_us: 20,
  route: 'overload',
  correct: null,
  valid: 0,
  attempts: 0,
  worker_us: null,
  worker_result: null,
};
test('fast rejection cannot pass a service test despite good answer accuracy', () => {
  const all = Array(9).fill(item);
  const result = calculate([...all, deprioritized]);
  assert.deepEqual(result.checks, { quality: true, coverage: true, time: true, service: false });
  assert.equal(result.passed, false);
  const none = calculate([deprioritized]);
  assert.equal(none.shown_p95_us, null);
  assert.equal(none.checks.quality, false);
});
test('latency on all arrivals is distinct from latency on displayed answers', () => {
  const r = calculate([...Array(19).fill(deprioritized), item]);
  assert.equal(r.p95_us, 20);
  assert.equal(r.shown_p95_us, 500000);
  assert.equal(r.checks.coverage, false);
});
test('both answers are mandatory and a deadline result cannot be released', () => {
  assert.throws(() => calculate([{ ...item, valid: 1 }]));
  assert.throws(() => calculate([{ ...item, decision_us: 1850000 }]));
  assert.throws(() => calculate([{ ...deprioritized, worker_us: 9999 }]));
});
