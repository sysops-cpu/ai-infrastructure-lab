import { base } from '../engine/capacity.mjs';
import { plans } from '../engine/scenarios.mjs';
const $ = (id) => document.getElementById(id);
const fmt = new Intl.NumberFormat('en-US');
const cash = (n) =>
  n.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
const keys = [...document.querySelectorAll('input[type=range]')].map((el) => el.id);
const presets = [...document.querySelectorAll('[data-trial]')];
const format = {
  price: (v) => '$' + v.toFixed(2),
  premium: (v) => v.toFixed(2) + '×',
  tokens: (v) => v.toFixed(2) + '×',
  completion: (v) => v.toFixed(1) + '%',
  target: (v) => fmt.format(v),
  offset: (v) => (v > 0 ? '+' + v : String(v)),
  peak: (v) => v.toFixed(2),
};
let worker,
  queued = 0,
  result,
  config,
  job = 0,
  timer;
const text = (id, s) => ($(id).textContent = s);
const current = () =>
  Object.assign({}, base, Object.fromEntries(keys.map((k) => [k, +$(k).value])));
const fixed = ['Monthly', 'p95 (ms)', 'Completion', 'Busy time', 'Passed'];
function story(row, all) {
  const six = all[1],
    timed = all[2];
  if (!row)
    return 'No design passed enough hours. Revisit the workload, add capacity or test a different serving strategy before making a commitment.';
  const alternative = all
    .filter((r) => r.eligible && r.id !== row.id)
    .sort((a, b) => a.cost - b.cost)[0];
  let rationale =
    alternative && alternative.cost > row.cost
      ? 'This is ' +
        cash(alternative.cost - row.cost) +
        ' less per month than ' +
        (alternative.id === 'six'
          ? 'running six replicas continuously'
          : alternative.id === 'window'
            ? 'scheduling the sixth replica'
            : 'running five replicas continuously') +
        '.'
      : alternative
        ? 'The next qualifying option costs the same. Compare operating complexity.'
        : 'Only this design meets both targets often enough.';
  if (row.id === 'six' && !timed.eligible)
    rationale += ' The scheduled option passes ' + timed.passes + ' of 20 hours.';
  if (row.id === 'window' && six.eligible)
    rationale += ' Verify that the peak fits the reservation.';
  return rationale;
}
function display(out) {
  result = out;
  const winner = out.options.find((r) => r.id === out.decision);
  $('results').removeAttribute('aria-busy');
  $('recommend').parentElement.classList.toggle('hold', !winner);
  text('verdict', winner ? 'Lowest qualifying cost · per month' : 'Hold the purchase');
  text('recommend', winner ? winner.label + ' · ' + cash(winner.cost) : 'No design qualifies');
  text('why', story(winner, out.options));
  text(
    'gate',
    'At least ' +
      out.required +
      ' of ' +
      out.count +
      ' hours must meet both targets. Peak p95 ≤ ' +
      fmt.format(config.target) +
      ' ms and completion ≥ ' +
      config.completion +
      '%.',
  );
  const rows = out.options.map((r) => {
    const tr = document.createElement('tr');
    if (r.id === winner?.id) tr.className = 'winner';
    const th = document.createElement('th');
    th.scope = 'row';
    th.textContent = r.label;
    tr.append(th);
    [
      cash(r.cost),
      r.p95 === null ? '—' : fmt.format(Math.round(r.p95)),
      r.completion.toFixed(2) + '%',
      r.utilisation.toFixed(1) + '%',
      r.passes + '/' + out.count,
    ].forEach((n, i) => {
      const td = document.createElement('td');
      td.textContent = n;
      td.dataset.stat = fixed[i];
      tr.append(td);
    });
    return tr;
  });
  $('rows').replaceChildren(...rows);
  text(
    'audit',
    fmt.format(out.options[0].attempts) +
      ' peak attempts per design. The table shows the median hourly p95 and pooled completion. Rejections count against completion.',
  );
  plot();
  $('export').disabled = false;
}
function plot() {
  if (!result) return;
  const small = $('plot').clientWidth < 510;
  const w = small ? 375 : 690,
    h = small ? 262 : 270,
    l = small ? 42 : 52,
    r = w - 14,
    top = 14,
    b = h - 34;
  const x = (m) => l + ((r - l) * m) / 60,
    peakStart = 20 + config.offset;
  const max =
    Math.ceil(Math.max(config.target, ...result.options.flatMap((o) => o.minuteP95)) / 500) * 500;
  const y = (v) => b - ((b - top) * v) / max;
  const path = (d, color, dash = '', weight = 2.7) =>
    '<path d="' +
    d +
    '" stroke="' +
    color +
    '" stroke-width="' +
    weight +
    '" stroke-dasharray="' +
    dash +
    '" fill="none" stroke-linejoin="round"/>';
  const label = (cx, cy, s, a = 'end') =>
    '<text x="' +
    cx +
    '" y="' +
    cy +
    '" fill="#39545b" text-anchor="' +
    a +
    '" font-family="Plex,monospace" font-size="' +
    (small ? 11 : 13) +
    '">' +
    s +
    '</text>';
  const svg = [
    '<svg viewBox="0 0 ' +
      w +
      ' ' +
      h +
      '" role="img" aria-label="First-token p95 per minute. Peak from minute ' +
      peakStart +
      ' to ' +
      (peakStart + 15) +
      '. Numerical summaries are in the table above.">',
  ];
  svg.push(
    '<rect x="' +
      x(peakStart) +
      '" width="' +
      (x(15) - x(0)) +
      '" height="' +
      (b - top) +
      '" y="' +
      top +
      '" fill="#fff2dc"/>',
  );
  for (let v = 0; v <= max; v += max > 2000 ? 1000 : 500) {
    svg.push(path('M' + l + ' ' + y(v) + ' H' + r, '#d0dede', '', 1), label(l - 6, y(v) + 4, v));
  }
  for (let m = 0; m <= 60; m += 10) svg.push(label(x(m), h - 10, m, 'middle'));
  svg.push(path('M' + l + ' ' + y(config.target) + ' H' + r, '#67655a', '3 4', 1.7));
  result.options.forEach((o, i) => {
    const d = o.minuteP95
      .map((v, m) =>
        v === null
          ? ''
          : (m === 0 || o.minuteP95[m - 1] === null ? 'M' : 'L') +
            x(m + 0.5).toFixed(2) +
            ' ' +
            y(v).toFixed(2),
      )
      .join(' ');
    svg.push(
      path(d, ['#00785d', '#0d527f', '#a9470d'][i], i === 2 ? '7 5' : '', i === 1 ? 3.6 : 2.4),
    );
  });
  $('plot').innerHTML = svg.join('') + '</svg>';
  $('legend').innerHTML =
    '<span><i class="five"></i>Five</span><span><i class="six"></i>Six</span><span><i class="window"></i>Scheduled</span><span><i class="target"></i>Target</span>';
}
function fail() {
  text('verdict', 'Unable to run');
  text('recommend', 'Refresh to retry');
  text('why', 'Open the buyer case for the verified reference results.');
  $('results').removeAttribute('aria-busy');
}
async function fallback() {
  const n = job;
  try {
    const { compare } = await import('../engine/capacity.mjs');
    if (n === job) display(compare(config));
  } catch {
    fail();
  }
}
try {
  worker = new Worker(new URL('worker.mjs', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => {
    if (data.id !== job) return;
    if (data.error) fail();
    else display(data.result);
  };
  worker.onerror = () => {
    worker.terminate();
    worker = null;
    fallback();
  };
} catch {
  worker = null;
}
function run() {
  config = current();
  job++;
  queued = job;
  text('copied', '');
  $('export').disabled = true;
  $('results').setAttribute('aria-busy', 'true');
  keys.forEach((k) => text('show-' + k, format[k](config[k])));
  const start = 20 + config.offset;
  text(
    'schedule',
    'Each hour starts at 2 requests/s. Demand peaks from minute ' +
      start +
      ' to ' +
      (start + 15) +
      '.',
  );
  let match;
  for (const button of presets) {
    const name = button.dataset.trial;
    const equal = keys.every((k) => config[k] === plans[name][k]);
    button.setAttribute('aria-pressed', String(equal));
    if (equal) match = name;
  }
  const url = new URL(location.href);
  url.search = match
    ? new URLSearchParams({ trial: match })
    : new URLSearchParams(keys.map((k) => [k, String(config[k])]));
  history.replaceState(null, '', url);
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (worker) worker.postMessage({ config, id: queued });
    else fallback();
  }, 90);
}
function preset(values) {
  keys.forEach((k) => ($(k).value = values[k]));
  run();
}
presets.forEach((el) => el.addEventListener('click', () => preset(plans[el.dataset.trial])));
keys.forEach((k) => $(k).addEventListener('input', run));
$('reset').onclick = () => preset(base);
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(location.href);
    text('copied', 'Scenario link copied.');
  } catch {
    text('copied', 'Copy the URL from the address bar.');
  }
};
$('export').onclick = () => {
  if (!result || $('export').disabled) return;
  const lines = [
    [
      'design',
      'hour_seed',
      'monthly_usd',
      'peak_requests',
      'peak_rejected',
      'peak_completion_pct',
      'peak_p95_ms',
      'utilization_pct',
      'pass',
      ...keys,
    ],
  ];
  for (const o of result.options)
    for (const r of o.runs)
      lines.push([
        o.id,
        r.seed,
        o.cost.toFixed(2),
        r.attempts,
        r.rejects,
        r.completion.toFixed(6),
        r.p95?.toFixed(6) ?? '',
        r.utilisation.toFixed(6),
        Number(r.pass),
        ...keys.map((k) => config[k]),
      ]);
  const a = document.createElement('a');
  a.download = 'inference-trials.csv';
  a.href = URL.createObjectURL(
    new Blob([lines.map((row) => row.join(',')).join('\r\n') + '\r\n'], { type: 'text/csv' }),
  );
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
new ResizeObserver(() => {
  if (!$('results').hasAttribute('aria-busy')) plot();
}).observe($('plot'));
const params = new URLSearchParams(location.search);
const trial = params.get('trial');
const initial = { ...base };
if (Object.hasOwn(plans, trial)) Object.assign(initial, plans[trial]);
else
  for (const k of keys) {
    const value = params.get(k);
    if (value && Number.isFinite(+value) && +value >= +$(k).min && +value <= +$(k).max)
      initial[k] = +value;
  }
preset(initial);
