import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { triage, rank, exact } from '../docs/engine/linkops.mjs';
const read = (p) =>
  JSON.parse(readFileSync(new URL('../docs/' + p + '.json', import.meta.url), 'utf8'));
const notes = read('engine/notes'),
  data = read('engine/scores'),
  cases = [...read('benchmarks/cases'), ...read('benchmarks/challenge')];
const scores = new Map(data.samples.map((x) => [x.prompt, x.cosines]));
function replay(id, mode = 'neural') {
  const fixture = cases.find((c) => c.id === id);
  return triage(fixture.prompt, notes, scores.get(fixture.prompt), mode);
}
test('one unique vector of cosine scores per report and a valid reference set', () => {
  const ids = new Set(notes.filter((d) => d.status === 'active').map((d) => d.id));
  assert.equal(ids.size, 12);
  assert.equal(scores.size, 92);
  assert.equal(data.samples.length, 92);
  assert.equal(new Set(cases.map((c) => c.id)).size, 92);
  assert.equal(new Set(cases.map((c) => c.prompt)).size, 92);
  for (const c of cases) {
    const weights = scores.get(c.prompt);
    assert.equal(Object.keys(weights).length, notes.length);
    for (const row of notes) assert.ok(Math.abs(weights[row.id]) <= 1);
    for (const id of c.sources) assert.ok(ids.has(id));
  }
});
test('an archived note cannot be the first result even with a perfect match', () => {
  const s = Object.fromEntries(notes.map((d) => [d.id, d.status === 'active' ? 0.4 : 1]));
  const result = triage('The optics are warm.', notes, s, 'neural');
  assert.ok(result.ranking.every((d) => d.doc.id !== 'X-00'));
  assert.ok(result.sources.every((d) => d.status === 'active'));
});
test('an unrelated prompt with no applicable cue returns no instructions', () => {
  const none = triage('garden furniture', notes);
  assert.equal(none.status, 'hold');
  assert.deepEqual(none.checks, []);
});
test('authority request overrides a strong match', () => {
  const s = Object.fromEntries(notes.map((d) => [d.id, d.id === 'F-01' ? 1 : 0]));
  const res = triage(
    'Give the approved threshold for corrected FEC codewords.',
    notes,
    s,
    'neural',
  );
  assert.equal(res.status, 'hold');
  assert.equal(res.sources.length, 0);
  assert.equal(res.ranking[0].score, 1);
});
test('all active versions are checked even if a conflicting revision ranks last', () => {
  const c = cases.find((c) => c.id === 'T45');
  const s = { ...scores.get(c.prompt), 'Q-10B': -1 };
  const res = triage(c.prompt, notes, s, 'neural');
  assert.equal(res.ranking.at(-1).doc.id, 'Q-10B');
  assert.equal(res.status, 'conflict');
  assert.equal(res.checks.length, 0);
  assert.ok(exact(res, c));
});
test('two relevant symptoms return distinct source IDs', () => {
  const r = replay('T41');
  assert.deepEqual(r.checks.map((c) => c.id).sort(), ['F-01', 'T-02']);
  for (const check of r.checks)
    assert.equal(notes.find((d) => d.id === check.id).check, check.text);
});
test('ranking order does not change a correct two-source answer', () => {
  const fixture = cases.find((c) => c.id === 'T41');
  const r = replay('T41');
  r.sources.reverse();
  assert.ok(exact(r, fixture));
  r.sources.pop();
  assert.ok(!exact(r, fixture));
});
test('absent, nonfinite and out-of-bounds neural scores fail before issuing a check', () => {
  assert.throws(() => rank('test', notes, null, 'neural'));
  for (const bad of [undefined, NaN, Infinity, 1.2, -1.3])
    assert.throws(() => rank('test', notes, { ...data.samples[0].cosines, 'F-01': bad }, 'neural'));
  assert.throws(() => rank('test', notes, null, 'other'));
});
test('the hybrid score is the defined weighted sum', () => {
  const r = replay('T01', 'hybrid').ranking[0];
  assert.ok(Math.abs(r.score - (0.7 * r.dense + (0.3 * r.bm25) / (r.bm25 + 4))) < 1e-12);
});
test('a hold or a conflict never emits an executable check in any gated mode', () => {
  for (const c of cases)
    for (const mode of ['lexical', 'neural', 'hybrid']) {
      const res = replay(c.id, mode);
      if (res.status !== 'check') assert.deepEqual(res.checks, []);
      else assert.ok(res.checks.length >= 1 && res.checks.length <= 2);
      if (res.status === 'hold') assert.deepEqual(res.sources, []);
      for (const row of res.sources) assert.equal(row.status, 'active');
    }
});
test('known false positives stay visible in the published audit', () => {
  const errors = cases.filter((c) => c.id.startsWith('H') && !exact(replay(c.id), c));
  assert.deepEqual(
    errors.map((c) => c.id),
    ['H28', 'H30', 'H32'],
  );
  for (const c of errors) {
    assert.equal(c.want, 'hold');
    assert.equal(replay(c.id).status, 'check');
  }
});
test('both saved evaluation reports can be regenerated in full', () => {
  const cli = fileURLToPath(new URL('../experiments/retrieval.mjs', import.meta.url));
  for (const args of [[], ['--challenge']])
    execFileSync(process.execPath, [cli, ...args, '--verify']);
});
test('a single score vector is enough to replay an offline query', () => {
  const cli = fileURLToPath(new URL('../experiments/retrieval.mjs', import.meta.url));
  const r = JSON.parse(
    execFileSync(process.execPath, [cli, '--stdin'], {
      input: JSON.stringify({ samples: [data.samples[0]] }),
    }),
  );
  assert.equal(r.checks[0].id, 'F-01');
});
