import { writeFileSync } from 'node:fs';
import { compare, SEEDS } from '../docs/engine/capacity.mjs';
import { plans } from '../docs/engine/scenarios.mjs';
const extended = process.argv.includes('--stress');
const seeds = extended ? Array.from({ length: 100 }, (_, i) => 40001 + i) : SEEDS;
const summary = { seeds, experiments: {} };
for (const [name, config] of Object.entries(plans)) {
  const { decision, options, required } = compare(config, seeds);
  console.log(
    name,
    decision ?? 'hold',
    options
      .map((d) =>
        [d.id, d.passes, Math.round(d.p95), d.completion.toFixed(2) + '%', d.cost.toFixed(0)].join(
          ' ',
        ),
      )
      .join(' | '),
  );
  summary.experiments[name] = {
    config,
    decision,
    required,
    options: options.map(({ minuteP95, runs, ...x }) => x),
  };
}
if (process.argv.includes('--save')) {
  const name = extended ? 'stress' : 'capacity';
  writeFileSync(
    new URL('../results/' + name + '.json', import.meta.url),
    JSON.stringify(summary, (_, v) => (typeof v === 'number' ? Number(v.toFixed(6)) : v), 2) + '\n',
  );
}
