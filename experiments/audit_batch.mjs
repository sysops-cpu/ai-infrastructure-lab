/** Apply the exact public decision policy after the timed CPU benchmark. */
import { readFileSync } from 'node:fs';
import { triage, exact } from '../docs/engine/linkops.mjs';
const read = (name) =>
  JSON.parse(readFileSync(new URL('../docs/' + name + '.json', import.meta.url), 'utf8'));
const notes = read('engine/notes');
const reports = [...read('benchmarks/cases'), ...read('benchmarks/challenge')];
const scoreMap = new Map(read('engine/scores').samples.map((s) => [s.prompt, s.cosines]));
const byID = new Map(reports.map((c) => [c.id, c]));
function classify(fixture, values) {
  const result = triage(fixture.prompt, notes, values, 'neural');
  return {
    status: result.status,
    sources: result.sources.map((s) => s.id).sort(),
    first: result.ranking[0].doc.id,
    correct: exact(result, fixture),
  };
}
const baseline = new Map(reports.map((c) => [c.id, classify(c, scoreMap.get(c.prompt))]));
const batch = JSON.parse(readFileSync(0, 'utf8'));
const observed = batch.map(({ id, values }) => {
  const fixture = byID.get(id),
    ref = baseline.get(id);
  if (!fixture || values.length !== notes.length) throw Error('Incomplete benchmark input');
  const cosines = Object.fromEntries(notes.map((doc, i) => [doc.id, values[i]]));
  const actual = classify(fixture, cosines);
  const drift = Math.max(
    ...notes
      .filter((d) => d.status === 'active')
      .map((d) => Math.abs(cosines[d.id] - scoreMap.get(fixture.prompt)[d.id])),
  );
  const same = ref.status === actual.status && ref.sources.join(',') === actual.sources.join(',');
  return {
    same,
    drift: +drift.toFixed(6),
    correct: actual.correct,
    top1: ref.first === actual.first,
    unwanted: fixture.want !== 'check' && actual.status === 'check',
    ...(same ? {} : { ref, actual }),
  };
});
process.stdout.write(JSON.stringify(observed));
