export const $ = (id) => document.getElementById(id);
export function tag(name, text, cls) {
  const e = document.createElement(name);
  if (text != null) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
export function stats(pairs) {
  const list = tag('dl', null, 'stats');
  for (const [name, value] of pairs) {
    const d = tag('div');
    d.append(tag('dt', name), tag('dd', value));
    list.append(d);
  }
  return list;
}
export function table(columns, rows) {
  const t = tag('table');
  const head = t.createTHead().insertRow();
  for (const title of columns) {
    const col = tag('th', title);
    col.scope = 'col';
    head.append(col);
  }
  const body = t.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    for (const [i, value] of row.entries()) {
      const cell = tag(i === 0 ? 'th' : 'td', value);
      if (!i) cell.scope = 'row';
      tr.append(cell);
    }
  }
  return t;
}
export function csv(name, rows) {
  const url = URL.createObjectURL(
    new Blob(
      [
        rows
          .map((r) => r.map((value) => '"' + String(value).replaceAll('"', '""') + '"').join(','))
          .join('\r\n') + '\r\n',
      ],
      { type: 'text/csv;charset=utf-8' }
    )
  );
  const a = tag('a');
  a.download = name;
  a.href = url;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
export function setLink(obj) {
  const url = new URL(location.pathname, location.origin);
  url.search = new URLSearchParams(obj);
  $('scenario-url').href = url.href;
  return url.href;
}
export function handleFailure() {
  $('status').hidden = false;
  $('status').textContent =
    'The saved results could not be verified. Reload the page or open the full analysis below.';
  $('activity').hidden = true;
  $('print').disabled = $('reset').disabled = true;
}
