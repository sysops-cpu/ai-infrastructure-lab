import { triage } from '../engine/linkops.mjs';
const get = (id) => document.getElementById('probe-' + id);
export async function inspectBatch(notes, fixture) {
  const select = get('config');
  const response = await fetch('../engine/neighbors.json');
  if (!response.ok) throw Error('The controlled scores are unavailable.');
  const rows = await response.json();
  const results = rows.map((row) => triage(fixture.prompt, notes, row.cosines, 'neural'));
  const base = results[0];
  const value = (r) => r.ranking[0].score.toFixed(6);
  select.replaceChildren(
    ...rows.map((r, i) => new Option(r.label + ' · ' + r.ids.length + ' × ' + r.width, i)),
  );
  select.disabled = false;
  function render() {
    const i = select.selectedIndex,
      row = rows[i],
      result = results[i];
    get('group').textContent =
      row.ids.join(' · ') + '  /  ' + row.width + ' tokens per row after padding.';
    get('topic').textContent =
      'Top note · ' + result.ranking[0].doc.id + ' · ' + result.ranking[0].doc.title;
    get('score').textContent = value(result);
    get('base').textContent = value(base);
    get('heading').textContent =
      result.status === 'hold' ? 'Withhold the check' : 'Recommend a check';
    get('why').textContent =
      result.status === 'hold'
        ? 'The score is below the cutoff. The label calls for a temperature check, so this is a miss.'
        : result.checks[0].text;
  }
  select.selectedIndex = 3;
  select.onchange = render;
  render();
}
