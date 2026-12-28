// The scheduled test is distinct from the rate screen. Queueing counts toward every deadline.
import { calculate, verifyTraffic } from './arrivals.mjs';
const check = (x) => {
  if (!x) throw Error('Invalid wave record');
};
const integer = (x) => Number.isSafeInteger(x) && x >= 0;
const complete = (r) => ['shown', 'disagreement', 'score'].includes(r.route);
const startup = (s) => check(s.layers === 29 && integer(s.startup_us) && integer(s.warmup_us));
const median = (a) => {
  a.sort((a, b) => a - b);
  return (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2;
};
const pairPass = (group) => {
  check(group.length === 4);
  return calculate(group).infrastructure === 0;
};
export function readiness(doc) {
  check(doc.trials.length === 16);
  const answer = {};
  for (const arm of ['basic', 'extended']) {
    const launches = [],
      first = [],
      second = [];
    doc.trials.forEach(({ pair, start, anchor, different }, idx) => {
      const name = [0, 3].includes(idx % 4) ? 'basic' : 'extended';
      check(pair === Math.floor(idx / 2) + 1 && start.policy === name);
      if (name !== arm) return;
      startup(start.boot);
      check(
        integer(start.elapsed_us) &&
          start.elapsed_us >= start.boot.startup_us + start.boot.warmup_us
      );
      check(start.probes.length === (arm === 'basic' ? 0 : 2));
      if (arm === 'extended') {
        pairPass(start.probes[0]);
        check(pairPass(start.probes[1]) && start.elapsed_us <= 15000000);
      }
      launches.push(start.elapsed_us);
      first.push(pairPass(anchor));
      second.push(pairPass(different));
    });
    const missed = first.filter((x, i) => !x || !second[i]).length;
    const med = median(launches);
    const ref = doc.summary[arm];
    check(
      ref.ready === 8 &&
        ref.starts === 8 &&
        ref.median_us === med &&
        ref.unsafe_open === missed &&
        ref.safe === 8 - missed &&
        ref.safe_held === 0
    );
    answer[arm] = { missed, med, first, second };
  }
  check(doc.repeat === (answer.extended.missed === 0));
  return answer;
}
export function waves(raw) {
  check(raw.blocks.length === 8);
  const results = {};
  for (const arm of ['immediate', 'serial']) {
    const groups = [];
    const opening = [];
    raw.blocks.forEach(({ block, arm: name, waves, launch }, i) => {
      check([0, 3].includes(i % 4) ? name === 'immediate' : name === 'serial');
      check(block === Math.floor(i / 2) + 1 && waves.length === (block % 2 ? 9 : 8));
      startup(launch);
      if (name !== arm) return;
      opening.push(groups.length);
      for (const items of waves) {
        check(items.length === 4);
        const ordered = [...items].sort((a, b) => a.position - b.position);
        let finish = 0,
          last = 0;
        ordered.forEach(({ position, begin_us: b, result: r }, j) => {
          check(position === j + 1 && r.arrival_us >= last);
          last = r.arrival_us;
          if (!r.attempts) {
            check(b === null);
            return;
          }
          check(integer(b) && last <= b && b <= r.worker_us);
          if (arm === 'serial') check(b >= finish && b < 1850000);
          finish = r.worker_us;
        });
        groups.push(ordered);
      }
    });
    const rows = groups.flat().map((x) => x.result);
    const outcome = calculate(rows);
    const missed = groups.map((group) => group.some((t) => !complete(t.result)));
    results[arm] = { groups, opening, missed, outcome };
  }
  const { stall, loss, next, recovery, restart } = raw.drills;
  check(stall.length === 5 && loss.length === 1 && next.length === 1 && recovery.length === 4);
  startup(restart);
  const held = stall.slice(0, 4);
  const actual = held.find((r) => r.attempts);
  const onTime = (r) => r.decision_us <= 2000000;
  // Expired queue entries have a dequeue timestamp but trigger no model calls.
  calculate([...stall, ...loss, ...next, ...recovery]);
  results.expiry =
    held.every(
      (r) => r.route === 'deadline' && onTime(r) && r.worker_us >= 2000000 + stall[4].arrival_us
    ) &&
    held.filter((r) => r.attempts).length === 1 &&
    actual?.valid === 2 &&
    stall[4].route === 'overload' &&
    onTime(stall[4]);
  results.loss =
    ['transport', 'invalid'].includes(loss[0].route) &&
    loss[0].valid === 1 &&
    onTime(loss[0]) &&
    next[0].route === 'suspended' &&
    onTime(next[0]);
  results.restart = recovery.every((r) => complete(r) && onTime(r));
  results.next = results.serial.outcome.passed && results.expiry && results.loss && results.restart;
  return results;
}
export function verifyService(first, starts, last) {
  check(first.workload === starts.workload && starts.workload === last.workload);
  return { arrivals: verifyTraffic(first), readiness: readiness(starts), waves: waves(last) };
}
