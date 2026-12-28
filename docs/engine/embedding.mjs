// Dense pooling for one unpadded report. No other prompts share its quantization range.
export function normalize(tokens, length, width = 384) {
  if (
    !Number.isInteger(length) ||
    length < 1 ||
    length > 256 ||
    !Number.isInteger(width) ||
    width < 1 ||
    tokens.length !== length * width
  )
    throw new RangeError('Unexpected hidden-state shape');
  const vector = new Float32Array(width);
  for (let i = 0; i < tokens.length; i++) vector[i % width] += tokens[i];
  let square = 0;
  for (let i = 0; i < width; i++) {
    vector[i] /= length;
    square += vector[i] ** 2;
  }
  const magnitude = Math.sqrt(square);
  if (!Number.isFinite(magnitude) || magnitude < 1e-9) throw new Error('Invalid embedding');
  for (let i = 0; i < width; i++) vector[i] /= magnitude;
  return vector;
}

export function dot(a, b) {
  if (!a.length || a.length !== b.length) throw new RangeError('Mismatched embeddings');
  let score = 0;
  for (let i = 0; i < a.length; i++) score += a[i] * b[i];
  if (!Number.isFinite(score) || Math.abs(score) > 1.00001) throw new Error('Invalid cosine');
  return Number(score.toFixed(6));
}

export function tokenize(tokenizer, text) {
  if (typeof text !== 'string' || !text.trim() || text.length > 320)
    throw new RangeError('Use 1–320 characters.');
  const { ids } = tokenizer.encode(text.trim());
  if (ids.length < 3 || ids.length > 256 || ids[0] !== 101 || ids.at(-1) !== 102)
    throw new RangeError('Use 1–254 word pieces.');
  return ids;
}
