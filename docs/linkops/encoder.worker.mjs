import * as ort from '../vendor/ort.wasm.bundle.min.mjs';
import { Tokenizer } from '../vendor/tokenizers.min.mjs';
import { checked } from '../engine/vendor.mjs';
import { normalize, dot, tokenize } from '../engine/embedding.mjs';

// Only fixed relative resource names go on the network. Never put input in a URL.
async function file(name) {
  const url = new URL('../vendor/' + name, import.meta.url);
  const response = await fetch(url, {
    mode: 'same-origin',
    credentials: 'omit',
    redirect: 'error',
  });
  if (!response.ok) throw new Error('Model resource unavailable');
  return checked(name, await response.arrayBuffer());
}
const json = async (name) => JSON.parse(new TextDecoder().decode(await file(name)));

async function initialize(notes) {
  const [graph, vocab, config, wasm] = await Promise.all([
    file('model_quint8_avx2.onnx'),
    json('tokenizer.json'),
    json('tokenizer_config.json'),
    file('ort-wasm-simd-threaded.wasm'),
  ]);
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.wasm.wasmBinary = new Uint8Array(wasm);
  const tokenizer = new Tokenizer(vocab, config);
  const session = await ort.InferenceSession.create(new Uint8Array(graph), {
    executionProviders: ['wasm'],
  });
  async function encode(text) {
    const ids = tokenize(tokenizer, text);
    const tensor = (values) =>
      new ort.Tensor('int64', BigInt64Array.from(values, BigInt), [1, ids.length]);
    const { last_hidden_state: states } = await session.run({
      input_ids: tensor(ids),
      attention_mask: tensor(ids.map(() => 1)),
      token_type_ids: tensor(ids.map(() => 0)),
    });
    try {
      return normalize(states.data, ids.length);
    } finally {
      states.dispose();
    }
  }
  const bank = [];
  for (const note of notes) {
    if (note.status === 'active')
      bank.push([note.id, await encode(note.title + '. ' + note.scope)]);
  }
  if (!bank.length) throw new Error('No active notes');
  return async (prompt) => {
    const start = performance.now();
    const query = await encode(prompt);
    const scores = Object.fromEntries(bank.map(([id, vector]) => [id, dot(query, vector)]));
    return { scores, timeMs: performance.now() - start };
  };
}

let score;
let tail = Promise.resolve();
self.onmessage = ({ data }) => {
  tail = tail.then(async () => {
    const { id, prompt, notes } = data;
    try {
      if (!score) {
        score = await initialize(notes);
        self.postMessage({ id, ready: true });
      }
      self.postMessage({ id, ...(await score(prompt)) });
    } catch (e) {
      self.postMessage({ id, error: score && e instanceof RangeError ? 'length' : 'encoder' });
    }
  });
};
