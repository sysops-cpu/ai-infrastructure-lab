/**
 * Retrieval proposes sources. Policy determines whether the operator can use them.
 * No text generation, no device control and no customer reports in this corpus.
 */
const stop = new Set(
  'a an at of to in their the my is were and or by up it what with only for between are as on have has do can this after be through over from why i while which during our me than one how then for but when into still us all was two we seems will any'.split(
    ' ',
  ),
);
function terms(s) {
  return s
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((w) => w.length > 1 && !stop.has(w))
    .map((w) => (w.length > 4 ? w.replace(/(ing|ed|s)$/, '') : w));
}

export function lexical(prompt, docs) {
  const query = [...new Set(terms(prompt))];
  const corpus = docs.map((d) => terms(d.title + ' ' + d.scope));
  const avg = corpus.reduce((a, row) => a + row.length, 0) / corpus.length;
  const weights = query.map((t) => {
    const df = corpus.filter((d) => d.includes(t)).length;
    return Math.log(1 + (corpus.length - df + 0.5) / (df + 0.5));
  });
  return corpus.map((tokens) =>
    query.reduce((score, word, i) => {
      const tf = tokens.filter((w) => w === word).length;
      return score + (weights[i] * tf * 2.2) / (tf + 1.2 * (0.25 + (0.75 * tokens.length) / avg));
    }, 0),
  );
}

export function rank(prompt, docs, cosines = null, mode = 'hybrid') {
  if (!['lexical', 'neural', 'hybrid'].includes(mode)) throw new Error('Unknown retrieval mode');
  if (!cosines && mode !== 'lexical') throw new Error('Cosine scores required');
  const active = docs.filter((d) => d.status === 'active');
  const scores = lexical(prompt, active);
  return active
    .map((d, i) => {
      const dense = cosines ? cosines[d.id] : null;
      if (cosines && (!Number.isFinite(dense) || dense < -1.001 || dense > 1.001))
        throw new Error('Missing or invalid cosine for ' + d.id);
      const sparse = scores[i] / (scores[i] + 4);
      const score =
        mode === 'lexical' ? sparse : mode === 'neural' ? dense : 0.7 * dense + 0.3 * sparse;
      return { doc: d, score, bm25: scores[i], dense };
    })
    .sort((a, b) => b.score - a.score || a.doc.id.localeCompare(b.doc.id));
}

// Cues are a small, explicit applicability check. Never treat a similarity as an approval.
const cues = {
  fec: /\bfec\b|correct(ed|ion)|decoder|codeword|uncorrectable/i,
  thermal: /heat|warm|temp(erature)?\b|hot|cool down/i,
  lane: /\b(lane|channel|fiber|strand)\b/i,
  state: /\bmanagement\b|ready|data\s?path|initializ|startup/i,
  counter: /counter|poll|wrap|backwards|reset/i,
  pattern: /pattern|prbs|checker|generator/i,
  mapping: /deskew|polarity|lane (order|map|alignment)|swapped|crossed|fixture drawing/i,
  clock: /timestamp|clock|event time|out of order|time offset/i,
  version: /firmware|builds?\b|software/i,
  duration: /\blumen\b/i,
  optics: /meters?\b|reference plane|\btap\b|two instruments/i,
};
const needsAuthority =
  /\b(?:thresholds?|limits?|maximum|minimum|compliance|certif\w*|warranty|guarantee|contract|pass\/fail|allowed|price|wattage)\b/i;
const missing =
  'No supported check. Provide a timestamped symptom and identify the affected interface.';
export function triage(prompt, docs, cosines = null, mode = cosines ? 'hybrid' : 'lexical') {
  const ranking = rank(prompt, docs, cosines, mode);
  const hold = (reason) => ({ status: 'hold', reason, sources: [], checks: [], ranking, mode });
  if (needsAuthority.test(prompt))
    return hold(
      'The notes cannot establish an acceptance limit. Request the applicable specification and revision.',
    );
  // Bound the candidate set. In lexical-only mode a report needs a topic cue and
  // at least a small BM25 match. A single word can otherwise outrank all evidence.
  const threshold = { lexical: 0.32, neural: 0.32, hybrid: 0.3 }[mode];
  const candidates = ranking
    .slice(0, 4)
    .filter((r) => r.score >= threshold && cues[r.doc.topic]?.test(prompt));
  if (!candidates.length) return hold(missing);
  const best = candidates[0];
  const chosen = candidates.filter((r) => r.score >= best.score - 0.23).slice(0, 2);
  // Check every current note for each topic, even if only one appears in the top four.
  for (const { doc } of chosen) {
    const family = docs.filter((d) => d.status === 'active' && d.topic === doc.topic);
    if (new Set(family.map((d) => d.check)).size > 1) {
      return {
        status: 'conflict',
        reason:
          'Two current notes give different instructions. Ask the procedure owner which revision applies.',
        sources: family,
        checks: [],
        ranking,
        mode,
      };
    }
  }
  const sources = [...new Map(chosen.map((r) => [r.doc.topic, r.doc])).values()];
  return {
    status: 'check',
    reason: 'Review the cited observations before isolating a cause.',
    sources,
    checks: sources.map((d) => ({ id: d.id, text: d.check })),
    ranking,
    mode,
  };
}

export function exact(result, fixture) {
  const ids = result.sources.map((x) => x.id).sort();
  return (
    result.status === fixture.want &&
    JSON.stringify(ids) === JSON.stringify([...fixture.sources].sort())
  );
}
