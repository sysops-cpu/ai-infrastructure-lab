// Unmodified distributions. Origins, versions and license terms are in CREDITS.md.
export const hashes = Object.freeze({
  'ort.wasm.bundle.min.mjs': '51bd7168175767324ab0acfcfc4ca94a096a3826e3ebac9ccc4f195eb865f8dd',
  'ort-wasm-simd-threaded.wasm': '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d',
  'tokenizers.min.mjs': '4878884d45fb48400e0cdb3c9ba1af906ea737260c7beda874aaae3b3490edd6',
  'Apache-2.0.txt': 'c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4',
  'ONNX-Runtime-MIT.txt': '2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c',
  'ONNX-Runtime-ThirdPartyNotices.txt':
    '143764b952fdb1a7c69ce653bfba74a7744d6a8a573bfb73e235fba356c83de3',
  'tokenizer.json': 'be50c3628f2bf5bb5e3a7f17b1f74611b2561a3a27eeab05e5aa30f411572037',
  'tokenizer_config.json': 'acb92769e8195aabd29b7b2137a9e6d6e25c476a4f15aa4355c233426c61576b',
  'model_quint8_avx2.onnx': 'b941bf19f1f1283680f449fa6a7336bb5600bdcd5f84d10ddc5cd72218a0fd21',
});
export async function checked(name, bytes) {
  if (!Object.hasOwn(hashes, name)) throw new Error('Unknown asset');
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hex = Array.from(digest, (n) => n.toString(16).padStart(2, '0')).join('');
  if (hex !== hashes[name]) throw new Error('Asset integrity check failed');
  return bytes;
}
