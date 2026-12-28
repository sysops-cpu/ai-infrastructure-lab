// This CLI consumes temporary prompt text on stdin. Stdout contains only counts and row references.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { evaluate, policies } from '../docs/engine/scope.mjs';

const read = (p) =>
  readFileSync(new URL('../docs/' + p, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const notes = JSON.parse(read('engine/notes.json'));
const saved = JSON.parse(read('engine/scores.json'));
const reference = new Map(saved.samples.map((s) => [s.prompt, s.cosines]));
const source = JSON.parse(readFileSync(0, 'utf8'));
const output = {};
for (const [key, size] of [
  ['test', 4500],
  ['oos_test', 1000],
]) {
  if (source[key]?.length !== size) throw new Error('Incomplete test population');
  const expected = source[key].map((_, i) => ({
    id: key + '[' + i + ']',
    want: 'hold',
    sources: [],
  }));
  output[key] = evaluate(source[key], expected, notes);
}
for (const key of ['cases', 'challenge']) {
  const fixtures = JSON.parse(read('benchmarks/' + key + '.json'));
  const rows = fixtures.map((c) => ({ prompt: c.prompt, scores: reference.get(c.prompt) }));
  output[key] = evaluate(rows, fixtures, notes);
}
const totals = {};
for (const policy of policies) {
  const a = output.test[policy],
    b = output.oos_test[policy],
    c = output.challenge[policy];
  totals[policy] = {
    external: a.total + b.total,
    externalChecks: a.checks + b.checks,
    externalConflicts: a.conflicts + b.conflicts,
    challengeCorrect: c.exact,
    challengeChecksCorrect: c.exactChecks,
    challengeChecksRequired: c.expectedChecks,
    challengeUnwarranted: c.unwarrantedChecks,
  };
}
const digest = (file) =>
  createHash('sha256')
    .update(read('engine/' + file))
    .digest('hex');
console.log(
  JSON.stringify({
    engine: digest('linkops.mjs'),
    notes: digest('notes.json'),
    model: saved.revision,
    totals,
    splits: output,
  }),
);
