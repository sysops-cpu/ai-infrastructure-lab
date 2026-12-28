import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Tokenizer } from '../docs/vendor/tokenizers.min.mjs';
import { tokenize, normalize, dot } from '../docs/engine/embedding.mjs';
import { checked, hashes } from '../docs/engine/vendor.mjs';
import { audit, compareCase, summarize } from '../docs/engine/compare.mjs';

const read = (f) => readFileSync(new URL('../docs/' + f, import.meta.url));
const json = (f) => JSON.parse(read(f));
const cases = [...json('benchmarks/cases.json'), ...json('benchmarks/challenge.json')];
const notes = json('engine/notes.json');
const reference = new Map(json('engine/scores.json').samples.map((s) => [s.prompt, s.cosines]));
const tokenizer = new Tokenizer(
  json('vendor/tokenizer.json'),
  json('vendor/tokenizer_config.json'),
);

test('all shipped model, runtime and license bytes match their pinned digests', () => {
  for (const [name, expected] of Object.entries(hashes))
    assert.equal(
      createHash('sha256')
        .update(read('vendor/' + name))
        .digest('hex'),
      expected,
      name,
    );
});
test('a changed asset or an unrecognized file cannot pass initialization', async () => {
  const good = read('vendor/tokenizer_config.json');
  assert.equal(await checked('tokenizer_config.json', good), good);
  good[90] ^= 1;
  await assert.rejects(checked('tokenizer_config.json', good), /integrity/);
  await assert.rejects(checked('other.json', good), /Unknown/);
});
test('browser tokenizer agrees with the Python tokenizer across all fixtures and notes', () => {
  const inputs = [...notes.map((d) => d.title + '. ' + d.scope), ...cases.map((d) => d.prompt)];
  const ids = inputs.map((s) => tokenize(tokenizer, s));
  // Python reproduction is described in BROWSER.md. Protect model inputs, not just the labels.
  assert.equal(
    createHash('sha256').update(JSON.stringify(ids)).digest('hex'),
    '129f28edd583476559e0b4831e7f3adcbc290d1c7132fca6b809001843690dc1',
  );
});
test('no silent truncation of a custom report', () => {
  assert.throws(() => tokenize(tokenizer, '  '), RangeError);
  assert.throws(() => tokenize(tokenizer, 'a'.repeat(321)), RangeError);
  assert.throws(() => tokenize(tokenizer, '!'.repeat(255)), RangeError);
  assert.equal(tokenize(tokenizer, '!'.repeat(254)).length, 256);
});
test('mean pooling includes special tokens and produces normalized cosine scores', () => {
  const a = normalize([1, 0, 0, 1], 2, 2);
  assert.equal(dot(a, a), 1);
  assert.equal(dot(a, [1, 0]), 0.707107);
  assert.equal(dot(a, [-1, 0]), -0.707107);
  assert.throws(() => normalize([1, 0, 1], 2, 2), RangeError);
  assert.throws(() => normalize([0, 0], 1, 2), /Invalid/);
  assert.throws(() => normalize([0, NaN], 1, 2), /Invalid/);
  assert.throws(() => dot(a, [1]), RangeError);
  assert.throws(() => dot(a, [0, Infinity]), /Invalid/);
});
test('identical systems preserve known misses; labels never enter the scorer', async () => {
  const seen = [];
  const { summary, rows } = await audit({
    notes,
    fixtures: cases,
    reference,
    score: async (...args) => {
      assert.equal(args.length, 1);
      seen.push(args[0]);
      return { scores: reference.get(args[0]), timeMs: seen.length };
    },
  });
  assert.deepEqual(
    seen,
    cases.map((c) => c.prompt),
  );
  assert.equal(rows.length, 92);
  assert.deepEqual(summary.changed, []);
  assert.deepEqual(summary.deviceMisses, ['T42', 'H28', 'H30', 'H32']);
  assert.deepEqual(summary.cpuMisses, summary.deviceMisses);
  assert.equal(summary.maxDelta, 0);
  assert.equal(summary.p50Ms, 46);
  assert.equal(summary.p95Ms, 88);
  assert.ok(rows.every((r) => !Object.hasOwn(r, 'prompt')));
});
test('a threshold crossing changes the decision without changing the nearest note', () => {
  const fixture = cases.find((c) => c.id === 'T06');
  const old = reference.get(fixture.prompt);
  const row = compareCase(fixture, notes, old, { scores: { ...old, 'T-02': 0.317309 }, timeMs: 4 });
  assert.equal(row.topChanged, false);
  assert.equal(row.agrees, false);
  assert.equal(row.device.action, 'hold');
  assert.equal(row.cpu.action, 'check');
  assert.equal(row.maxDelta, 0.009743);
});
test('a partial, duplicate or invalid comparison is not reported as success', async () => {
  assert.throws(() => summarize([]), /unique/);
  assert.throws(() => summarize([{ id: 'a' }, { id: 'a' }]), /unique/);
  assert.throws(() => summarize([{ id: 'a', timeMs: -1 }]), /time/);
  await assert.rejects(
    audit({ score: () => {}, notes, fixtures: cases, reference: new Map() }),
    /Missing/,
  );
  await assert.rejects(
    audit({
      score: () => {
        throw new Error('offline');
      },
      notes,
      fixtures: cases,
      reference,
    }),
    /offline/,
  );
});

test('published device audit can be rescored from every recorded action and citation', () => {
  const record = JSON.parse(
    readFileSync(new URL('../results/browser.json', import.meta.url), 'utf8'),
  );
  assert.deepEqual(
    record.rows.map((r) => r.id),
    cases.map((c) => c.id),
  );
  for (const [i, row] of record.rows.entries()) {
    const c = cases[i];
    const scores = reference.get(c.prompt);
    const replay = compareCase(c, notes, scores, { scores, timeMs: 0 });
    assert.deepEqual(row.expected, replay.expected);
    assert.deepEqual(row.cpu, replay.cpu);
    assert.equal(row.cpuCorrect, replay.cpuCorrect);
    assert.equal(row.correct, JSON.stringify(row.device) === JSON.stringify(row.expected));
    assert.equal(row.agrees, JSON.stringify(row.device) === JSON.stringify(row.cpu));
    assert.ok(Object.keys(row).every((k) => Object.hasOwn(replay, k)));
  }
  assert.deepEqual(summarize(record.rows), record.summary);
});
