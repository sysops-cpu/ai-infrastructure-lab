import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { triage } from '../docs/engine/linkops.mjs';
const read = (p) => JSON.parse(readFileSync(new URL('../' + p + '.json', import.meta.url), 'utf8'));
const fixtures = [...read('docs/benchmarks/cases'), ...read('docs/benchmarks/challenge')];
const notes = read('docs/engine/notes');
const drift = read('results/drift');
const neighbors = read('docs/engine/neighbors');
const cli = fileURLToPath(new URL('../experiments/audit_batch.mjs', import.meta.url));
const evalRows = (rows) =>
  JSON.parse(execFileSync(process.execPath, [cli], { input: JSON.stringify(rows) }));
test('replay all 84 changed outcomes with the original public rules', () => {
  const results = evalRows(
    drift.map((e) => ({ id: e.report, values: notes.map((n) => e.cosines[n.id]) })),
  );
  assert.equal(results.length, 84);
  for (const [i, r] of results.entries()) {
    assert.equal(r.same, false);
    assert.deepEqual(r.ref, drift[i].before);
    assert.deepEqual(r.actual, drift[i].after);
  }
});
test('the mixed example matches the first recorded change for that group', () => {
  const example = drift.find(
    (d) => d.epoch === 0 && d.size === 4 && d.batch === 38 && d.position === 1,
  );
  assert.equal(example.report, 'T06');
  assert.deepEqual(neighbors[3].cosines, example.cosines);
});
test('changing neighboring reports can change the action without changing the top note', () => {
  const example = fixtures.find((c) => c.id === 'T06');
  const controls = neighbors.map((row) => triage(example.prompt, notes, row.cosines, 'neural'));
  assert.deepEqual(
    controls.map((r) => r.status),
    ['check', 'check', 'check', 'hold', 'hold'],
  );
  assert.ok(controls.every((r) => r.ranking[0].doc.id === 'T-02'));
  assert.equal(neighbors[2].width, neighbors[3].width);
  assert.equal(neighbors[2].ids.length, neighbors[3].ids.length);
  assert.deepEqual([...neighbors[3].ids].reverse(), neighbors[4].ids);
});
