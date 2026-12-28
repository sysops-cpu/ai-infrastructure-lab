/**
 * A bounded FCFS queue with a single serial execution lane per replica.
 * The same arrival, prompt and completion sequence feeds every staffing option.
 * All times below are seconds. Prices are scenario inputs, never vendor rates.
 */
export const base = Object.freeze({
  steady: 2,
  peak: 3.5,
  offset: 0,
  tokens: 1,
  price: 3.6,
  premium: 1.25,
  target: 1500,
  completion: 99,
  waitLimit: 2,
  lead: 5,
});
export const designs = Object.freeze([
  { id: 'five', label: 'Five always on', count: 5 },
  { id: 'six', label: 'Six always on', count: 6 },
  { id: 'window', label: 'Scheduled sixth', count: 5, timed: true },
]);
export const SEEDS = Object.freeze(Array.from({ length: 20 }, (_, i) => 7301 + i));
const OPEN = 20 * 60,
  CLOSE = 35 * 60,
  HOUR = 3600;
export const CYCLES = 720;

export function validate(c) {
  const limits = {
    steady: [0.1, 8],
    peak: [0.1, 9],
    offset: [-15, 20],
    price: [0.01, 50],
    premium: [0.1, 5],
    target: [100, 6000],
    completion: [0, 100],
    waitLimit: [0, 10],
    lead: [0, 20],
    tokens: [0.25, 4],
  };
  for (const [key, [min, max]] of Object.entries(limits)) {
    if (!Number.isFinite(c[key]) || c[key] < min || c[key] > max)
      throw new RangeError(key + ' outside simulation limits');
  }
  if (c.peak < c.steady) throw new RangeError('peak must meet or exceed base rate');
}

function uniform(seed) {
  // Park-Miller with a positive integer seed. No platform entropy or time inputs.
  if (!Number.isSafeInteger(seed) || seed < 1 || seed >= 2147483647)
    throw new RangeError('invalid seed');
  let x = seed;
  return () => (x = (x * 48271) % 2147483647) / 2147483647;
}

export function trace(c, seed) {
  validate(c);
  const nextStream = uniform(seed),
    rows = [];
  // Seed each segment separately so moving the burst preserves all peak jobs.
  // Warm the generator before deriving the per-segment seeds.
  for (let i = 0; i < 8; i++) nextStream();
  const start = OPEN + c.offset * 60,
    end = CLOSE + c.offset * 60;
  // Sample a homogeneous Poisson process within each segment. A draw crossing a
  // boundary is discarded, then the new segment starts with its own rate.
  for (const [lo, hi, rate, peak] of [
    [0, start, c.steady, false],
    [start, end, c.peak, true],
    [end, HOUR, c.steady, false],
  ]) {
    const random = uniform(1 + Math.floor(nextStream() * 2147483645));
    let at = lo;
    while ((at += -Math.log(random()) / rate) < hi) {
      const long = random() < 0.22;
      const prompt = Math.floor(100 + random() * (long ? 1800 : 500));
      const output = Math.max(
        1,
        Math.round(c.tokens * (long ? 96 + 124 * random() : 32 + 64 * random())),
      );
      const first = 0.09 + prompt / 4200;
      const service = first + (output - 1) / 80;
      rows.push({ at, peak, first, service });
    }
  }
  return rows;
}

export function quantile(xs, q) {
  if (!xs.length) return null;
  if (!Number.isFinite(q) || q <= 0 || q > 1) throw new RangeError('Expected q in (0,1]');
  const ordered = xs.slice().sort((a, b) => a - b);
  return ordered[Math.ceil(q * ordered.length) - 1];
}

export function cost(d, c) {
  const timedHours = d.timed ? (15 + c.lead) / 60 : 0;
  return CYCLES * c.price * (d.count + timedHours * c.premium);
}

export function replay(rows, d, c) {
  validate(c);
  const available = Array(d.count).fill(0);
  // A reservation starts before the forecast burst. Warm-up consumes paid time.
  // We only dispatch jobs that can finish inside the timed slot in this model.
  if (d.timed) available.push(OPEN);
  const latencies = [],
    minutes = Array.from({ length: 60 }, () => []);
  let attempts = 0,
    rejects = 0,
    allRejects = 0,
    busy = 0,
    servedOnTime = 0;
  let lastAt = -1;
  for (const { at, peak, first, service } of rows) {
    if (
      !Number.isFinite(at) ||
      at < lastAt ||
      at < 0 ||
      at >= HOUR ||
      !(Number.isFinite(first) && Number.isFinite(service) && service >= first && first >= 0)
    )
      throw new RangeError('Time-ordered, finite arrivals and service times required');
    lastAt = at;
    if (peak) attempts++;
    let idx = 0;
    for (let j = 1; j < d.count; j++) if (available[j] < available[idx]) idx = j;
    if (
      d.timed &&
      at >= OPEN &&
      available[d.count] < available[idx] &&
      Math.max(at, available[d.count]) + service <= CLOSE
    )
      idx = d.count;
    const start = Math.max(at, available[idx]);
    const wait = start - at;
    if (wait > c.waitLimit) {
      if (peak) rejects++;
      allRejects++;
      continue;
    }
    available[idx] = start + service;
    busy += Math.max(0, Math.min(HOUR, available[idx]) - start);
    const ttft = (wait + first) * 1000;
    minutes[Math.floor(at / 60)].push(ttft);
    if (peak) {
      latencies.push(ttft);
      if (ttft <= c.target) servedOnTime++;
    }
  }
  const p95 = quantile(latencies, 0.95);
  const completion = attempts ? (100 * (attempts - rejects)) / attempts : 0;
  return {
    attempts,
    rejects,
    allRejects,
    servedOnTime,
    total: rows.length,
    complete: attempts - rejects,
    p95,
    completion,
    pass: p95 !== null && p95 <= c.target && completion >= c.completion,
    busy,
    utilisation: (100 * busy) / (d.count * HOUR + (d.timed ? CLOSE - OPEN : 0)),
    minuteP95: minutes.map((v) => quantile(v, 0.95)),
  };
}

export function compare(config = base, seeds = SEEDS) {
  if (!seeds.length || new Set(seeds).size !== seeds.length)
    throw new Error('At least one distinct seed is required');
  validate(config);
  const trials = designs.map(() => []);
  for (const seed of seeds) {
    const same = trace(config, seed);
    designs.forEach((design, i) => trials[i].push(replay(same, design, config)));
  }
  const required = Math.ceil(0.9 * seeds.length);
  const options = designs.map((d, i) => {
    const runs = trials[i],
      passes = runs.filter((r) => r.pass).length;
    const sum = (key) => runs.reduce((s, r) => s + r[key], 0);
    const valid = runs.map((r) => r.p95).filter((n) => n !== null);
    return {
      id: d.id,
      label: d.label,
      passes,
      eligible: passes >= required,
      cost: cost(d, config),
      p95: quantile(valid, 0.5),
      completion: (100 * sum('complete')) / Math.max(1, sum('attempts')),
      onTime: (100 * sum('servedOnTime')) / Math.max(1, sum('attempts')),
      attempts: sum('attempts'),
      rejected: sum('rejects'),
      total: sum('total'),
      utilisation: sum('utilisation') / runs.length,
      minuteP95: Array.from({ length: 60 }, (_, j) =>
        quantile(
          runs.map((r) => r.minuteP95[j]).filter((x) => x !== null),
          0.5,
        ),
      ),
      runs: runs.map(({ minuteP95, ...r }, j) => ({ seed: seeds[j], ...r })),
    };
  });
  const eligible = options
    .filter((r) => r.eligible)
    .sort((a, b) => a.cost - b.cost || b.passes - a.passes);
  return { options, decision: eligible[0]?.id ?? null, required, count: seeds.length };
}
