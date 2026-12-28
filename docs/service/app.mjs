import { verifyService } from '../engine/waves.mjs';
import { $, csv, tag, table, setLink, handleFailure } from '../engine/study-ui.mjs';

const designs = ['immediate', 'serial'];
const names = ['Four active workers', 'One active worker'];
const limit = 1850000;
const scale = 2100000;
const ms = (t) => Math.round(t / 1000).toLocaleString('en-US') + ' ms';
const percent = (n) => String((100 * n) / scale) + '%';
const parse = new URLSearchParams(location.search).get('group');
let wave = /^(?:[1-9]|[12]\d|3[0-4])$/.test(parse) ? Number(parse) : 21;
let data;
const outcome = (r) =>
  r.route === 'shown'
    ? r.correct
      ? 'Correct'
      : 'Wrong'
    : { disagreement: 'Disagree', score: 'Low score', deadline: 'Timed out' }[r.route] || 'Manual';
const lastDecision = (group) => Math.max(...group.map((t) => t.result.decision_us));

function line(ticket) {
  const { position, begin_us: start, result: r } = ticket;
  const root = tag('div', null, 'lane');
  const name = tag('span', String(position), 'which');
  const track = tag('span', null, 'track');
  track.setAttribute('aria-hidden', 'true');
  const fill = (style, a, b) => {
    if (b <= a) return;
    const band = tag('i', null, style);
    band.style.left = percent(a);
    band.style.width = percent(b - a);
    track.append(band);
  };
  fill('wait', 0, start);
  fill('work', start, Math.min(limit, r.worker_us));
  fill('over', limit, r.worker_us);
  const event = tag('span', null, 'rowvalue');
  event.append(
    tag('b', ms(r.decision_us)),
    tag('span', outcome(r), r.route === 'deadline' ? 'miss' : '')
  );
  const sr = tag(
    'span',
    'Model started at ' + ms(start) + ' and finished at ' + ms(r.worker_us) + '.',
    'reader'
  );
  root.append(name, track, event, sr);
  return root;
}

function panel(group, idx) {
  const el = tag('section', null, 'chart');
  const title = tag('div', null, 'line');
  const expired = group.filter((t) => t.result.route === 'deadline').length;
  title.append(
    tag('h3', names[idx]),
    tag(
      'span',
      expired ? expired + ' timed out' : 'Within cutoff',
      'verdict' + (expired ? '' : ' good')
    )
  );
  const label = tag('div', null, 'ruler');
  label.setAttribute('aria-hidden', 'true');
  label.append(tag('span', '0'), tag('span', '1 second'), tag('span', '2.1 s'));
  el.append(title, label, ...group.map(line));
  return el;
}

function memo(url, why, groups) {
  const paper = $('paper');
  const source = tag('p', 'Replay this group  ·  ', 'address rule');
  const direct = new URL(document.querySelector('link[rel="canonical"]').href);
  direct.search = new URL(url).search;
  const evidence = tag('a', direct.href);
  evidence.href = direct.href;
  source.append(evidence);
  const rows = designs.map((name, i) => {
    const m = data[name].outcome;
    return [
      i ? 'One active' : 'Four active',
      m.correct + ' / ' + m.counts.shown,
      m.wrong,
      m.infrastructure,
      ms(m.p95_us),
      ms(lastDecision(groups[i])),
    ];
  });
  paper.replaceChildren(
    tag('div', 'Haris Papadopoulos   /   Model serving   /   Decision brief', 'note'),
    tag('h1', 'Four reviewers, one GPU'),
    tag(
      'p',
      'Test a scheduled session with one active question and room for three to wait. Keep human approval for every suggestion. The broader service remains on hold.'
    ),
    tag('h2', 'The same workload, two designs'),
    tag(
      'p',
      'Four questions every two seconds, 34 groups per design. Each suggestion requires two matching answers with token scores of at least .99. All time includes waiting.'
    ),
    table(
      ['Design', 'Right / shown', 'Wrong', 'Service referrals', 'p95', 'Group ' + wave + ' last'],
      rows
    ),
    tag(
      'p',
      'The last column gives the time of the final decision in the selected group. Both designs also withheld 16 disagreements and 10 low scores.'
    ),
    tag('h2', 'Group ' + wave + ' of 34'),
    tag('p', why),
    tag('h2', 'Why keep the limits?'),
    tag(
      'p',
      'One active worker reached 90% accuracy exactly. One more error would fail. The serial design passed checks for late work, a stopped model and an explicit restart. The earlier continuous traffic proposal failed recovery. A longer startup check failed to solve it.'
    ),
    tag('h2', 'What to authorize next'),
    tag(
      'p',
      'Compare the supervised session against unassisted review on new approved material. Keep the manual route through restart. Stop if consequential errors or review time increase.'
    ),
    tag('h2', 'Limits'),
    tag(
      'p',
      'One workstation, one-letter answers and 136 reused TeleQnA questions. This is an independent, AI-assisted rehearsal with fictional buyer requirements. No production use or customer outcomes are implied.'
    ),
    source
  );
}
function render() {
  const groups = designs.map((name) => data[name].groups[wave - 1]);
  const [a, b] = groups.map(lastDecision);
  const faster =
    a === b
      ? 'The last decisions arrived together.'
      : (a < b ? 'Starting all four together' : 'Starting one at a time') +
        ' finished the last decision ' +
        ms(Math.abs(b - a)) +
        ' sooner.';
  const reason =
    wave === 21
      ? 'Four active workers missed the 1,850 ms cutoff on all four questions. With one worker, the last of four correct suggestions arrived in ' +
        ms(b) +
        '.'
      : 'The last decision took ' +
        ms(a) +
        ' with four workers and ' +
        ms(b) +
        ' with one. ' +
        faster;
  $('plots').replaceChildren(...groups.map(panel));
  $('wave').value = wave;
  $('wave').setAttribute('aria-valuetext', 'Group ' + wave + ' of 34');
  $('chosen').textContent = wave;
  $('why').textContent = reason;
  $('prev').disabled = wave === 1;
  $('next').disabled = wave === 34;
  memo(setLink({ group: wave }), reason, groups);
}

function download() {
  const entries = [
    [
      'design',
      'group',
      'arrival_position',
      'scheduled_to_arrival_us',
      'scheduled_to_worker_us',
      'worker_finish_us',
      'decision_us',
      'route',
      'correct_if_shown',
    ],
  ];
  for (const name of designs)
    data[name].groups.forEach((group, i) => {
      for (const { position, begin_us: start, result: r } of group)
        entries.push([
          name,
          i + 1,
          position,
          r.arrival_us,
          start,
          r.worker_us,
          r.decision_us,
          r.route,
          r.correct ?? '',
        ]);
    });
  csv('four-reviewers.csv', entries);
}

async function start() {
  const values = await Promise.all(
    ['arrivals', 'readiness', 'waves'].map(async (k) => {
      const r = await fetch('../benchmarks/' + k + '.json');
      if (!r.ok) throw Error('Missing service study');
      return r.json();
    })
  );
  const trial = verifyService(...values);
  data = trial.waves;
  const a = data.immediate,
    b = data.serial;
  const wins = b.groups.filter((g, i) => lastDecision(g) < lastDecision(a.groups[i])).length;
  if (
    !data.next ||
    a.outcome.p95_us !== 1687053 ||
    b.outcome.p95_us !== 1059511 ||
    a.outcome.correct !== 95 ||
    a.outcome.counts.shown !== 106 ||
    b.outcome.correct !== 99 ||
    b.outcome.counts.shown !== 110 ||
    a.outcome.counts.deadline !== 4 ||
    a.missed.filter(Boolean).length !== 1 ||
    !a.missed[20] ||
    wins !== 21 ||
    trial.arrivals.highest !== null ||
    trial.arrivals.rates[8].infrastructure !== 71 ||
    trial.readiness.basic.missed !== 3 ||
    trial.readiness.extended.missed !== 4
  )
    throw Error('This page describes the saved run only');
  $('wave').addEventListener('input', () => {
    wave = +$('wave').value;
    render();
  });
  $('prev').addEventListener('click', () => {
    wave = Math.max(1, wave - 1);
    render();
  });
  $('next').addEventListener('click', () => {
    wave = Math.min(34, wave + 1);
    render();
  });
  $('reset').addEventListener('click', () => {
    wave = 21;
    render();
  });
  $('print').addEventListener('click', () => window.print());
  $('download').addEventListener('click', download);
  render();
  $('print').disabled = $('reset').disabled = false;
  $('status').hidden = true;
  $('activity').hidden = false;
}
start().catch(handleFailure);
