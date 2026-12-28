# Can I batch retrieval queries without changing a lab decision?

**On this CPU and this workload, keep requests separate.** Mixed batches lowered throughput and occasionally withheld a supported check. In a separate test, two workers making single-query calls preserved every reference decision and ran at 1.987× the throughput of one worker. This uses additional CPU capacity.

[Replay a real score change](https://sysops-cpu.github.io/ai-infrastructure-lab/linkops/#batching) · [Policy code](docs/engine/linkops.mjs) · [All 84 changes](results/drift.json) · [Paired timings](results/isolated.json)

## A report changes action

The first observed drift in a batch of four occurred on T06. The input is synthetic.

> The first run is clean and we see faults after warm-up.

The measured system ranks note T-02 first in every arrangement. A temperature check is allowed only if its score clears the 0.32 cutoff and the topic cue matches. Below that score the policy asks for more evidence. The reference label calls for a check.

| Query group | Shape, rows × tokens | Cosine with T-02 | Action |
|:--|--:|--:|:--|
| T06 alone | 1 × 16 | 0.327052 | Check |
| T06 alone, padded | 1 × 22 | 0.327528 | Check |
| Four copies of T06 | 4 × 22 | 0.327528 | Check |
| H12, T06, H21, H31 | 4 × 22 | 0.317309 | Hold |
| Same group in reverse | 4 × 22 | 0.317309 | Hold |

The third and fourth rows have the same tensor shape. Swapping the neighbors changed the action. Reversing the mixed group reproduced the lower score. These controls narrow down the behavior in this quantized graph. They cannot establish which internal operator caused it. A floating-point reference and operator-level inspection would be useful next controls.

[Five complete score vectors](docs/engine/neighbors.json) · [Inputs](docs/benchmarks/cases.json) · [Additional inputs](docs/benchmarks/challenge.json)

## Test 1 · Fixed batches

Before the timing run, the acceptance rule required a median paired throughput increase **and zero changes to the action or set of citations**. A faster run can fail even when aggregate accuracy looks similar.

| Batch | Median queries/s | Paired speed ratio | Batch p95, ms | Top note changed | Action or citations changed |
|---:|---:|---:|---:|---:|---:|
| 1 | 387.68 | 1.000 | 3.433 | 0 | 0 |
| 4 | 362.24 | 0.942 | 13.183 | 41 | 26 |
| 8 | 350.13 | 0.899 | 25.811 | 39 | 33 |
| 16 | 334.67 | 0.866 | 52.357 | 52 | 25 |

Each row covers 4,416 timed inputs. All 84 differences across the three batched configurations were changes from a supported check to a hold. T06 accounted for 80, H11 for three and H15 for one. The distinct test population is still only **92 synthetic reports**.

The speed measure covers tokenization, padding, the CPU encoder, masked pooling, comparison with the fixed note vectors and score rounding. Batch p95 is a service duration for a full group. It excludes waiting for a batch to fill, HTTP transport and the subsequent rules. Prompt lengths vary, so some compute goes to padding. The experiment does not estimate GPU throughput or end-to-end latency.

[Benchmark code](experiments/batching.py) · [Every batch in CSV](results/batches.csv) · [Full measurements](results/batching.json)

## Test 2 · Parallel, isolated calls

After the mixed-batch result, I tested parallel calls that keep each query in its own model input. One shared CPU session serves a fixed backlog. Each model call has one intra-op thread. Two workers can execute on more cores. The measured interval includes thread scheduling and collecting the results. Compare the two rows here with each other, since the benchmark boundary differs from Test 1.

| Concurrent workers | Median queries/s | Queries | Action or citations changed | Largest cosine shift at six decimals |
|---:|---:|---:|---:|---:|
| 1 | 385.62 | 4,416 | 0 | 0 |
| 2 | 766.06 | 4,416 | 0 | 0 |

The median of the 12 paired speed ratios was 1.987×, ranging from 1.917× to 2.039×. The result describes a warm, backlogged CPU process on one Windows x86-64 machine with spare capacity. It says nothing about equal-cost performance, a service-level commitment or a concurrent production workload. The local demo continues to serialize individual queries. Only the benchmark uses parallel workers.

Preserving a decision also preserves the reference system's errors. The original three challenge misses remain. A pilot still needs independent labels, a bounded queue, cancellation, concurrent arrival traces and rejection metrics.

[Isolated worker experiment](experiments/isolated.py) · [All 24 worker timings](results/isolated.json)

## Reproduction and checks

Use the [environment setup](README.md#run-a-fresh-neural-query). Python must be able to find Node.js on PATH. No external inference service is used. Expected file sizes and timings will vary.

```sh
python experiments/batching.py --out .cache/checks
python experiments/isolated.py --out .cache/checks
python -m unittest discover -s tests
node --test
```

Both runs use the same [pinned encoder](experiments/embed.py), a fixed note index, 12 timed blocks and four copies of each report per block. The first run rotates the execution order of the four batch sizes. The second alternates the order of the two worker counts. Both shuffle reports deterministically and feed the same sequence to every configuration within a block. Warm-up runs are excluded. No hardware identifiers, raw customer reports or secrets are collected.

The saved raw traces support offline checks. [Python tests](tests/test_batch.py) reconstruct the paired workloads, recalculate throughput from nanosecond durations and verify report positions for the changed outcomes. [JavaScript tests](tests/batch.test.mjs) rerun all saved changes through the public retrieval policy. The controls in the web demo use the published copy of `neighbors.json` under [docs/engine](docs/engine/neighbors.json). To validate a different machine, compare its fresh results in `.cache/checks` with the recorded files separately from these regression tests.

The shorter [single-query timing study](results/cpu.json) uses a different loop. The synthetic [replica simulator](https://sysops-cpu.github.io/ai-infrastructure-lab/capacity/) has independent service-time assumptions. No encoder timing here is a measured generative-model token rate.
