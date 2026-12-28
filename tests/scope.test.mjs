import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { agreement, evaluate, measurePolicy, policies } from '../docs/engine/scope.mjs';

const read = (file) =>
  readFileSync(new URL('../' + file, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const json = (file) => JSON.parse(read(file));
const saved = json('results/scope.json');
const check = (...ids) => ({ status: 'check', sources: ids.map((id) => ({ id })) });
const hold = { status: 'hold', sources: [] };

test('agreement preserves citation sets regardless of order and refuses a partial match', () => {
  assert.deepEqual(agreement(check('a', 'b'), check('b', 'a')), check('a', 'b'));
  assert.deepEqual(agreement(check('a', 'b'), check('a')), hold);
  assert.deepEqual(agreement(check('a'), hold), hold);
  assert.deepEqual(agreement(check('a'), { status: 'conflict', sources: [{ id: 'a' }] }), hold);
});
test('an always-hold method cannot hide its missed checks behind an abstention rate', () => {
  const result = measurePolicy(
    [hold, hold],
    [
      { id: '1', want: 'check', sources: ['a'] },
      { id: '2', want: 'hold', sources: [] },
    ],
  );
  assert.equal(result.exactChecks, 0);
  assert.equal(result.expectedChecks, 1);
  assert.equal(result.holds, 2);
  assert.equal(result.exact, 1);
  assert.throws(() => measurePolicy([], []));
  assert.throws(() => measurePolicy([hold], []));
});
test('the saved policy and notes are unchanged and both in-domain splits reproduce', () => {
  for (const [field, file] of [
    ['engine', 'linkops.mjs'],
    ['notes', 'notes.json'],
  ])
    assert.equal(
      createHash('sha256')
        .update(read('docs/engine/' + file))
        .digest('hex'),
      saved[field],
    );
  const notes = json('docs/engine/notes.json');
  const scores = new Map(json('docs/engine/scores.json').samples.map((s) => [s.prompt, s.cosines]));
  for (const split of ['cases', 'challenge']) {
    const labels = json('docs/benchmarks/' + split + '.json');
    const predictions = labels.map((c) => ({ prompt: c.prompt, scores: scores.get(c.prompt) }));
    assert.deepEqual(evaluate(predictions, labels, notes), saved.splits[split]);
  }
});
test('every external outcome is accounted for with row IDs, never external text', () => {
  for (const policy of policies) {
    let checks = 0,
      conflicts = 0;
    for (const [name, size] of [
      ['test', 4500],
      ['oos_test', 1000],
    ]) {
      const group = saved.splits[name][policy];
      assert.equal(group.total, size);
      assert.equal(group.holds + group.conflicts + group.checks, size);
      assert.equal(group.errors.length, group.conflicts + group.checks);
      assert.equal(group.holds, group.exact);
      assert.equal(new Set(group.errors.map((e) => e.id)).size, group.errors.length);
      for (const row of group.errors) {
        assert.deepEqual(Object.keys(row).sort(), ['action', 'id', 'notes']);
        const position = Number(row.id.slice(name.length + 1, -1));
        assert.equal(row.id, name + '[' + position + ']');
        assert.ok(Number.isInteger(position) && position >= 0 && position < size);
      }
      checks += group.checks;
      conflicts += group.conflicts;
    }
    assert.equal(checks, saved.totals[policy].externalChecks);
    assert.equal(conflicts, saved.totals[policy].externalConflicts);
  }
});
test('agreement fails the pilot rule on both external checks and required citations', () => {
  const { neural, agreement } = saved.totals;
  assert.equal(neural.externalChecks, 1);
  assert.equal(agreement.externalChecks, neural.externalChecks);
  assert.equal(agreement.challengeChecksCorrect, neural.challengeChecksCorrect - 1);
  assert.deepEqual(
    saved.splits.challenge.agreement.errors.map((e) => e.id),
    ['H14', 'H28', 'H30', 'H32'],
  );
});
