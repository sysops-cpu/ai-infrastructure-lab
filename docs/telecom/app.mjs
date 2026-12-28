import {
  arms,
  followUp,
  grid,
  initial,
  validate,
  topics,
  names,
  summary,
  drift,
  readUrl,
} from '../engine/telecom.mjs';
import { $, csv, tag, table, stats, setLink, handleFailure } from '../engine/study-ui.mjs';

const state = readUrl(location.search);
const pc = (f) => (f == null ? '—' : (100 * f).toFixed(1) + '%');
const ms = (n) => Math.round(n).toLocaleString('en-US') + ' ms';
const counts = (v) => v.toLocaleString('en-US');
const labels = {
  timely: 'Correct on time',
  late: 'Correct but late',
  wrong: 'Wrong',
  referred: 'Referred',
  failed: 'Call failed',
};
const column = ['Model', 'Shown', 'Correct', 'Accuracy', 'Correct by deadline', 'p95', 'Verdict'];
let data, current, rows, options, choice;

function measure(label, value, term, pass) {
  const el = tag('div', null, pass ? 'metric pass' : 'metric');
  el.append(
    tag('h3', label),
    tag('span', value, 'v'),
    tag('p', (pass ? 'Met' : 'Missed') + ' · ' + term)
  );
  return el;
}
function plot(s) {
  const c = s.conditions;
  $('measures').replaceChildren(
    measure('Accuracy when shown', pc(s.accuracy), 'at least 90%', c[0]),
    measure('Questions answered', pc(s.coverage), 'at least 40%', c[1]),
    measure('Decision time p95', ms(s.p95), 'at most 2,000 ms', c[2]),
    measure('Failed calls', counts(s.failedCalls), 'zero failures', c[3])
  );
  const legend = [];
  for (const [key, label] of Object.entries(labels)) {
    if (s[key] || key !== 'failed')
      legend.push(tag('span', s[key] + ' ' + label.toLowerCase(), 'key ' + key));
  }
  $('legend').replaceChildren(...legend);
  const panels = topics.map((name, topic) => {
    const d = tag('div');
    const points = tag('div', null, 'matrix');
    points.setAttribute('aria-hidden', 'true');
    const part = summary(
      rows.filter((r) => r.topic === topic),
      state.policy,
      state.threshold
    );
    for (const x of part.scores) points.append(tag('i', null, x.state));
    const detail = [
      part.timely + ' on time and right',
      part.late + ' late and right',
      part.wrong + ' wrong',
      part.referred + ' referred',
      part.failed + ' failed',
    ].join(', ');
    const alt = tag('span', detail, 'visually');
    const caption = tag(
      'p',
      part.correct +
        ' right / ' +
        part.shown +
        ' shown · ' +
        (part.accuracy == null ? 'No score' : pc(part.accuracy)),
      'fine'
    );
    d.append(tag('h4', name), points, caption, alt);
    return d;
  });
  $('topics').replaceChildren(...panels);
  const estimate = s.ci
    ? 'For the ' +
      s.shown +
      ' suggestions shown, the descriptive 95% Wilson interval for accuracy is ' +
      pc(s.ci[0]) +
      ' to ' +
      pc(s.ci[1]) +
      '. Related questions and shared bursts can weaken the independence assumption.'
    : 'No answers shown. Accuracy cannot be estimated.';
  $('estimate').textContent =
    estimate +
    ' The original split was balanced across topics. This interval cannot predict customer performance.';
}

function detail() {
  const changed = rows.filter((x) => x.agree === false);
  const stable = rows.filter((x) => x.agree);
  const gain = changed.filter((r) => !r.first.right && r.second.right).length;
  const loss = changed.filter((r) => r.first.right && !r.second.right).length;
  const stableWrong = stable.filter((r) => !r.first.right).length;
  $('changed').textContent =
    names[state.device] +
    ' chose a different underlying answer on ' +
    changed.length +
    ' of ' +
    (changed.length + stable.length) +
    ' complete pairs. ' +
    gain +
    ' changed from wrong to right, ' +
    loss +
    ' from right to wrong and ' +
    (changed.length - loss - gain) +
    ' between wrong choices. Both orders agreed on ' +
    stableWrong +
    ' wrong answers.';
  const large = ['C', 'D'].includes(state.device);
  const d = drift(data[large ? 'C' : 'A'].test, data[large ? 'D' : 'B'].test);
  $('devices').textContent =
    'With question order fixed, the CPU and GPU picked different first answers on ' +
    (d.compared - d.matches) +
    ' of ' +
    d.compared +
    ' items. Only the CPU was correct on ' +
    d.cpuOnly +
    ', and only the GPU was correct on ' +
    d.gpuOnly +
    '.';
  const blocks = Array.from({ length: 6 }, (_, i) => {
    const x = summary(rows.slice(i * 96, (i + 1) * 96), state.policy, state.threshold);
    return [i + 3, x.shown, x.correct, x.wrong, x.timely, ms(x.p95)];
  });
  $('blocks').replaceChildren(
    table(['Block', 'Shown', 'Correct', 'Wrong', 'Correct by deadline', 'p95'], blocks)
  );
}

function decisionText(s) {
  const first = state.policy === 'once';
  const mode = first
    ? 'One pass'
    : state.policy === 'score'
      ? 'Agreement and score ≥ ' + state.threshold
      : 'Agreement only';
  const ok = s.conditions.every(Boolean);
  let title = s.passed ? 'Meets the pilot criteria' : 'Keep the manual workflow';
  if (!first) title = ok ? 'Exploratory result only' : 'This filter still falls short';
  if (!first && !s.shown) title = 'Nothing shown to the trainee';
  const note =
    names[state.device] + ' · ' + (first ? 'Original test' : 'Exploratory') + ' · ' + mode;
  const result =
    s.timely +
    ' correct suggestions arrived on time. ' +
    s.wrong +
    ' suggestions were wrong. ' +
    s.referred +
    ' questions would need manual answers.' +
    (s.failed ? ' ' + s.failed + ' questions had a failed call.' : '');
  const extra = first ? '' : ' This option did not qualify during calibration.';
  return { title, note, result: result + extra };
}

function fixed() {
  options = arms.map((key) => {
    const s = summary(data[key].test, 'once');
    return [
      names[key],
      s.shown,
      s.correct,
      pc(s.accuracy),
      s.timely,
      ms(s.p95),
      s.passed ? 'Pilot' : 'Hold',
    ];
  });
  const t = table(column, options);
  t.createCaption().textContent = 'Original one-pass options · 576 questions each';
  $('all-arms').replaceChildren(t);
  $('buyer-call').textContent = choice
    ? 'Test ' + names[choice[0]] + ' with a reviewer'
    : 'Keep the manual workflow';
  $('buyer-evidence').textContent = choice
    ? 'The leading configuration meets the frozen terms. A supervised field test must confirm the impact on reviewer time before wider use.'
    : 'None of the four choices cleared the agreed requirements. A hardware purchase based on latency alone would leave the training team correcting too many answers.';
}

function printMemo(info, link) {
  $('paper').replaceChildren(
    tag('div', 'Haris Papadopoulos   /   Model evaluation   /   Decision brief', 'note'),
    tag('h1', 'Keep broad telecom review manual'),
    tag('p', $('buyer-evidence').textContent),
    tag('h2', 'Decision terms'),
    tag(
      'p',
      'For a supervised exercise, show correct suggestions at least 90% of the time and answer at least 40% of questions. At least 95% of all decisions must arrive within two seconds. No required call may fail.'
    ),
    table(column, options),
    tag(
      'p',
      'One pass per question, scored on 576 items held out of calibration. No two-pass threshold qualified on the first 192 questions.'
    ),
    tag('h2', 'Selected view'),
    tag('p', info.note),
    tag(
      'p',
      info.result +
        ' Accuracy ' +
        pc(current.accuracy) +
        ', coverage ' +
        pc(current.coverage) +
        ', p95 ' +
        ms(current.p95) +
        '.'
    ),
    tag('h2', 'Separate terminology pilot'),
    tag(
      'p',
      'On 136 new terminology items, the fixed two-pass rule gave 99 correct suggestions in 110 shown, referred 26 and met the deadline at 1,501 ms p95. That is exactly 90.0% accuracy. One more miss would fail. The later serving test supports only a scheduled, supervised session.'
    ),
    tag('h2', 'Next decision'),
    tag(
      'p',
      'Compare a supervised workflow with an unassisted baseline on new, authorized questions. Check review time and consequential errors. Keep the manual process if either worsens.'
    ),
    tag('h2', 'Limits'),
    tag(
      'p',
      'Independent, AI-assisted exercise using a balanced subset of TeleQnA by Maatouk et al. Qwen2.5 selects a single letter. This does not measure explanations, field adoption or job performance. CPU and Vulkan GPU ran on one workstation.'
    ),
    tag('p', 'Replay this view  ·  ' + link, 'address rule')
  );
}

function render() {
  for (const key of Object.keys(initial)) $(key).value = String(state[key]);
  $('threshold').disabled = state.policy !== 'score';
  rows = data[state.device].test;
  current = summary(rows, state.policy, state.threshold);
  const info = decisionText(current);
  $('mode').textContent = info.note;
  $('reason').textContent = info.result;
  $('outcome').textContent = info.title;
  $('decision').classList.toggle('clear', current.passed);
  plot(current);
  detail();
  const link = setLink(state);
  printMemo(info, link);
}

function download() {
  const list = [
    [
      'arm',
      'question_index',
      'block',
      'topic',
      'policy',
      'floor',
      'decision_ms',
      'shown',
      'matches_key_if_shown',
      'outcome',
      'agrees_after_rotation',
      'min_score',
    ],
  ];
  rows.forEach((row, i) => {
    const x = current.scores[i];
    list.push([
      state.device,
      i + 1,
      3 + Math.floor(i / 96),
      topics[row.topic],
      state.policy,
      state.policy === 'score' ? state.threshold : '',
      x.ms,
      x.shown,
      x.shown ? x.right : '',
      x.state,
      row.agree ?? '',
      row.agree == null ? '' : Math.min(row.first.score, row.second.score),
    ]);
  });
  csv('telecom-' + state.device + '-' + state.policy + '.csv', list);
}

function showFollowUp(report) {
  const { result: r, errors, whatIf } = followUp(report);
  if (
    !r.passed ||
    r.shown !== 110 ||
    r.correct !== 99 ||
    r.wrong !== 11 ||
    r.referred !== 26 ||
    r.p95 !== 1500.649 ||
    whatIf
  )
    throw Error('Unexpected follow-up');
  $('follow-stats').replaceChildren(
    stats([
      ['Correct when shown', r.correct + ' / ' + r.shown],
      ['Coverage', pc(r.coverage)],
      ['Decision p95', ms(r.p95)],
      ['Failed calls', r.failedCalls + ' / 272'],
    ])
  );
  $('terms-grid').replaceChildren(...r.scores.map((s) => tag('i', null, s.state)));
  $('term-counts').textContent =
    r.timely + ' correct on time · ' + r.wrong + ' wrong · ' + r.referred + ' referred';
  $('lex-errors').textContent =
    'Wrong suggestions appear at positions ' +
    errors.join(', ') +
    ' in the fixed follow-up order. Each had matching answers and both scores at least .99.';
  const btn = $('extra-error');
  function update(extra) {
    btn.setAttribute('aria-pressed', String(extra));
    btn.textContent = extra
      ? 'Return to the measured result'
      : 'What if one more answer were wrong?';
    $('swing').textContent = extra
      ? 'Hypothetical result. 98 of 110 is ' +
        pc((r.correct - 1) / r.shown) +
        '. The pilot would fail the accuracy gate.'
      : 'Measured accuracy is ' + pc(r.accuracy) + '. The required minimum is 90%.';
  }
  btn.addEventListener('click', () => update(btn.getAttribute('aria-pressed') !== 'true'));
  update(false);
  $('confirm').hidden = false;
}
async function start() {
  const response = await fetch('../benchmarks/telecom.json');
  if (!response.ok) throw Error('Missing file');
  const raw = await response.json();
  data = validate(raw);
  const later = await fetch('../benchmarks/lexicon.json');
  if (!later.ok) throw Error('Missing follow-up');
  showFollowUp(await later.json());
  choice = raw.summary.choice;
  if (arms.some((k) => raw.summary.profiles[k].threshold !== null))
    throw Error('This page describes only the recorded run');
  for (const t of grid) $('threshold').add(new Option(String(t), String(t)));
  for (const k of Object.keys(initial))
    $(k).addEventListener('change', () => {
      state[k] = k === 'threshold' ? Number($(k).value) : $(k).value;
      render();
    });
  $('print').addEventListener('click', () => window.print());
  $('download').addEventListener('click', download);
  $('reset').addEventListener('click', () => {
    Object.assign(state, initial);
    render();
  });
  $('activity').hidden = false;
  fixed();
  render();
  $('status').hidden = true;
  $('print').disabled = $('reset').disabled = false;
}
start().catch(handleFailure);
