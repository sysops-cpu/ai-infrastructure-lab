// Elapsed time is measured in 1/10000 day. Targets use integer basis points.
export const DAY = 10000,
  WEEK = 70000,
  FLEET = 400;
export const targets = [9900, 9950, 9990, 9995, 9999, 10000];
export const defaults = { offer: 378, target: 9990, period: 'pooled' };
export const presets = [396, 378, 367];
const whole = Number.isSafeInteger;
const check = (test) => {
  if (!test) throw Error('Invalid fleet replay');
};

export function fromSearch(search) {
  const query = new URLSearchParams(search);
  const [offer, target, period] = ['offer', 'target', 'period'].map((key) => query.get(key));
  return {
    offer: /^\d{3}$/.test(offer) && +offer >= 360 && +offer <= 400 ? +offer : defaults.offer,
    target: targets.includes(+target) ? +target : defaults.target,
    period: period === 'weekly' ? 'weekly' : 'pooled',
  };
}

export function exposure(spans, spares) {
  check(whole(spares) && spares >= 0 && spares <= FLEET && spans.length);
  let breach = 0,
    shortfall = 0,
    longest = 0,
    run = 0,
    episodes = 0,
    peak = 0;
  for (const [a, b, n] of spans) {
    peak = Math.max(peak, n);
    if (n <= spares) {
      run = 0;
      continue;
    }
    if (!run) episodes++;
    run += b - a;
    longest = Math.max(run, longest);
    breach += b - a;
    shortfall += (b - a) * (n - spares);
  }
  return { breach, shortfall, longest, episodes, peak };
}

export function covered(ticks, breach, target) {
  check(
    whole(ticks) &&
      ticks > 0 &&
      whole(breach) &&
      breach >= 0 &&
      breach <= ticks &&
      targets.includes(target)
  );
  return breach * 10000 <= ticks * (10000 - target);
}

export function windows(w, config) {
  const { offer, target, period } = config;
  check(whole(offer) && offer <= FLEET && offer >= 360 && ['pooled', 'weekly'].includes(period));
  const spares = FLEET - offer;
  const length = w.end - w.begin;
  check(length > 0 && length % WEEK === 0);
  const totals = exposure(w.spans, spares);
  const weeks = [];
  for (let i = w.begin; i < w.end; i += WEEK) {
    const subset = w.spans
      .filter(([a, b]) => a < i + WEEK && b > i)
      .map(([a, b, n]) => [Math.max(a, i), Math.min(b, i + WEEK), n]);
    const stats = exposure(subset, spares);
    weeks.push({ ...stats, pass: covered(WEEK, stats.breach, target), start: i });
  }
  const worst = weeks.reduce((a, b) => (b.breach > a.breach ? b : a));
  const missed = weeks.filter((x) => !x.pass).length;
  const pooled = covered(length, totals.breach, target);
  return {
    ...totals,
    length,
    weeks,
    missed,
    worst: weeks.indexOf(worst) + 1,
    omit: covered(length - WEEK, totals.breach - worst.breach, target),
    worstLoss: worst.breach,
    budget: ((period === 'weekly' ? WEEK : length) * (10000 - target)) / 10000,
    pass: period === 'weekly' ? missed === 0 : pooled,
    pooled,
  };
}

export function compare(data, config) {
  const records = [data.windows.sizing, data.windows.evaluation].map((w) => windows(w, config));
  const count = records.filter((r) => r.pass).length;
  return {
    records,
    count,
    locked: presets.includes(config.offer) && config.target === 9990 && config.period === 'pooled',
  };
}

export function validate(data) {
  check(
    data.fleet === 400 &&
      data.ticksPerDay === 10000 &&
      data.events === 1168 &&
      data.affected === 231
  );
  check(data.source === '5871b881b341c9526223c025eda3a9bd2f0f875cf8d53441688ccd953e11b80d');
  check(data.proposals.length === 3 && presets.every((n, i) => data.proposals[i] === 400 - n));
  for (const [key, first, last] of [
    ['sizing', 40000, 2000000],
    ['evaluation', 2000000, 3470000],
  ]) {
    const w = data.windows[key];
    check(w.begin === first && w.end === last);
    let time = first,
      total = 0;
    for (const [a, b, n] of w.spans) {
      check(a === time && b > a && whole(b) && whole(n) && n >= 0 && n <= 400);
      time = b;
      total += (b - a) * n;
    }
    check(time === last && total === w.unavailable);
    presets.forEach((offer, i) => {
      const result = windows(w, { ...defaults, offer });
      const reference = w.reports[i];
      for (const field of ['pass', 'breach', 'shortfall', 'episodes', 'longest'])
        check(reference[field] === result[field]);
      check(
        result.worst === reference.worstWeek &&
          result.worstLoss === reference.worst &&
          result.missed === reference.badWeeks &&
          result.omit === reference.restPass &&
          result.peak === w.peak
      );
    });
  }
  const yes = presets.filter((offer) => compare(data, { ...defaults, offer }).count === 2);
  check(yes.length === 1 && yes[0] === 367 && data.offer === 367);
  check(
    data.exploratory.length === 21 && data.exploratory.reduce((a, b) => a + b.starts, 0) === 584
  );
  for (const row of data.exploratory) {
    check(typeof row.name === 'string' && whole(row.starts) && row.starts > 0);
    for (const k of ['sizing', 'evaluation'])
      check(whole(row[k]) && row[k] >= 0 && row[k] <= data.windows[k].reports[1].breach);
  }
  return data;
}

export function duration(ticks) {
  if (!ticks) return '0 min';
  const seconds = Math.round(ticks * 8.64);
  if (seconds < 60) return seconds + ' sec';
  if (seconds < 3600) return Math.floor(seconds / 60) + ' min ' + (seconds % 60) + ' sec';
  const minutes = Math.round(seconds / 60);
  return (
    Math.floor(minutes / 60).toLocaleString('en-US') +
    ' h ' +
    String(minutes % 60).padStart(2, '0') +
    ' min'
  );
}
