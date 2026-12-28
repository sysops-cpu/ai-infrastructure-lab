// Two consecutive inputs. No identifiers or dates are needed.
export const PERIOD = 604800;
export const HEADER = 'start_s,end_s,offline';
export const MAX_BYTES = 4000000;
export const TARGETS = [9900, 9950, 9990, 9995, 9999, 10000];
export const sampleFiles = [
  [
    HEADER,
    '0,43200,2',
    '43200,43740,5',
    '43740,604800,3',
    '604800,1100000,2',
    '1100000,1209600,4',
  ].join('\n') + '\n',
  [
    HEADER,
    '0,604800,1',
    '604800,700000,4',
    '700000,700600,5',
    '700600,700740,6',
    '700740,1209600,2',
  ].join('\n') + '\n',
];
export const sampleTerms = { fleet: 64, offer: 60, target: 9990, calendar: 'weekly' };

function requireValue(valid, message) {
  if (!valid) throw new Error(message);
}
function integer(text, max, message) {
  requireValue(typeof text === 'string' && /^(?:0|[1-9]\d{0,8})$/.test(text), message);
  const x = Number(text);
  requireValue(x <= max, message);
  return x;
}
export function freezeTerms(fleet, offer, target, calendar) {
  const n = integer(fleet, 100000, 'Pool size must be a whole number from 1 to 100,000.');
  const m = integer(offer, n, 'Use a whole server count no greater than the pool size.');
  const p = integer(target, 10000, 'Choose an available time target.');
  requireValue(n > 0 && m > 0, 'Pool and commitment must both be positive.');
  requireValue(
    TARGETS.includes(p) && ['pooled', 'weekly'].includes(calendar),
    'Invalid target or period.'
  );
  return Object.freeze({ fleet: n, offer: m, target: p, calendar });
}

export function parseCounts(text, fleet) {
  requireValue(Number.isInteger(fleet) && fleet > 0 && fleet <= 100000, 'Invalid fleet.');
  requireValue(typeof text === 'string' && text.length <= MAX_BYTES, 'Use a CSV up to 4 MB.');
  const clean = text
    .replace(/^\uFEFF/, '')
    .replaceAll('\r\n', '\n')
    .replace(/\n$/, '');
  requireValue(
    !/[^0-9a-z_,\n]/.test(clean),
    'Expected plain integers and commas with the exact header, no other columns or text.'
  );
  const lines = clean.split('\n');
  requireValue(lines.shift() === HEADER, 'Use the exact header start_s,end_s,offline.');
  requireValue(lines.length > 0 && lines.length <= 100000, 'Provide 1 to 100,000 intervals.');
  let end = 0;
  const spans = [];
  for (const [i, line] of lines.entries()) {
    const fields = line.split(',');
    const msg =
      'Check row ' + (i + 2) + '. Use three nonnegative integers and a count within the pool.';
    requireValue(fields.length === 3, msg);
    const a = integer(fields[0], 104 * PERIOD, msg);
    const b = integer(fields[1], 104 * PERIOD, msg);
    const k = integer(fields[2], fleet, msg);
    requireValue(
      a === end && b > a,
      'Check row ' +
        (i + 2) +
        '. Intervals must start at zero and be contiguous, ordered and nonempty.'
    );
    if (spans.length && spans.at(-1)[2] === k) spans.at(-1)[1] = b;
    else spans.push([a, b, k]);
    end = b;
  }
  requireValue(
    end >= PERIOD && end % PERIOD === 0,
    'Each file must cover whole seven-day weeks, including healthy intervals.'
  );
  return spans;
}

export function assess(terms, spans) {
  const reserve = terms.fleet - terms.offer;
  const duration = spans.at(-1)[1];
  const weeks = Array(duration / PERIOD).fill(0);
  let episodes = 0,
    streak = 0,
    longest = 0,
    missing = 0,
    peak = 0;
  for (const [a, b, k] of spans) {
    peak = Math.max(peak, k);
    if (k <= reserve) {
      streak = 0;
      continue;
    }
    if (!streak) episodes++;
    streak += b - a;
    longest = Math.max(longest, streak);
    missing += (b - a) * (k - reserve);
    for (let s = a; s < b;) {
      const index = Math.floor(s / PERIOD),
        end = Math.min(b, (index + 1) * PERIOD);
      weeks[index] += end - s;
      s = end;
    }
  }
  const lost = weeks.reduce((a, b) => a + b, 0);
  const worst = Math.max(...weeks);
  const every = terms.calendar === 'weekly';
  const passes = (missing, duration) => missing * 10000 <= duration * (10000 - terms.target);
  const badWeeks = weeks.filter((t) => !passes(t, PERIOD)).length;
  const passed = every ? !badWeeks : passes(lost, duration);
  return {
    passed,
    peak,
    episodes,
    longest,
    missing,
    weeks,
    badWeeks,
    duration,
    lost,
    worst,
    risk: every ? worst : lost,
    budget: ((every ? PERIOD : duration) * (10000 - terms.target)) / 10000,
  };
}

export function maxOffer(terms, spans) {
  let lo = 0,
    hi = terms.fleet + 1;
  while (hi - lo > 1) {
    const mid = Math.floor((hi + lo) / 2);
    if (assess({ ...terms, offer: mid }, spans).passed) lo = mid;
    else hi = mid;
  }
  return lo;
}

export function decide(a, b, identical = false) {
  if (!a.passed || !b.passed) return 'Decline this commitment';
  if (identical) return 'Verify that the periods are distinct';
  return 'Proceed to a placement pilot';
}
