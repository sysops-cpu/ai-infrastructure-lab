import { readStream, decide } from './engine/stream.mjs';
const $ = (id) => document.getElementById(id);
const format = (ms) =>
  ms === null ? '—' : ms.toLocaleString('en-US', { maximumFractionDigits: 1 }) + ' ms';
const noun = (n, unit) => n + ' ' + unit + (n === 1 ? '' : 's');
function element(tag, cls, text = '') {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = text;
  return el;
}
function bar(value, kind) {
  const row = element('div', 'latency ' + kind);
  const track = element('div', 'delay-track');
  track.setAttribute('aria-hidden', 'true');
  const shape = element('div', 'delay-fill');
  shape.style.width = (value / 2200) * 100 + '%';
  track.append(shape);
  row.append(
    element('span', 'vis-label', kind === 'solo' ? 'Solo' : 'Burst'),
    track,
    element('span', 'mono', format(value)),
  );
  return row;
}

async function start() {
  const records = await Promise.all(
    ['slots', 'threads'].map(async (study) => {
      const response = await fetch('./benchmarks/stream-' + study + '.json');
      if (!response.ok) throw new Error('No report');
      return readStream(await response.json());
    }),
  );
  const tabs = Array.from(document.querySelectorAll('[data-study]'));
  let index = 0;
  function render() {
    const budget = Number($('first-budget').value);
    const { selected, trials } = decide(records[index], budget);
    const unit = index ? 'thread' : 'slot';
    $('budget-value').textContent = format(budget);
    $('first-budget').setAttribute('aria-valuetext', format(budget));
    $('slot-label').textContent = index
      ? 'Vary batch threads · Four slots fixed'
      : 'Vary slots · Four batch threads fixed';
    $('stream-outcome').textContent =
      selected === null
        ? 'No setting qualifies'
        : noun(selected, unit) + (selected === 1 ? ' qualifies' : ' qualify');
    const best = trials.find((t) => t.setting === selected);
    const fastest = trials.reduce((a, b) => (a.burst.first <= b.burst.first ? a : b));
    $('stream-reason').textContent = best
      ? 'Smallest passing setting. Its burst p95 was ' +
        format(best.burst.first) +
        ' to first output and ' +
        format(best.burst.end) +
        ' to finish. It met both limits in ' +
        best.blocksPassed +
        ' of 6 blocks.'
      : 'The fastest burst p95 reached ' +
        format(fastest.burst.first) +
        ' with ' +
        noun(fastest.setting, unit) +
        '. The first-output limit is ' +
        format(budget) +
        '.';
    $('stream-note').textContent =
      budget === 500
        ? 'Original target · 500 ms'
        : 'What-if target · The original test used 500 ms.';
    $('stream-chart').style.setProperty('--budget', (100 * budget) / 2200 + '%');
    $('stream-chart').replaceChildren(
      ...trials.map((t) => {
        const li = element('li', 'slot-row');
        const head = element('div', 'between');
        head.append(
          element('strong', '', noun(t.setting, unit)),
          element(
            'span',
            'pass-state' + (t.qualifies ? ' yes' : ''),
            t.qualifies ? 'Pass' : 'Miss',
          ),
        );
        li.append(head, bar(t.solo.first, 'solo'), bar(t.burst.first, 'burst'));
        return li;
      }),
    );
    $('stream-body').replaceChildren(
      ...trials.map((t) => {
        const row = element('tr', '');
        const name = element('th', '', noun(t.setting, unit));
        name.scope = 'row';
        row.append(
          name,
          element('td', '', format(t.solo.end)),
          element('td', '', format(t.burst.end)),
          element('td', '', t.blocksPassed + ' / 6'),
        );
        return row;
      }),
    );
    tabs.forEach((t, n) => t.setAttribute('aria-pressed', String(index === n)));
  }
  tabs.forEach(
    (b, i) =>
      (b.onclick = () => {
        index = i;
        render();
      }),
  );
  $('budget-reset').onclick = () => {
    $('first-budget').value = 500;
    render();
  };
  $('first-budget').oninput = render;
  render();
  $('stream-controls').hidden = false;
  $('stream-ready').hidden = true;
}
start().catch(() => {
  $('stream-ready').textContent =
    'Interactive results unavailable. The reports and source data are linked below.';
});
