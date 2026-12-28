import { audit } from '../engine/compare.mjs';

const $ = (id) => document.getElementById(id);
const text = (id, value) => {
  $(id).textContent = value;
};

export function installDeviceTest({ encoder, notes, samples, weights, busy, model }) {
  let run = 0,
    report;
  const manual = (disabled) => {
    $('run-free').disabled = disabled;
    $('run-live').disabled = disabled;
    $('audit-start').disabled = disabled;
    $('audit-stop').hidden = !disabled;
  };
  const show = (data) => {
    const { cases, changed, deviceMisses, cpuMisses, topChanged, maxDelta, p50Ms, p95Ms } = data;
    text('audit-heading', 'Decision + cited notes');
    const fields = document.createElement('dl');
    for (const [label, quantity] of [
      ['Agreed with CPU', cases - changed.length],
      ['Matched labels', cases - deviceMisses.length],
    ]) {
      const item = document.createElement('div');
      const key = document.createElement('dt');
      key.textContent = label;
      const value = document.createElement('dd');
      value.textContent = quantity + ' / ' + cases;
      item.append(key, value);
      fields.append(item);
    }
    const details = [];
    const line = (message, cls = '') => {
      const p = document.createElement('p');
      p.textContent = message;
      p.className = cls;
      details.push(p);
    };
    const list = (ids) => ids.join(', ') || 'none';
    if (changed.length) line('Different decisions or citations · ' + list(changed));
    line('Browser misses · ' + list(deviceMisses));
    line('CPU misses · ' + list(cpuMisses));
    line(
      'Different top note · ' +
        topChanged.length +
        '. Largest cosine change · ' +
        maxDelta.toFixed(6) +
        '.',
    );
    line('p50 ' + p50Ms.toFixed(1) + ' ms   /   p95 ' + p95Ms.toFixed(1) + ' ms', 'mono');
    $('audit-copy').replaceChildren(fields, ...details);
    $('audit-save').hidden = false;
  };
  $('audit-save').onclick = () => {
    if (!report) return;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(report, null, 2) + '\n'], { type: 'application/json' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = 'linkops-device-check.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };
  $('audit-stop').onclick = () => {
    run++;
    encoder.stop();
    busy(false);
    manual(false);
    text('audit-status', 'Stopped. No partial result was counted.');
    text('live-status', '');
    text('audit-heading', 'Test stopped');
    text('audit-copy', 'Start a new run to compare all 92 reports.');
  };
  $('audit-start').onclick = async () => {
    const key = ++run;
    manual(true);
    busy(true);
    report = null;
    $('audit-save').hidden = true;
    text(
      'audit-status',
      encoder.ready ? 'Running on your device…' : 'Loading and checking the local model…',
    );
    text('audit-heading', 'Comparing with the CPU');
    text(
      'audit-copy',
      'The model receives one report at a time. The comparison uses the labels only after scoring.',
    );
    try {
      const result = await audit({
        score: encoder.score,
        notes,
        fixtures: [...samples.values()],
        reference: weights,
        onProgress: (n) => {
          if (key === run && (n === 1 || n % 20 === 0))
            text('audit-status', n + ' of ' + samples.size + ' reports scored.');
        },
      });
      if (key !== run) return;
      report = {
        model: model.model,
        revision: model.revision,
        graph: model.graph,
        runtime: 'onnxruntime-web 1.31.1 / WASM / 1 thread',
        method: 'neural',
        timing: 'Worker query, tokenization through cosine scores. Nearest rank. Milliseconds.',
        ...result,
      };
      show(result.summary);
      text('audit-status', 'Complete. Timings reflect this run on your device.');
      text('audit-start', 'Run again →');
    } catch {
      if (key === run) {
        text(
          'audit-status',
          'The test could not finish. Check your connection and WebAssembly support.',
        );
        text('audit-heading', 'No comparison available');
        text(
          'audit-copy',
          'The recorded scores and keyword search still work. No partial results were counted.',
        );
      }
    } finally {
      if (key === run) {
        busy(false);
        manual(false);
      }
    }
  };
}
