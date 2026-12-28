export const names = { A: '0.5B · CPU', B: '0.5B · GPU', C: '7B · CPU', D: '7B · GPU' };
export const topics = ['Terminology', 'Standards overview', 'Standards specifications'];
export const arms = Object.keys(names);
export const grid = [0, 0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.925, 0.95, 0.975, 0.99];
export const policies = ['once', 'agreement', 'score'];
export const initial = { device: 'D', policy: 'once', threshold: 0.99 };
const orders = ['ABDC', 'BCAD', 'CDBA', 'DACB'];
const success = (r) => !Object.hasOwn(r, 'error');
const assert = (condition) => {
  if (!condition) throw Error('Inconsistent trial data');
};
const integer = Number.isSafeInteger;
const finite = Number.isFinite;
const valid = (r) => success(r) && r.right;
export function readUrl(src) {
  const s = new URLSearchParams(src),
    device = s.get('device'),
    policy = s.get('policy'),
    score = s.get('threshold');
  return {
    device: arms.includes(device) ? device : initial.device,
    policy: policies.includes(policy) ? policy : initial.policy,
    threshold: score && grid.includes(+score) ? +score : initial.threshold,
  };
}
export function decision(row, policy, t) {
  const single = policy === 'once';
  const ok = success(row.first) && (single || success(row.second));
  const ms = (single ? row.first : row.second).ms;
  const shown =
    ok &&
    (single || Boolean(row.agree && t != null && row.first.score >= t && row.second.score >= t));
  const right = shown && row.first.right;
  const state = !ok
    ? 'failed'
    : !shown
      ? 'referred'
      : !right
        ? 'wrong'
        : ms > 2000
          ? 'late'
          : 'timely';
  return { state, ms, shown, right };
}
export function wilson(right, n) {
  if (!n) return null;
  const z = 1.959963984540054,
    p = right / n,
    q = (z * z) / n,
    rad = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (p + q / 2 - rad) / (1 + q)), Math.min(1, (p + q / 2 + rad) / (1 + q))];
}
export function summary(rows, policy, threshold = 0) {
  assert(policies.includes(policy) || policy === 'checked');
  assert(rows.length);
  const result = { timely: 0, late: 0, wrong: 0, referred: 0, failed: 0 };
  const scores = rows.map((r) => decision(r, policy, policy === 'agreement' ? 0 : threshold));
  const ms = scores.map((x) => x.ms).sort((a, b) => a - b);
  for (const x of scores) result[x.state]++;
  const n = rows.length,
    correct = result.timely + result.late,
    shown = correct + result.wrong;
  const errors = rows.reduce(
    (s, row) => s + Number(!success(row.first)) + Number(policy !== 'once' && !success(row.second)),
    0
  );
  const p95 = ms[Math.ceil(0.95 * n) - 1];
  const eligible = policy === 'once' || (policy === 'checked' && threshold != null);
  const conditions = [
    shown > 0 && 10 * correct >= 9 * shown,
    5 * shown >= 2 * n,
    p95 <= 2000,
    !errors,
  ];
  return {
    n,
    correct,
    shown,
    coverage: shown / n,
    accuracy: shown ? correct / shown : null,
    failedCalls: errors,
    onTime: result.timely,
    p95,
    ...result,
    ci: wilson(correct, shown),
    conditions,
    eligible,
    passed: eligible && conditions.every(Boolean),
    scores,
  };
}
export function calibrate(rows) {
  assert(rows.length === 192);
  return (
    grid.find((score) => {
      const r = summary(rows, 'checked', score);
      return r.shown >= 32 && r.conditions[0];
    }) ?? null
  );
}
function call(r) {
  assert(finite(r.ms) && finite(r.start) && r.start >= 0 && r.start <= r.ms);
  if (success(r))
    assert(
      typeof r.right === 'boolean' &&
        integer(r.tokens) &&
        r.tokens > 0 &&
        r.tokens <= 2048 &&
        finite(r.score) &&
        r.score >= 0 &&
        r.score <= 1
    );
  else assert(typeof r.error === 'string');
}
function paired(equal, first, second) {
  if (!success(first) || !success(second)) {
    assert(equal === null);
    return;
  }
  assert(
    typeof equal === 'boolean' &&
      (equal ? first.right === second.right : !(first.right && second.right))
  );
}
export function validate(data) {
  assert(
    data.groups.length === 768 &&
      data.workload === '374ee92c4fbc6e68b4b8e5392cc66afc98f2dc3ffb40a5f55fc2def01a148cf6'
  );
  const out = { A: [], B: [], C: [], D: [] };
  data.groups.forEach(({ job, rows, layers }, i) => {
    const [block, key, group] = job;
    assert(
      block === Math.floor(i / 96) &&
        key === orders[block % 4][Math.floor(i / 24) % 4] &&
        group === i % 24
    );
    assert(rows.length === 4 && layers === { A: 0, B: 25, C: 0, D: 29 }[key]);
    assert(
      Math.max(...rows.map((r) => r.first.ms)) <= Math.min(...rows.map((r) => r.second.start))
    );
    for (const row of rows) {
      assert([0, 1, 2].includes(row.topic) && [4, 5].includes(row.choices));
      call(row.first);
      call(row.second);
      paired(row.agree, row.first, row.second);
      out[key].push(row);
    }
  });
  const eligible = [];
  for (const arm of arms) {
    const rows = out[arm],
      profile = data.summary.profiles[arm];
    const cutoff = calibrate(rows.slice(0, 192));
    assert(cutoff === profile.threshold);
    for (let i = 0; i < 8; i++) {
      const block = rows.slice(96 * i, 96 * (i + 1));
      topics.forEach((_, k) => assert(block.filter((r) => r.topic === k).length === 32));
    }
    rows.forEach((row, i) => {
      assert(row.topic === out.A[i].topic && row.choices === out.A[i].choices);
      if (arm === 'B' || arm === 'D') {
        const cpu = out[arm === 'B' ? 'A' : 'C'][i];
        paired(row.matchesCpu, cpu.first, row.first);
        for (const which of ['first', 'second'])
          if (success(row[which]) && success(cpu[which]))
            assert(row[which].tokens === cpu[which].tokens);
      }
    });
    for (const mode of ['once', 'agreement', 'checked']) {
      const current = summary(rows.slice(192), mode, cutoff);
      if (current.passed) eligible.push({ arm, mode, ...current });
      for (const k of [
        'n',
        'shown',
        'correct',
        'wrong',
        'p95',
        'eligible',
        'failedCalls',
        'onTime',
        'passed',
      ]) {
        assert(current[k] === profile.metrics[mode][k]);
      }
    }
  }
  const [best] = eligible.sort(
    (x, y) =>
      y.onTime - x.onTime ||
      x.wrong - y.wrong ||
      Number(x.mode === 'checked') - Number(y.mode === 'checked') ||
      arms.indexOf(x.arm) - arms.indexOf(y.arm)
  );
  assert(
    JSON.stringify(best ? [best.arm, best.mode] : null) === JSON.stringify(data.summary.choice)
  );
  return Object.fromEntries(
    arms.map((arm) => [arm, { calibration: out[arm].slice(0, 192), test: out[arm].slice(192) }])
  );
}
export function drift(cpu, gpu) {
  assert(cpu.length === gpu.length);
  const n = { compared: 0, matches: 0, bothRight: 0, cpuOnly: 0, gpuOnly: 0, bothWrong: 0 };
  gpu.forEach((r, i) => {
    if (!success(r.first) || !success(cpu[i].first)) return;
    n.compared++;
    n.matches += Number(r.matchesCpu);
    if (valid(r.first) && valid(cpu[i].first)) n.bothRight++;
    else if (valid(r.first)) n.gpuOnly++;
    else if (valid(cpu[i].first)) n.cpuOnly++;
    else n.bothWrong++;
  });
  return n;
}

export function followUp(study) {
  assert(
    study.workload === '057b2915a18d543ce1264d9de1cec4be9c5021777e538b851da5f9be6b148fc4' &&
      study.floor === 0.99 &&
      study.groups.length === 34
  );
  const rows = [];
  study.groups.forEach((g, i) => {
    assert(g.layers === 29 && g.group === i && g.rows.length === 4);
    assert(
      Math.max(...g.rows.map((r) => r.first.ms)) <= Math.min(...g.rows.map((r) => r.second.start))
    );
    for (const r of g.rows) {
      assert(r.topic === 0 && [4, 5].includes(r.choices));
      call(r.first);
      call(r.second);
      paired(r.agree, r.first, r.second);
      rows.push(r);
    }
  });
  const result = summary(rows, 'checked', study.floor);
  const errors = result.scores.flatMap((x, i) => (x.state === 'wrong' ? [i + 1] : []));
  assert(JSON.stringify(errors) === JSON.stringify(study.summary.wrongRows));
  for (const k of [
    'n',
    'shown',
    'correct',
    'wrong',
    'p95',
    'eligible',
    'failedCalls',
    'onTime',
    'passed',
  ])
    assert(result[k] === study.summary.candidate[k]);
  assert(study.summary.wilson95.every((v, i) => Math.abs(v - result.ci[i]) < 0.000001));
  const whatIf =
    result.correct > 0 &&
    10 * (result.correct - 1) >= 9 * result.shown &&
    result.conditions.slice(1).every(Boolean);
  return { result, errors, whatIf };
}
