# Reproducing the lab

[Decision brief](docs/decision/the-sixth-replica.pdf) · [Simulator](https://sysops-cpu.github.io/ai-infrastructure-lab/capacity/) · [Interactive retrieval](https://sysops-cpu.github.io/ai-infrastructure-lab/linkops/)

## Capacity

The browser [worker](docs/capacity/worker.mjs) and [CLI](experiments/capacity.mjs) call the same [queue implementation](docs/engine/capacity.mjs). Each experiment has three candidate designs, one input distribution and a shared set of arrival traces. The simulator generates a distribution of outcomes for assumed inputs. It cannot estimate actual hardware capacity from a model name.

### Workload

1. Generate three piecewise Poisson intervals with an hourly seed. Baseline traffic is 2 requests per second and the reference peak is 3.5. Independent substreams preserve the peak arrivals and lengths when the interval moves.
2. For 78% of arrivals, sample 100–599 prompt tokens and a uniform 32–96 token reply before rounding. The other 22% receive 100–1,899 prompt tokens and a 96–220 token reply. Apply the length multiplier before rounding the output.
3. Measured in seconds, time to first token is `queue wait + 0.09 + prompt tokens / 4200`. A request occupies one lane for `0.09 + prompt tokens / 4200 + (output tokens − 1) / 80` seconds. The service rates are assumptions. See the [metric definitions](https://docs.nvidia.com/nim/benchmarking/llm/metrics) for terminology.
4. Dispatch in arrival order to the earliest available eligible lane. Reject if the resulting wait exceeds two seconds. Accepted requests always finish, even if a permanent lane is still busy at the hour boundary. The next trial starts empty.
5. A scheduled sixth replica can serve only within minutes 20–35. Its five-minute warm-up is paid. The scheduler assumes it can predict service time exactly, so jobs that would overrun the reservation stay on permanent replicas.

### Decision rule

Compute the nearest-rank p95 among admitted peak requests for each hour. An hour with no completions fails. Evaluate completion across **all** peak arrivals to avoid rewarding designs that reject slow requests. At least 90% of simulated hours must pass both conditions, rounding up. Choose the lowest monthly price among qualifiers and use the pass count as a tie-breaker.

For a base price `p`, a timed rate multiplier `r` and five warm-up minutes, the three monthly prices follow these formulas.

- Five permanent replicas cost `720 × p × 5`.
- Six permanent replicas cost `720 × p × 6`.
- A scheduled sixth costs `720 × p × (5 + r × 20 / 60)`.

The fixed slot breaks even at a multiplier of 3. The simulator assumes perfect timed billing and no fixed network, storage, staffing or failover charges.

The table gives the nearest-rank median of the hourly p95 values and pooled peak completion. For an even number of hours the nearest-rank median selects the lower middle value. Minute charts summarize each minute across seeds, so the plotted values need not equal the pooled hourly p95. Busy time counts occupied service seconds in the hour divided by available serving seconds. Paid warm-up is excluded.

### Sensitivity

The [reference run](results/capacity.json) uses seeds 7301–7320. The [second run](results/stress.json) uses 40001–40100. All designs share traces within each run.

| Condition | Scheduled, first run | Scheduled, second run | Six steady, second run |
|---|---:|---:|---:|
| Peak as planned | 20/20 | 100/100 | 100/100 |
| Five minutes early | 2/20 | 36/100 | 100/100 |
| Five minutes late | 7/20 | 36/100 | 100/100 |
| Replies 25% longer | 0/20 | 0/100 | 0/100 |
| Peak of 3.65 requests/s | 17/20 | 93/100 | 94/100 |

Near the cutoff the two samples give different buying decisions. Increasing the trial count probes simulation noise. It cannot resolve a wrong traffic model. Validate the measured request distribution, arrival correlations, batching, cold starts, failure recovery, queue limits and price terms on the intended serving stack.

To replace the result snapshots after changing the model, use `node experiments/capacity.mjs --save` and `node experiments/capacity.mjs --stress --save`. Then rerun the tests and check the buyer brief against the outputs.

## Retrieval

### Query to action

The [corpus](docs/engine/notes.json) contains 12 current notes and one retired draft. Rank only current notes. Neither the query encoder nor the lexical ranker receives the expected decision or expected sources.

- **BM25** tokenizes and normalizes the query and each note’s title and scope. It uses unique query terms, `k1 = 1.2`, `b = 0.75` and `log(1 + (N − df + 0.5) / (df + 0.5))`. Divide the score by itself plus four before applying a threshold.
- **MiniLM** uses a pinned quantized ONNX graph. Encode each text separately to avoid other queries affecting dynamic quantization. Masked mean pooling and L2 normalization yield a cosine similarity via dot product. The [saved scores](docs/engine/scores.json) retain six decimals.
- **Hybrid** ranks by 0.7 times cosine similarity plus 0.3 times the scaled BM25 score.
- **Nearest only** issues the top MiniLM note without applying the decision rules. This baseline is deliberately unable to withhold advice or return multiple sources.

The [decision rules](docs/engine/linkops.mjs) first check for explicit requests for authority or limits. They then require an applicable topic cue among the first four results and a score of at least 0.32 for either single ranker or 0.30 for hybrid. Retain at most two candidates within 0.23 of the best applicable one. Compare *all* active notes with a selected topic for contradictory text, even when the other note ranked below the first four. This is a literal text comparison, so paraphrases can cause false conflicts.

### Evaluation design

The [60 development examples](docs/benchmarks/cases.json) include 44 checks, 4 conflicts and 12 holds. The [32 challenge examples](docs/benchmarks/challenge.json) include 22 checks, 2 conflicts and 8 holds. The same author designed both sets and the corpus. The second set probes edge cases after fixing the policy. No random train/test split or independent annotation is implied.

An exact match requires the expected status and the complete, unordered set of source IDs. The evaluator separately records how often the system suggests a check when it should pause, how often it withholds one when the label calls for a check, and the number of expected IDs found in the first three results. Returning a nearby but extra source fails exact match.

The three false positives for MiniLM plus rules show why the next experiment should test domain recognition and authority requests with independent reviewers. H28 asks what a customer permits without using a listed keyword. H30 and H32 describe unrelated domains that share technical words. Retain all three cases when comparing a revised policy. A future improvement on these known errors would need a new, unseen challenge set.

### What the CPU timings cover

[Raw run](results/cpu.json) · [Timing code](experiments/bench_encoder.py)

One warm CPU run on Windows x86-64 measured 460 sequential queries in five deterministic shuffles of 92 synthetic prompts after one warm-up pass. Batch size was one, with one ONNX Runtime intra-op thread. The median was 2.475 ms and the nearest-rank p95 was 3.400 ms. Measurement starts before tokenization and ends after normalized pooling, comparison with 13 indexed vectors and rounding. The retired vector is discarded during ranking. Loading, pre-indexing, HTTP, policy, rendering and concurrent traffic are excluded. Results describe one local process and may vary substantially by machine.

To check a changed encoder, use `python experiments/embed.py --out candidate.json` and compare scores before updating the fixtures. Recreate evaluation reports with `node experiments/retrieval.mjs --save` and `node experiments/retrieval.mjs --challenge --save` only after reviewing drift.
