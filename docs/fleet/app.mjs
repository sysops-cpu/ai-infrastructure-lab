import { compare, defaults, duration, fromSearch, validate, DAY, WEEK } from '../engine/fleet.mjs';
import { $, csv, tag, stats, table, setLink, handleFailure } from '../engine/study-ui.mjs';

const names = ['Sizing · 28 weeks', 'Evaluation · 21 weeks'];
const keyNames = ['sizing', 'evaluation'];
const hours = (t) => ((t * 24) / DAY).toFixed(4);
const pc = (n, d) => ((1 - n / d) * 100).toFixed(3) + '%';
const targetName = (t) => t / 100 + '%';
let state = fromSearch(location.search),
  data,
  report;

function figure(spans, a, b, reserve, single = false) {
  const g = tag('div', null, 'series');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 1000 200');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('role', 'img');
  const x = (t) => Math.round(((t - a) / (b - a)) * 100000) / 100,
    y = (n) => 200 - n * 5;
  const path = (d, stroke, width, fill = 'none', dash = '') => {
    const element = document.createElementNS(svg.namespaceURI, 'path');
    for (const [k, v] of Object.entries({
      d,
      stroke,
      'stroke-width': width,
      fill,
      'vector-effect': 'non-scaling-stroke',
      'stroke-dasharray': dash || 'none',
    }))
      element.setAttribute(k, v);
    svg.append(element);
  };
  const values = spans
    .filter(([l, h]) => l < b && h > a)
    .map(([l, h, n]) => [x(Math.max(a, l)), x(Math.min(b, h)), n]);
  svg.setAttribute(
    'aria-label',
    'Unavailable servers. Peak ' +
      Math.max(...values.map((r) => r[2])) +
      ', reserve ' +
      reserve +
      '.'
  );
  for (const n of [0, 10, 20, 30, 40]) {
    const label = tag('span', n, 'ytick');
    label.style.top = 100 - n * 2.5 + '%';
    label.setAttribute('aria-hidden', 'true');
    g.append(label);
    path('M0 ' + y(n) + 'H1000', '#dce5e7', 1);
  }
  const steps = values.map(([l, h, n]) => 'V' + y(n) + 'H' + h).join('');
  path('M0 200' + steps + 'V200Z', 'none', 0, '#d7eeeb');
  path('M0 ' + y(values[0][2]) + steps, '#00635e', 1.85);
  for (const [l, h, n] of values)
    if (n > reserve) {
      const shape = 'M' + l + ' ' + y(reserve) + 'V' + y(n) + 'H' + h + 'V' + y(reserve);
      path(shape, '#a14510', 1.6, '#ffc893');
    }
  path('M0 ' + y(reserve) + 'H1000', '#092e3b', 1.55, '5 4');
  const ticks = tag('div', null, 'ticks');
  const count = (b - a) / (single ? DAY : WEEK);
  ticks.append(
    tag('span', single ? 'Day 1' : 'Week 1'),
    tag('span', single ? 'Day 7' : 'Week ' + count)
  );
  g.append(svg, ticks);
  return g;
}

function plot(r, i) {
  const el = tag('article', null, 'chart');
  const title = tag('div', null, 'line');
  title.append(
    tag('h3', names[i]),
    tag('span', r.pass ? 'Meets target' : 'Below target', 'verdict' + (r.pass ? ' good' : ''))
  );
  const w = data.windows[keyNames[i]];
  const weekly = state.period === 'weekly';
  el.append(
    title,
    figure(w.spans, w.begin, w.end, 400 - state.offer),
    stats([
      [weekly ? 'Worst week short' : 'Time short', duration(weekly ? r.worstLoss : r.breach)],
      [weekly ? 'Weekly budget' : 'Time budget', duration(r.budget)],
      ['Entire period covered', pc(r.breach, r.length)],
      ['Weeks below target', r.missed + ' / ' + r.weeks.length],
    ])
  );
  return el;
}

function week() {
  const [i, j] = $('selected-week').value.split('/').map(Number);
  const r = report.records[i],
    w = r.weeks[j];
  const spans = data.windows[keyNames[i]].spans;
  $('week-figure').replaceChildren(figure(spans, w.start, w.start + WEEK, 400 - state.offer, true));
  $('week-summary').textContent =
    'Peak of ' +
    w.peak +
    ' unavailable. Short by ' +
    hours(w.shortfall) +
    ' server-hours over ' +
    duration(w.breach) +
    '. The longest continuous shortfall lasted ' +
    duration(w.longest) +
    '.';
  $('without').textContent =
    'Sensitivity only. The worst week in this period ' +
    (r.worstLoss
      ? 'was week ' +
        r.worst +
        '. Without that week, the remaining time ' +
        (r.omit ? 'meets' : 'misses') +
        ' the pooled target.'
      : 'had no shortfall.') +
    ' The decision above includes every week.';
}

function offerText() {
  const { count, locked, records } = report;
  const { offer, period } = state;
  const selected = offer === 367 && locked;
  const title =
    count === 2
      ? selected
        ? 'Pilot 367 servers'
        : 'Both periods pass'
      : count === 0
        ? 'Both periods miss'
        : 'One period misses';
  const subtitle =
    (locked ? 'Original test' : 'Exploratory test') + ' · ' + (400 - offer) + ' held in reserve';
  let reason;
  const failures = records.reduce((s, r) => s + r.missed, 0);
  if (period === 'weekly')
    reason = failures
      ? failures + ' of 49 weeks missed the target. A pooled result cannot rescue a weekly promise.'
      : 'All 49 weeks meet this limit. Confirm placement, failover and workload performance in a live pilot.';
  else if (count === 2)
    reason = failures
      ? 'The pooled contract holds. ' +
        failures +
        (failures === 1 ? ' week falls' : ' weeks fall') +
        ' below the same target. Check the reporting period before you quote.'
      : 'The replay covers the target. Check placement, restart time and other reservations before quoting.';
  else if (offer === 378 && locked)
    reason =
      'In the final 21 weeks a single 9 h 23 min shortfall used 2.66 times the budget. Try 367 servers, then change the check to every week.';
  else
    reason = records
      .map((r, i) =>
        r.pass
          ? null
          : (i ? 'Final 21 weeks' : 'First 28 weeks') +
            ' fell short for ' +
            duration(r.breach) +
            ' against ' +
            duration(r.budget) +
            ' allowed.'
      )
      .filter(Boolean)
      .join(' ');
  return { title, subtitle, reason };
}

function memo(brief, url) {
  const { records } = report;
  const weekly = state.period === 'weekly';
  const columns = ['Test period', 'Time short', 'Budget', 'Longest miss', 'Weeks missed'];
  const rows = records.map((r, i) => [
    i ? 'Final 21 weeks' : 'First 28 weeks',
    duration(weekly ? r.worstLoss : r.breach),
    duration(r.budget),
    duration(r.longest),
    r.missed + ' / ' + r.weeks.length,
  ]);
  $('paper').replaceChildren(
    tag('div', 'Haris Papadopoulos   /   GPU capacity   /   Decision brief', 'note'),
    tag('h1', state.offer + ' of 400 GPU servers'),
    tag(
      'p',
      brief.subtitle +
        '. Require ' +
        targetName(state.target) +
        ' time coverage ' +
        (weekly ? 'every week.' : 'over each period.')
    ),
    tag('h2', brief.title),
    tag('p', brief.reason.replace(' Try 367 servers, then change the check to every week.', '')),
    table(columns, rows),
    tag(
      'p',
      (weekly
        ? 'Time short and budget refer to the worst week.'
        : 'Time short and budget cover the entire period.') +
        ' The longest miss is continuous across week boundaries. Time is rounded for display.'
    ),
    tag('h2', 'What the original test supports'),
    tag(
      'p',
      'At 99.9% over each period, only the 367-server offer met both limits. Selling 11 fewer commitments than the independent model buys room for concurrent outages. Qualify the cost of those 11 commitments against the buyer’s cost of an interrupted training run.'
    ),
    tag('h2', 'Conditions before a quote'),
    tag(
      'p',
      'The provider should replay a representative workload with real network placement and competing reservations. The buyer should confirm the reporting window, acceptable recovery time and proof required before purchase. Decline the term if either capacity or recovery misses the agreed test.'
    ),
    tag('h2', 'Limits of the evidence'),
    tag(
      'p',
      'Independent, AI-assisted exercise on StepFun’s InfiniteHBD trace (Shou et al., arXiv 2502.03885). The buyer is fictional. This replay assumes every available server can replace any other immediately. It covers capacity only. No customer service level or actual revenue is reported.'
    ),
    tag('p', 'Replay this scenario  ·  ' + url, 'address rule')
  );
}
function render() {
  report = compare(data, state);
  const b = offerText();
  $('decision').classList.toggle('clear', report.count === 2);
  $('mode').textContent = b.subtitle;
  $('outcome').textContent = b.title;
  $('reason').textContent = b.reason;
  $('count').textContent = state.offer;
  $('offer').value = state.offer;
  $('target').value = state.target;
  $('period').value = state.period;
  document
    .querySelectorAll('[data-offer]')
    .forEach((el) => el.setAttribute('aria-pressed', String(+el.dataset.offer === state.offer)));
  $('charts').replaceChildren(...report.records.map(plot));
  $('limit').textContent = 'Reserve of ' + (400 - state.offer);
  $('explain').textContent =
    'Both charts count servers unavailable over time. A miss begins when outages exceed the reserve. The pass decision uses exact durations. Short intervals may be narrower than a pixel.';
  // Prefer the holdout incident, unless only sizing had a shortfall.
  const focus = report.records[1].worstLoss || !report.records[0].worstLoss ? 1 : 0;
  $('selected-week').value = focus + '/' + (report.records[focus].worst - 1);
  week();
  memo(b, setLink(state));
}

function whatIf() {
  const k = Number($('faults').value);
  const record = data.exploratory[k];
  const good = record.sizing <= 1960 && record.evaluation <= 1470;
  $('sensitivity').replaceChildren(
    tag('span', good ? 'Both periods would pass' : 'Still short of the target', 'impact'),
    tag(
      'p',
      'Removing ' +
        record.starts +
        ' ' +
        (record.starts === 1 ? 'fault' : 'faults') +
        ' in this class leaves ' +
        duration(record.sizing) +
        ' below capacity in the first period and ' +
        duration(record.evaluation) +
        ' in the second.'
    ),
    tag(
      'p',
      'The original budgets were 4 h 42 min and 3 h 32 min. This comparison always uses 378 servers and 99.9% over each period.',
      'fine'
    )
  );
}

function download() {
  const rows = [
    [
      'period',
      'week',
      'offer',
      'reserve',
      'target_percent',
      'basis',
      'weekly_pass',
      'peak_unavailable',
      'ticks_short',
      'tick_seconds',
      'server_hours_short',
      'longest_miss_hours',
    ],
  ];
  report.records.forEach((r, i) =>
    r.weeks.forEach((w, index) =>
      rows.push([
        keyNames[i],
        index + 1,
        state.offer,
        400 - state.offer,
        state.target / 100,
        state.period,
        w.pass,
        w.peak,
        w.breach,
        8.64,
        hours(w.shortfall),
        hours(w.longest),
      ])
    )
  );
  csv('gpu-offer-' + state.offer + '.csv', rows);
}

async function start() {
  const r = await fetch('../benchmarks/fleet.json');
  if (!r.ok) throw Error('Missing aggregate');
  data = validate(await r.json());
  for (const [i, count] of [28, 21].entries()) {
    for (let j = 0; j < count; j++)
      $('selected-week').add(
        new Option((i ? 'Evaluation' : 'Sizing') + ' · Week ' + (j + 1), i + '/' + j)
      );
  }
  $('selected-week').addEventListener('change', week);
  $('faults').replaceChildren();
  data.exploratory.forEach(({ name }, j) => $('faults').add(new Option(name, String(j))));
  $('faults').value = data.exploratory.findIndex((r) => r.name === 'Parameter Plane Cable');
  $('faults').disabled = false;
  $('faults').addEventListener('change', whatIf);
  $('offer').addEventListener('input', () => {
    state.offer = +$('offer').value;
    render();
  });
  $('period').addEventListener('change', () => {
    state.period = $('period').value;
    render();
  });
  $('target').addEventListener('change', () => {
    state.target = +$('target').value;
    render();
  });
  document.querySelectorAll('[data-offer]').forEach((btn) =>
    btn.addEventListener('click', () => {
      state.offer = +btn.dataset.offer;
      render();
    })
  );
  $('reset').addEventListener('click', () => {
    state = { ...defaults };
    render();
  });
  $('print').addEventListener('click', () => window.print());
  $('download').addEventListener('click', download);
  render();
  whatIf();
  $('status').hidden = true;
  $('activity').hidden = false;
  $('print').disabled = $('reset').disabled = false;
}
start().catch(handleFailure);
