import { readFileSync, writeFileSync } from 'node:fs';
import { triage, exact } from '../docs/engine/linkops.mjs';
const read = (f) => JSON.parse(readFileSync(new URL('../' + f, import.meta.url), 'utf8'));
const docs = read('docs/engine/notes.json');
if (process.argv.includes('--stdin')) {
  const sample = JSON.parse(readFileSync(0, 'utf8')).samples[0];
  const result = triage(sample.prompt, docs, sample.cosines);
  console.log(JSON.stringify(result, null, 2));
} else {
  const challenge = process.argv.includes('--challenge');
  const cases = read(challenge ? 'docs/benchmarks/challenge.json' : 'docs/benchmarks/cases.json');
  const { model, revision, samples } = read('docs/engine/scores.json');
  const scores = new Map(samples.map((q) => [q.prompt, q.cosines]));
  if (scores.size !== samples.length || cases.some((x) => !scores.has(x.prompt)))
    throw new Error('Regenerate scores for this fixture set');
  const metrics = {
    model,
    revision,
    cases: cases.length,
    answers: cases.filter((c) => c.want === 'check').length,
    strategies: {},
  };
  for (const label of ['always-nearest', 'lexical', 'neural', 'hybrid']) {
    const errors = [];
    let issued = 0,
      overserved = 0,
      top3 = 0,
      expected = 0,
      abstentions = 0;
    for (const c of cases) {
      const result = triage(
        c.prompt,
        docs,
        scores.get(c.prompt),
        label === 'always-nearest' ? 'neural' : label,
      );
      const output =
        label === 'always-nearest' ? { status: 'check', sources: [result.ranking[0].doc] } : result;
      const topIDs = result.ranking.slice(0, 3).map((r) => r.doc.id);
      expected += c.sources.length;
      top3 += c.sources.filter((s) => topIDs.includes(s)).length;
      issued += Number(output.status === 'check');
      overserved += Number(c.want !== 'check' && output.status === 'check');
      abstentions += Number(c.want === 'check' && output.status === 'hold');
      if (!exact(output, c))
        errors.push({
          id: c.id,
          status: output.status,
          sources: output.sources.map((d) => d.id),
          expected: c.want,
          want: c.sources,
        });
    }
    const row = {
      passed: cases.length - errors.length,
      issued,
      overserved,
      abstentions,
      top3,
      expected,
      errors,
    };
    metrics.strategies[label] = row;
    console.log(
      label,
      row.passed,
      'exact,',
      overserved,
      'unwarranted,',
      abstentions,
      'missed,',
      top3 + '/' + expected,
      'sources at 3.',
      errors.map((o) => o.id).join(' '),
    );
  }
  const path = new URL(
    challenge ? '../results/challenge.json' : '../results/retrieval.json',
    import.meta.url,
  );
  const body = JSON.stringify(metrics, null, 2) + '\n';
  if (process.argv.includes('--save')) writeFileSync(path, body);
  if (process.argv.includes('--verify') && body !== readFileSync(path, 'utf8'))
    throw new Error('Metrics drift');
}
