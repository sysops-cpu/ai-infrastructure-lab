import { triage, exact } from './linkops.mjs';

export const policies = ['lexical', 'neural', 'hybrid', 'agreement'];

export function agreement(neural, lexical) {
  if (exact(neural, { want: lexical.status, sources: lexical.sources.map((x) => x.id) }))
    return neural;
  return { status: 'hold', sources: [] };
}

export function comparePolicies({ prompt, scores }, notes) {
  const methods = Object.fromEntries(
    policies.slice(0, 3).map((key) => [key, triage(prompt, notes, scores, key)]),
  );
  methods.agreement = agreement(methods.neural, methods.lexical);
  return methods;
}

export function measurePolicy(predictions, fixtures) {
  if (!fixtures.length || predictions.length !== fixtures.length)
    throw new Error('One prediction per fixture required');
  const report = {
    total: fixtures.length,
    exact: 0,
    expectedChecks: 0,
    exactChecks: 0,
    checks: 0,
    holds: 0,
    conflicts: 0,
    unwarrantedChecks: 0,
    errors: [],
  };
  for (let i = 0; i < fixtures.length; i++) {
    const expected = fixtures[i],
      result = predictions[i];
    const right = exact(result, expected);
    if (!['check', 'hold', 'conflict'].includes(result.status)) throw new Error('Invalid action');
    if (expected.want === 'check') {
      report.expectedChecks++;
      if (right) report.exactChecks++;
    }
    if (right) report.exact++;
    else
      report.errors.push({
        id: expected.id,
        action: result.status,
        notes: result.sources.map((d) => d.id),
      });
    report[result.status + 's']++;
    if (expected.want !== 'check' && result.status === 'check') report.unwarrantedChecks++;
  }
  return report;
}

export function evaluate(rows, fixtures, notes) {
  const scored = rows.map((q) => comparePolicies(q, notes));
  return Object.fromEntries(
    policies.map((method) => [
      method,
      measurePolicy(
        scored.map((s) => s[method]),
        fixtures,
      ),
    ]),
  );
}
