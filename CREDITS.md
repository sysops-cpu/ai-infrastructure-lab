# Sources and scope

Haris Papadopoulos · Independent portfolio project with AI assistance for code, test design, writing and visual production. All illustrated purchasing scenarios, incident reports, note IDs, procedure revisions, timings specified by fictional procedures, and prices are invented for evaluation. The encoder outputs and measured CPU timings were computed locally.

- [all-MiniLM-L6-v2](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/tree/1110a243fdf4706b3f48f1d95db1a4f5529b4d41) from Sentence Transformers, distributed by its authors under Apache 2.0. The browser uses the unmodified quantized graph `onnx/model_quint8_avx2.onnx`, tokenizer and tokenizer configuration from that revision. The Python runner fetches the same graph and tokenizer separately. [Apache 2.0 license](docs/vendor/Apache-2.0.txt).
- [ONNX Runtime](https://onnxruntime.ai/) provides the CPU execution backend for the optional Python experiment. The browser includes the WebAssembly bundle and SIMD binary from [onnxruntime-web 1.31.1](https://www.npmjs.com/package/onnxruntime-web/v/1.31.1) by Microsoft. [MIT license](docs/vendor/ONNX-Runtime-MIT.txt) · [Third-party notices](docs/vendor/ONNX-Runtime-ThirdPartyNotices.txt).
- [Hugging Face Tokenizers.js 0.3.0](https://www.npmjs.com/package/@huggingface/tokenizers/v/0.3.0) provides the browser tokenizer implementation. [Apache 2.0 license](docs/vendor/Apache-2.0.txt). All bundled third-party files are unchanged. [SHA-256 digests](docs/engine/vendor.mjs).
- [Space Grotesk](docs/assets/grotesk-OFL.txt), [Manrope](docs/assets/manrope-OFL.txt) and [IBM Plex Mono](docs/assets/mono-OFL.txt) are included with their respective SIL Open Font Licenses.
- The server, optical link and queue concept illustrations were generated with OpenAI ImageGen for this portfolio. The optical fiber header comes from the profile’s approved media pack. Illustrations do not depict a specific vendor's hardware.
- The LinkOps video uses the actual synthetic inputs and scored outputs, with editorial captions and a summary of all challenge errors. The [interactive version](https://sysops-cpu.github.io/ai-infrastructure-lab/linkops/) exposes the full ranked lists and alternate methods.

No customer files, employer documents or proprietary test procedures are necessary to reproduce the examples.
