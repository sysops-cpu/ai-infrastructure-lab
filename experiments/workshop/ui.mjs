import {
  MAX_BYTES,
  freezeTerms,
  parseCounts,
  assess,
  decide,
  maxOffer,
  sampleFiles,
  sampleTerms,
} from './core.mjs';
const el = (id) => document.getElementById(id);
function node(t, s, cl) {
  const child = document.createElement(t);
  if (s != null) child.textContent = s;
  if (cl) child.className = cl;
  return child;
}
function visible(id, yes) {
  el(id).hidden = !yes;
}
function download(name, body) {
  const url = URL.createObjectURL(new Blob([body], { type: 'text/csv;charset=utf-8' }));
  const a = node('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
function draw(id, label, r, detail) {
  const panel = el(id);
  panel.className = r.passed ? 'good' : 'bad';
  const rows = node('dl');
  const seconds = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' s';
  for (const [key, value] of [
    [
      r.weeks.length > 1 && locked.terms.calendar === 'weekly' ? 'Worst week short' : 'Time short',
      seconds(r.risk),
    ],
    ['Time allowed', seconds(r.budget)],
    ['Server-hours short', (r.missing / 3600).toFixed(4)],
    ['Weeks over limit', r.badWeeks + ' / ' + r.weeks.length],
    ['Peak unavailable', r.peak],
    ['Longest shortfall', seconds(r.longest)],
  ]) {
    const block = node('div');
    block.append(node('dt', key), node('dd', value));
    rows.append(block);
  }
  panel.replaceChildren(
    node('h3', label),
    node('p', r.passed ? 'Within budget' : 'Outside budget', 'big'),
    rows,
    node('p', detail, 'fine')
  );
}
let locked, scored;
async function file(id) {
  const f = el(id).files[0];
  if (!f) throw Error('Choose a CSV file first.');
  if (f.size > MAX_BYTES) throw Error('Choose a file no larger than 4 MB.');
  return new TextDecoder('utf-8', { fatal: true }).decode(await f.arrayBuffer());
}
function wire(id, action) {
  el(id).addEventListener('click', async () => {
    const fields = [...document.querySelectorAll('button,input,select')];
    for (const item of fields) item.disabled = true;
    visible('error', false);
    try {
      await action();
    } catch (e) {
      el('error').textContent =
        e instanceof TypeError || e instanceof DOMException
          ? 'Cannot read the file. Choose a local UTF-8 CSV.'
          : e.message;
      visible('error', true);
      el('error').scrollIntoView({ block: 'center' });
    } finally {
      for (const item of fields) item.disabled = false;
    }
  });
}
async function begin(demo) {
  const t = demo
    ? Object.freeze({ ...sampleTerms })
    : freezeTerms(...['fleet', 'offer', 'target', 'calendar'].map((k) => el(k).value));
  const intervals = parseCounts(demo ? sampleFiles[0] : await file('first'), t.fleet);
  const a = assess(t, intervals);
  locked = { terms: t, intervals, a, demo };
  const label = t.target / 100 + '% ' + (t.calendar === 'weekly' ? 'every week' : 'per period');
  el('origin').textContent =
    (demo ? 'Fictional example' : 'Local counts') + '  /  Terms fixed before evaluation';
  el('terms').textContent = t.offer + ' of ' + t.fleet + ' servers · ' + label;
  draw(
    'sizing',
    '01  /  Sizing',
    a,
    'The largest offer this period alone could cover is ' +
      maxOffer(t, intervals) +
      ' servers. The fixed test keeps the original promise of ' +
      t.offer +
      '.'
  );
  visible('file-two', !demo);
  el('evaluate').textContent = demo ? 'Reveal the example result' : 'Test the later period';
  visible('input-info', false);
  visible('setup', false);
  visible('locked', true);
  el('terms').focus();
}
async function evaluate() {
  if (!locked || scored) return;
  const { terms: t, demo, a, intervals } = locked;
  const later = parseCounts(demo ? sampleFiles[1] : await file('second'), t.fleet);
  const same = JSON.stringify(intervals) === JSON.stringify(later);
  const b = assess(t, later);
  scored = b;
  const claim = decide(a, b, same);
  draw(
    'result',
    '02  /  Evaluation',
    b,
    'The same reserve of ' +
      (t.fleet - t.offer) +
      ' servers applies. The later data did not change the offer.'
  );
  el('verdict').textContent = claim;
  el('finish').classList.toggle('bad', !a.passed || !b.passed || same);
  el('next').textContent =
    (same ? 'The two series are identical after normalization. Verify independent periods. ' : '') +
    (!a.passed || !b.passed
      ? 'Keep existing reservations. Agree on a different commitment or recovery plan and collect a fresh evaluation period.'
      : same
        ? 'A repeated file cannot provide independent evidence.'
        : 'Test placement and recovery with a representative workload before offering a guarantee.') +
    (demo ? ' In this fictional example a pooled target would hide a missed week.' : '');
  visible('evaluation', false);
  visible('result', true);
  visible('finish', true);
  el('verdict').focus();
}
function exportReport() {
  if (!scored) return;
  const { terms: t, demo, a } = locked;
  const rows = [
    [
      'source',
      'pool',
      'offer',
      'target_basis_points',
      'accounting',
      'period',
      'week',
      'seconds_short',
      'weekly_limit_seconds',
      'period_pass',
      'decision',
    ],
  ];
  for (const [period, r] of [
    ['sizing', a],
    ['evaluation', scored],
  ])
    r.weeks.forEach((v, i) =>
      rows.push([
        demo ? 'fictional' : 'local',
        t.fleet,
        t.offer,
        t.target,
        t.calendar,
        period,
        i + 1,
        v,
        (604800 * (10000 - t.target)) / 10000,
        r.passed,
        el('verdict').textContent,
      ])
    );
  download('capacity-workshop.csv', rows.map((row) => row.join(',')).join('\r\n') + '\r\n');
}
function clear() {
  locked = null;
  scored = null;
  for (const id of ['first', 'second']) el(id).value = '';
  for (const id of ['sizing', 'result', 'terms', 'origin', 'verdict', 'next', 'error'])
    el(id).replaceChildren();
  for (const [id, x] of Object.entries(sampleTerms)) el(id).value = String(x);
  for (const k of ['setup', 'input-info', 'evaluation', 'file-two']) visible(k, true);
  for (const k of ['locked', 'finish', 'result', 'error']) visible(k, false);
}
wire('demo', () => begin(true));
wire('lock', () => begin(false));
wire('evaluate', evaluate);
el('clear').addEventListener('click', () => {
  clear();
  el('fleet').focus();
});
el('print').addEventListener('click', () => window.print());
el('csv').addEventListener('click', exportReport);
for (const [i, k] of ['first', 'second'].entries())
  el('get-' + k).addEventListener('click', () => download('example-' + k + '.csv', sampleFiles[i]));
clear();
visible('loading', false);
visible('workshop', true);
