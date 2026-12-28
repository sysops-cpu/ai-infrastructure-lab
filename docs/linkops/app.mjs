import { triage, exact } from '../engine/linkops.mjs';
import { inspectBatch } from './drift.mjs';
const $ = (id) => document.getElementById(id);
const text = (id, txt) => ($(id).textContent = txt);
function el(tag, txt, cls = '') {
  const x = document.createElement(tag);
  x.textContent = txt;
  x.className = cls;
  return x;
}
const json = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw Error('Unable to load lab data');
  return r.json();
};
const titles = {
  hold: 'Request more evidence',
  conflict: 'Pause the sign-off',
  check: 'Check the cited evidence',
};
const types = { hold: 'Hold', conflict: 'Conflict', check: 'Check' };
const hints = {
  lexical: 'Keyword matching runs in this browser. Rules check whether the retrieved notes apply.',
  neural: 'Saved MiniLM cosine scores rank the notes. The rules run in this browser.',
  hybrid: 'The rank combines 70% saved MiniLM similarity with 30% scaled BM25 relevance.',
  nearest: 'Baseline. Always suggest the top MiniLM note, even when two notes disagree.',
};
const labels = {
  lexical:
    'Score = BM25 ÷ (BM25 + 4). A score of at least 0.32 and an applicable topic are required.',
  neural:
    'Score = cosine similarity. A score of at least 0.32 and an applicable topic are required.',
  hybrid: 'Score = 0.7 × cosine + 0.3 × scaled BM25. The cutoff is 0.30.',
  nearest: 'The baseline issues the top cosine match without a policy check.',
};
const selfHosted =
  location.hostname === '127.0.0.1' &&
  location.pathname === '/linkops/' &&
  new URLSearchParams(location.search).get('local') === '1';
const buttons = [...document.querySelectorAll('[data-sample]')];
let docs,
  samples,
  weights,
  version = 0;
function render(prompt, mode, scores, fixture = null) {
  let result = triage(prompt, docs, scores, mode === 'nearest' ? 'neural' : mode);
  if (mode === 'nearest') {
    const doc = result.ranking[0].doc;
    result = {
      ...result,
      status: 'check',
      sources: [doc],
      reason: 'The baseline returns the first match without checking applicability.',
    };
  }
  text('outcome', (fixture?.id ?? 'Custom') + ' · ' + types[result.status]);
  text('answer', titles[result.status]);
  text('reason', result.reason);
  const match = fixture && exact(result, fixture);
  $('review').classList.toggle('wrong', !!fixture && !match);
  if (fixture) {
    const expected =
      types[fixture.want] +
      (fixture.sources.length ? ' · ' + fixture.sources.join(' + ') : ' · no sources');
    text(
      'review',
      (match ? 'Matches the label. ' : 'Known miss. ') +
        (match ? 'Expected ' : 'Reviewer expected ') +
        expected +
        '.',
    );
  } else text('review', 'Unlabeled report. A reviewer must decide whether these notes apply.');
  $('sources').replaceChildren(
    ...result.sources.map((doc) => {
      const article = document.createElement('article');
      const h = el('h4', doc.title);
      h.prepend(el('span', doc.id, 'mono'));
      article.append(h, el('p', doc.check));
      if (result.status === 'check') article.append(el('p', doc.question, 'question'));
      return article;
    }),
  );
  text('score-label', labels[mode]);
  $('rankings').replaceChildren(
    ...result.ranking.map((row) => {
      const tr = el('tr', ''),
        th = el('th', row.doc.id);
      th.scope = 'row';
      th.title = row.doc.title;
      tr.append(
        th,
        ...[row.bm25, row.dense, row.score].map((v) => el('td', v === null ? '—' : v.toFixed(3))),
      );
      return tr;
    }),
  );
}
function choose(id, forceNeural = false) {
  const fixture = samples.get(id);
  if (!fixture) return;
  version++;
  $('run-free').disabled = false;
  $('cases').value = id;
  $('method').disabled = false;
  if (forceNeural) $('method').value = 'neural';
  const mode = $('method').value;
  buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.sample === id)));
  text('prompt', fixture.prompt);
  text('explain', hints[mode]);
  render(fixture.prompt, mode, weights.get(fixture.prompt), fixture);
  const url = new URL(location.href);
  url.search = new URLSearchParams({ report: id, method: mode });
  if (selfHosted) url.searchParams.set('local', '1');
  history.replaceState(null, '', url);
}
async function start() {
  const [notes, core, challenge, record] = await Promise.all(
    [
      '../engine/notes.json',
      '../benchmarks/cases.json',
      '../benchmarks/challenge.json',
      '../engine/scores.json',
    ].map(json),
  );
  docs = notes;
  samples = new Map([...core, ...challenge].map((d) => [d.id, d]));
  weights = new Map(record.samples.map((s) => [s.prompt, s.cosines]));
  inspectBatch(docs, samples.get('T06')).catch(() => {
    text('probe-heading', 'The score replay is unavailable.');
    text('probe-why', 'The full benchmark and controlled inputs are linked below.');
  });
  $('cases').replaceChildren();
  for (const [title, group] of [
    ['Development', core],
    ['Challenge', challenge],
  ]) {
    const g = document.createElement('optgroup');
    g.label = title;
    for (const item of group) g.append(new Option(item.id + ' · ' + item.prompt, item.id));
    $('cases').append(g);
  }
  text(
    'ready',
    samples.size +
      ' reports · ' +
      docs.filter((d) => d.status === 'active').length +
      ' active notes',
  );
  const query = new URLSearchParams(location.search);
  const method = query.get('method');
  if (Object.hasOwn(hints, method)) $('method').value = method;
  choose(samples.has(query.get('report')) ? query.get('report') : 'T41');
  $('cases').onchange = (e) => choose(e.target.value);
  $('method').onchange = () => choose($('cases').value);
  buttons.forEach((b) => (b.onclick = () => choose(b.dataset.sample, true)));
  document
    .querySelectorAll('[data-failure]')
    .forEach((a) => (a.onclick = () => choose(a.dataset.failure, true)));
  if (selfHosted) {
    try {
      const info = await json('/api/encoder');
      if (info.model === record.model) {
        $('local-label').hidden = false;
        text(
          'data',
          'Use fictional examples. If selected, local MiniLM receives the report on this computer only.',
        );
      }
    } catch {
      /* A static file server has no scoring endpoint. */
    }
  }
  $('free').onsubmit = async (e) => {
    e.preventDefault();
    const prompt = $('typed').value.trim();
    if (!prompt) {
      $('typed').focus();
      return;
    }
    const now = ++version;
    const local = !$('local-label').hidden && $('local-mode').checked;
    $('run-free').disabled = true;
    try {
      let scores = null;
      if (local) {
        const response = await fetch('/api/score', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt }),
        });
        if (!response.ok) throw Error('Local encoder unavailable');
        scores = (await response.json()).cosines;
      }
      if (now !== version) return;
      const mode = local ? 'neural' : 'lexical';
      $('method').value = mode;
      $('method').disabled = true;
      $('cases').selectedIndex = -1;
      buttons.forEach((b) => b.setAttribute('aria-pressed', 'false'));
      text('prompt', prompt);
      text('explain', local ? 'Fresh MiniLM scores from the local CPU encoder.' : hints.lexical);
      render(prompt, mode, scores);
      history.replaceState(
        null,
        '',
        location.pathname + (selfHosted ? '?local=1' : '') + '#replay',
      );
    } catch {
      if (now === version)
        text('data', 'The local encoder is unavailable. Uncheck MiniLM to run a keyword search.');
    } finally {
      if (now === version) $('run-free').disabled = false;
    }
  };
}
$('open-transcript').onclick = () => ($('transcript').open = true);
if (location.hash === '#transcript') $('transcript').open = true;
start().catch(() => {
  text('ready', 'Examples unavailable');
  text('answer', 'Reload the lab to try again.');
  text('reason', 'The video and results are available separately.');
});
