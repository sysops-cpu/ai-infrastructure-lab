import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decide, readStream } from '../docs/engine/stream.mjs';

const read = (name) =>
  JSON.parse(
    readFileSync(new URL('../docs/benchmarks/stream-' + name + '.json', import.meta.url), 'utf8'),
  );
const slots = read('slots'),
  threads = read('threads');

test('the repeat uses identical prompts, model, server and test budgets', () => {
  for (const k of ['server', 'sha256', 'workload']) assert.equal(slots[k], threads[k]);
  assert.deepEqual(slots.summary.targets, threads.summary.targets);
  assert.equal(slots.rows.length + threads.rows.length, 864);
});

for (const data of [slots, threads]) {
  const axis = data.variable ?? 'slots';
  test('raw ' + axis + ' rows reproduce Python p95 and block decisions', () => {
    const view = decide(readStream(data));
    assert.equal(
      view.selected,
      data.summary[axis === 'slots' ? 'selectedSlots' : 'selectedBatchThreads'],
    );
    for (const row of view.trials) {
      const expected = data.summary.metrics[row.setting];
      for (const condition of ['burst', 'solo']) {
        const needed = expected[condition].pooled;
        assert.equal(row[condition].first, needed.p95FirstMs);
        assert.equal(row[condition].end, needed.p95EndMs);
        assert.equal(row[condition].completed, needed.complete);
        assert.equal(row[condition].total, 72);
      }
      assert.equal(
        row.blocksPassed,
        expected.burst.blocks.filter((b, i) => b.passes && expected.solo.blocks[i].passes).length,
      );
    }
  });
}
test('only the explicit what-if budget can change the original slot decision', () => {
  const data = readStream(slots);
  assert.equal(decide(data).selected, null);
  assert.equal(decide(data, 1000).selected, 4);
  assert.equal(decide(data, 1500).selected, 2);
  assert.equal(decide(data, 2000).selected, 1);
  assert.equal(decide(data, 860.619).selected, null);
  assert.equal(decide(data, 860.62).selected, 4);
  assert.equal(decide(data).selected, null);
  for (const value of [NaN, -1, 2201]) assert.throws(() => decide(data, value), RangeError);
});
test('incomplete, duplicated and corrupted browser data fail validation', () => {
  assert.throws(() => readStream({ rows: slots.rows.slice(1) }));
  const v = structuredClone(threads);
  v.rows[1] = v.rows[0];
  assert.throws(() => readStream(v));
  const bad = structuredClone(slots);
  bad.rows[0].endMs = 0;
  assert.throws(() => readStream(bad));
});
test('a request failure cannot improve the selected configuration', () => {
  const v = structuredClone(slots);
  v.rows[0].ok = false;
  assert.equal(decide(readStream(v), 2000).selected, 2);
});
