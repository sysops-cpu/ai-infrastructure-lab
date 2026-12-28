// Recompute from request rows rather than relying on the recorded selection.
function p95(rows, key) {
  if (!rows.length) return null;
  const sorted = rows.map((r) => r[key]).sort((a, b) => a - b);
  return sorted[Math.ceil(0.95 * sorted.length) - 1];
}

function group(rows) {
  const ok = rows.filter((row) => row.ok);
  return {
    total: rows.length,
    completed: ok.length,
    first: p95(ok, 'firstMs'),
    end: p95(ok, 'endMs'),
  };
}

export function readStream(data) {
  const axis = data.variable ?? 'slots';
  if (!['slots', 'batchThreads'].includes(axis) || data.rows.length !== 432)
    throw new Error('Missing observations');
  const settings = axis === 'slots' ? [1, 2, 4] : [4, 8, 16];
  const seen = new Set();
  for (const r of data.rows) {
    const key = [r.block, r[axis], r.condition, r.note].join('/');
    if (seen.has(key) || !Number.isInteger(r.block) || r.block < 0 || r.block >= 6)
      throw new Error('Invalid trial');
    seen.add(key);
    if (axis === 'batchThreads' && r.slots !== 4) throw new Error('Expected four slots');
    if (
      r.ok &&
      (!Number.isFinite(r.firstMs) ||
        !Number.isFinite(r.endMs) ||
        r.firstMs <= 0 ||
        r.endMs < r.firstMs ||
        r.cached !== 0 ||
        r.generated !== 32)
    )
      throw new Error('Invalid response');
  }
  const trials = settings.map((setting) => {
    const filter = (condition) =>
      data.rows.filter((r) => r[axis] === setting && r.condition === condition);
    const serial = filter('solo'),
      concurrent = filter('burst');
    const solo = group(serial),
      burst = group(concurrent);
    if (solo.total !== 72 || burst.total !== 72) throw new Error('Unbalanced trial');
    const blocks = Array.from({ length: 6 }, (_, i) => ({
      solo: group(serial.filter((r) => r.block === i)),
      burst: group(concurrent.filter((r) => r.block === i)),
    }));
    if (blocks.some((b) => b.solo.total !== 12 || b.burst.total !== 12))
      throw new Error('Unbalanced block');
    return { setting, solo, burst, blocks };
  });
  return { axis, trials };
}

export function decide(stream, budget = 500) {
  if (!Number.isFinite(budget) || budget < 100 || budget > 2200)
    throw new RangeError('Invalid first-output budget');
  function passes({ solo, burst }) {
    return [solo, burst].every(
      (r) => r.total === r.completed && r.completed > 0 && r.first <= budget && r.end <= 3000,
    );
  }
  const trials = stream.trials.map((t) => ({
    ...t,
    qualifies: passes(t),
    blocksPassed: t.blocks.filter(passes).length,
  }));
  return { trials, selected: trials.find((t) => t.qualifies)?.setting ?? null };
}
