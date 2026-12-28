import { triage, exact } from './linkops.mjs';

const decision = (result) => ({
  action: result.status,
  sources: result.sources.map((s) => s.id).sort(),
});
export function compareCase(fixture, notes, baseline, fresh) {
  const query = fixture.prompt;
  const cpu = triage(query, notes, baseline, 'neural');
  const device = triage(query, notes, fresh.scores, 'neural');
  const expected = { action: fixture.want, sources: [...fixture.sources].sort() };
  const reference = decision(cpu);
  return {
    id: fixture.id,
    expected,
    cpu: reference,
    device: decision(device),
    agrees: exact(device, { want: reference.action, sources: reference.sources }),
    cpuCorrect: exact(cpu, fixture),
    correct: exact(device, fixture),
    topChanged: cpu.ranking[0].doc.id !== device.ranking[0].doc.id,
    maxDelta: Number(
      Math.max(...device.ranking.map((row) => Math.abs(row.dense - baseline[row.doc.id]))).toFixed(
        6,
      ),
    ),
    timeMs: Number(fresh.timeMs.toFixed(3)),
  };
}

export function summarize(rows) {
  if (!rows.length || new Set(rows.map((row) => row.id)).size !== rows.length)
    throw new Error('A comparison requires unique reports');
  const times = rows.map((r) => r.timeMs).sort((a, b) => a - b);
  if (times.some((t) => !Number.isFinite(t) || t < 0)) throw new Error('Invalid run time');
  const ids = (predicate) => rows.filter(predicate).map((r) => r.id);
  return {
    cases: rows.length,
    changed: ids((r) => !r.agrees),
    deviceMisses: ids((r) => !r.correct),
    cpuMisses: ids((r) => !r.cpuCorrect),
    topChanged: ids((r) => r.topChanged),
    maxDelta: Math.max(...rows.map((r) => r.maxDelta)),
    p50Ms: times[Math.ceil(0.5 * times.length) - 1],
    p95Ms: times[Math.ceil(0.95 * times.length) - 1],
  };
}

// Scoring receives only a prompt. Expected actions and evidence IDs are used afterwards.
export async function audit({ score, notes, fixtures, reference, onProgress = () => {} }) {
  const rows = [];
  for (const fixture of fixtures) {
    const baseline = reference.get(fixture.prompt);
    if (!baseline) throw new Error('Missing CPU reference');
    const fresh = await score(fixture.prompt);
    rows.push(compareCase(fixture, notes, baseline, fresh));
    onProgress(rows.length);
  }
  return { summary: summarize(rows), rows };
}
