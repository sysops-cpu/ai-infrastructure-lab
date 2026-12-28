// Recompute the rate decision from the anonymous rows, independent of the Python runner.
const orders = [
  [1, 2, 8, 4],
  [2, 4, 1, 8],
  [4, 8, 2, 1],
  [8, 1, 4, 2],
];
const expected = orders.flatMap((order, i) => order.map((rate) => [i + 1, rate]));
export const rates = [1, 2, 4, 8];
const completed = ['shown', 'disagreement', 'score'];
const technical = ['overload', 'deadline', 'suspended', 'transport', 'invalid'];
const routes = [...completed, ...technical];
const check = (ok) => {
  if (!ok) throw new Error('Unexpected arrival record');
};
const whole = (n) => Number.isSafeInteger(n) && n >= 0;
const p95 = (values) =>
  values.length ? [...values].sort((x, y) => x - y)[Math.ceil(0.95 * values.length) - 1] : null;
const same = (a, b) => {
  if (!a || typeof a !== 'object') return a === b;
  return (
    b &&
    Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([key, value]) => Object.hasOwn(b, key) && same(value, b[key]))
  );
};
function valid(r) {
  const {
    arrival_us: start,
    decision_us: end,
    attempts,
    valid: ok,
    worker_us: done,
    worker_result: result,
    route,
    correct,
  } = r;
  check(Object.keys(r).length === 8 && routes.includes(route));
  check([start, end, attempts, ok].every(whole) && end >= start);
  check(route === 'shown' ? typeof correct === 'boolean' : correct === null);
  if (!attempts) {
    if (done !== null) {
      check(whole(done) && done >= start && !ok && route === result);
      check(
        (route === 'deadline' && end >= 1830000 && done >= 1850000) ||
          (route === 'suspended' && done <= end && end < 1850000)
      );
      return;
    }
    check(result === null && !ok);
    check(
      route === 'overload' || route === 'suspended' || (route === 'deadline' && start >= 1850000)
    );
    return;
  }
  check(whole(done) && done >= start);
  check(
    completed.includes(result)
      ? ok === 2 && attempts === 2
      : ['invalid', 'transport'].includes(result) && attempts === ok + 1 && attempts <= 2
  );
  check(route === 'deadline' ? end >= 1830000 : route === result && done <= end && end < 1850000);
}

export function calculate(rows) {
  rows.forEach(valid);
  const counts = Object.fromEntries(
    routes.map((k) => [k, rows.filter((r) => r.route === k).length])
  );
  const answers = rows.filter((r) => r.route === 'shown');
  const correct = answers.filter((r) => r.correct).length;
  const n = rows.length,
    shown = answers.length;
  const infrastructure = technical.reduce((v, k) => v + counts[k], 0);
  const latency = p95(rows.map((r) => r.decision_us));
  const checks = {
    quality: shown > 0 && correct * 10 >= shown * 9,
    coverage: shown * 5 >= n * 2,
    time: latency !== null && latency <= 2000000,
    service: !infrastructure,
  };
  return {
    arrivals: n,
    attempts: rows.reduce((v, r) => v + r.attempts, 0),
    valid: rows.reduce((v, r) => v + r.valid, 0),
    counts,
    correct,
    wrong: shown - correct,
    infrastructure,
    p95_us: latency,
    shown_p95_us: p95(answers.map((r) => r.decision_us)),
    max_schedule_us: Math.max(...rows.map((r) => r.arrival_us)),
    checks,
    passed: Object.values(checks).every(Boolean),
  };
}

export function verifyTraffic(record) {
  check(record.workload === '057b2915a18d543ce1264d9de1cec4be9c5021777e538b851da5f9be6b148fc4');
  check(
    record.starts.length === 2 &&
      record.starts.every(
        (s) =>
          s.layers === 29 &&
          whole(s.startup_us) &&
          whole(s.warmup_us) &&
          s.startup_us > 0 &&
          s.warmup_us > 0
      )
  );
  check(record.blocks.length === expected.length);
  record.blocks.forEach(({ set, rate, rows }, i) => {
    check(set === expected[i][0] && rate === expected[i][1] && rows.length === 34);
  });
  const { stall, loss, next, recovery } = record.drills;
  check(stall.length === 5 && loss.length === 1 && next.length === 1 && recovery.length === 4);
  [...stall, ...loss, ...next, ...recovery].forEach(valid);
  const prompt = (r) => r.decision_us <= 2000000;
  const drills = {
    stall:
      stall
        .slice(0, 4)
        .every(
          (r) =>
            r.route === 'deadline' &&
            r.valid === 2 &&
            prompt(r) &&
            r.worker_us >= 2200000 &&
            r.worker_us >= 2000000 + stall[4].arrival_us
        ) &&
      stall[4].route === 'overload' &&
      prompt(stall[4]),
    loss:
      ['transport', 'invalid'].includes(loss[0].route) &&
      loss[0].valid === 1 &&
      prompt(loss[0]) &&
      next[0].route === 'suspended' &&
      prompt(next[0]),
    recovery: recovery.every((r) => completed.includes(r.route) && prompt(r)),
  };
  let eligible = Object.values(drills).every(Boolean);
  const summary = { rates: {}, drills, highest: null };
  for (const rate of rates) {
    const rows = record.blocks.filter((b) => b.rate === rate).flatMap((b) => b.rows);
    const computed = calculate(rows);
    eligible = eligible && computed.passed;
    if (eligible) summary.highest = rate;
    summary.rates[rate] = { ...computed, eligible };
  }
  check(same(summary, record.summary));
  return summary;
}
