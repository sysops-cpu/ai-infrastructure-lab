import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readiness, verifyService, waves } from '../docs/engine/waves.mjs';

const read = (name) =>
  JSON.parse(readFileSync(new URL('../docs/benchmarks/' + name + '.json', import.meta.url)));
const first = read('arrivals'),
  second = read('readiness'),
  third = read('waves');

test('the failed release and failed startup change are not superseded by a new workload', () => {
  const r = verifyService(first, second, third);
  assert.equal(r.arrivals.highest, null);
  assert.equal(r.readiness.basic.missed, 3);
  assert.equal(r.readiness.extended.missed, 4);
  assert.equal(r.waves.next, true);
  assert.equal(r.waves.immediate.outcome.passed, false);
  assert.equal(r.waves.serial.outcome.passed, true);
});

test('identical question set with only four changed decision records', () => {
  const a = third.blocks.filter((x) => x.arm === 'immediate').flatMap((x) => x.waves);
  const b = third.blocks.filter((x) => x.arm === 'serial').flatMap((x) => x.waves);
  const changed = [];
  for (const [i, group] of a.entries())
    for (const [j, t] of group.entries()) {
      const r = b[i][j].result;
      if (r.route !== t.result.route || r.correct !== t.result.correct) {
        changed.push(i + 1);
        assert.equal(r.correct, true);
        assert.equal(t.result.route, 'deadline');
      }
    }
  assert.deepEqual(changed, [21, 21, 21, 21]);
});

test('arrival order, starts and one-worker exclusion are checked', () => {
  for (const mutate of [
    (d) => d.blocks[1].waves.pop(),
    (d) => (d.blocks[4].launch.layers = 20),
    (d) => (d.blocks[1].waves[0].find((t) => t.position === 2).begin_us = 0),
    (d) => (d.blocks[2].waves[2][1].position = 0),
    (d) => d.drills.stall.pop(),
    (d) => (d.drills.restart.layers = 0),
  ]) {
    const q = structuredClone(third);
    mutate(q);
    assert.throws(() => waves(q));
  }
});
test('a failed safety drill vetoes otherwise acceptable work', () => {
  const d = structuredClone(third);
  d.drills.stall[0].decision_us = 2000001;
  const result = waves(d);
  assert.equal(result.serial.outcome.passed, true);
  assert.equal(result.next, false);
});
test('a missed start cannot be removed to authorize a repeat', () => {
  const q = structuredClone(second);
  q.trials.shift();
  assert.throws(() => readiness(q));
  const r = structuredClone(second);
  r.repeat = true;
  assert.throws(() => readiness(r));
});
