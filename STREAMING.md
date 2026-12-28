# A server can finish every request and still miss the target

[Change the first-output budget](https://sysops-cpu.github.io/ai-infrastructure-lab/#stream) · [Frozen slot protocol](https://github.com/sysops-cpu/ai-infrastructure-lab/blob/60900c68b23ccb7f9426153118183a43cd5afd00/experiments/STREAM-PROTOCOL.md) · [Follow-up protocol](https://github.com/sysops-cpu/ai-infrastructure-lab/blob/6e8ee8c3c8b1856017266766374fbddf3be260e4/experiments/STREAM-PROTOCOL.md)

**Decision. Pilot four slots with 16 batch threads on a dedicated CPU.** The fastest burst p95 in the first test missed by 361 ms. A second test kept the same model, input, service limits and four slots. Increasing the batch-processing budget from four to sixteen threads brought p95 from 869 to 470 ms. The extra CPU demand and response differences both need review.

## The buyer’s question

A fictional engineering group wants four reviewers to share one local model server. A single user gets a quick first response. Is that enough evidence to promise the same experience when everyone asks at once?

For each setting, all 72 single requests and all 72 requests in bursts of four must finish. Both groups must meet a p95 of **500 ms to the first nonempty output** and **3,000 ms to finish**. Select the smallest setting that passes. These are exercise assumptions. The response times below were measured.

### Test 1 · More concurrent slots

| Slots | Single first p95 | Burst first p95 | Burst end p95 | Burst tokens/s | Blocks passed |
|--:|--:|--:|--:|--:|--:|
| 1 | 226 ms | 1,926 ms | 2,276 ms | 57.77 | 0 / 6 |
| 2 | 230 ms | 1,452 ms | 2,028 ms | 66.87 | 0 / 6 |
| 4 | 228 ms | 861 ms | 1,666 ms | 81.92 | 0 / 6 |

All three designs would have qualified in a single-user demo. All three failed the burst first-output target, despite completing every request. A slot is a sequence the server can handle concurrently. It shares one model and CPU with other slots.

### Test 2 · More CPU threads for prompt and batch processing

| Batch threads | Single first p95 | Burst first p95 | Burst end p95 | Burst tokens/s | Blocks passed |
|--:|--:|--:|--:|--:|--:|
| 4 | 234 ms | 869 ms | 1,657 ms | 82.28 | 0 / 6 |
| 8 | 146 ms | 531 ms | 1,120 ms | 126.38 | 2 / 6 |
| **16** | **127 ms** | **470 ms** | **988 ms** | **136.55** | **6 / 6** |

The second study repeats the four-slot control. Its 869 ms result and the first study’s 861 ms are separate observations. In the second study, **11 of 72** burst requests took over 500 ms to start at eight threads. At sixteen, none did. The [batch-thread setting](https://github.com/ggml-org/llama.cpp/blob/b13758/tools/server/README.md) affects prompt and batch processing. This comparison does not isolate time spent on prefill.

### What could still block a pilot?

- **Output consistency.** At the passing setting, 27 of 72 burst texts differed from the corresponding single-request four-batch-thread control in the same block. A changed character is enough to change the digest. This test measures exact equality. It does not tell us whether the answers improved, deteriorated or retained the same meaning.
- **Shared capacity.** Test on a host running representative competing workloads before budgeting CPU for other services. The benchmark changes the configured thread count. It does not measure CPU cost, utilization or power.
- **Quality and length.** The timing workload forces 32 tokens. Before live use, restore normal stopping, vary the input and output lengths, label responses independently and check unsupported assertions. Use real traffic only with the data owner’s approval.
- **Operational fit.** Repeated synchronized bursts are a narrow test. Measure cold starts, sustained arrivals, cancellations and tail behavior under a longer soak. Keep the existing workflow available if either quality or latency regresses.

## Reproduce and audit

The recorded experiment used a Ryzen 9 5950X, Windows x64, Python 3.12, [llama.cpp b13758](https://github.com/ggml-org/llama.cpp/releases/tag/b13758) CPU build and the official [Qwen2.5-0.5B-Instruct Q4_K_M](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/tree/9217f5db79a29953eb74d5343926648285ec7e67) model. There are no GPU measurements. No model server or Qwen weights are committed. The separate MiniLM demo has its own browser assets.

**Audit the published data** with the Python standard library and SQLite with JSON and window functions. The Python check validates trial balance, workload identity, cache state, token counts and every summary. A separate SQL query recomputes the six pooled rows for each experiment from the request records.

```sh
python experiments/stream_serving.py --verify docs/benchmarks/stream-slots.json
python experiments/stream_serving.py --verify docs/benchmarks/stream-threads.json
python experiments/audit_stream.py docs/benchmarks/stream-slots.json
python experiments/audit_stream.py docs/benchmarks/stream-threads.json
node --test tests/stream.test.mjs
```

**Run a new experiment** with a matching local server executable and model file. Replace the two example paths. Use separate output files. The script starts a local server per condition group, binds only to loopback and stops it after measurement. No hosted service is required.

```sh
python experiments/stream_serving.py --server /path/to/llama-server --model /path/to/qwen2.5-0.5b-instruct-q4_k_m.gguf --variable slots --out trial-a.json
python experiments/stream_serving.py --server /path/to/llama-server --model /path/to/qwen2.5-0.5b-instruct-q4_k_m.gguf --variable batchThreads --out trial-b.json
```

| Input | SHA-256 |
|:--|:--|
| Windows CPU x64 release archive | `4786cb93b648a4dc6ddd83803a8e0f4aacd174ccbb7ecdd4e6ffd759001d9163` |
| Official Q4_K_M GGUF | `74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db` |

### Measurement boundaries

- Each study comprises six blocks, three settings, two request patterns and twelve synthetic prompts per pattern. The 864 observations reuse twelve distinct prompts of 55–81 input tokens. The server order covers all six permutations. The single and burst conditions alternate order between blocks.
- Server startup and four warm-up prompts per server are excluded. Prompt caching is disabled. The total configured context is 4,096 tokens. The ordinary thread setting is four. The second experiment varies only batch threads within its own comparison.
- The client starts the clock just before issuing each HTTP request. It records first nonempty content and the terminal streaming event. Maximum client launch skew was under 0.23 ms. Completion requires the full token count. New connections and server queuing contribute to client latency.
- Throughput counts completed output tokens per active group second. Concurrent streams share a wall-clock interval. Idle time between groups is excluded. Nearest-rank percentiles use unrounded samples, then the tables round milliseconds for readability. A block has only 12 observations per condition, so its p95 is its maximum. Block counts expose variation and do not change the pooled acceptance rule.
- For metric definitions, see [NVIDIA’s inference benchmarking guide](https://docs.nvidia.com/nim/benchmarking/llm/metrics.html). This study uses a custom client. The [queue simulator](https://sysops-cpu.github.io/ai-infrastructure-lab/capacity/) has separate assumptions. These timings do not establish its modeled savings.

[Slot records](docs/benchmarks/stream-slots.json) · [Thread records](docs/benchmarks/stream-threads.json) · [Python client](experiments/stream_serving.py) · [Independent SQL](experiments/stream_audit.sql) · [Browser calculation](docs/engine/stream.mjs)
