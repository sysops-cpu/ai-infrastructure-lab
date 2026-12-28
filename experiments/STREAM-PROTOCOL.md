# Local streaming experiment

**Decision.** A fictional engineering team needs a small local inference endpoint for four reviewers. Choose the fewest server slots that can serve four simultaneous requests on the same CPU within an illustrative responsiveness target. A slot is a concurrent sequence in one model server. It is different from a replica in the capacity simulator.

## Fixed acceptance rule

For each slot setting, require 72 of 72 completed burst requests, a pooled p95 of at most 500 ms to the first nonempty output and at most 3,000 ms to the final event. Apply the same limits to the 72 single-request controls. Prefer the smallest passing slot count. With no qualifier, reject all tested settings. Show the per-block results alongside the pooled decision. These are engineering assumptions for a lab exercise.

## Design

- Use the official Qwen2.5-0.5B-Instruct Q4_K_M graph on llama.cpp b13758, CPU only. Use four generation threads, four prompt-processing threads and a 4,096-token total context. Enable continuous batching. Disable prompt caching. Each request stays well below the smallest per-slot context.
- Vary server slots between one, two and four. Run all six permutations of slot order in six blocks. Restart and warm each server before collecting measurements. Alternate whether the burst or single-request condition goes first. Keep the twelve active synthetic note prompts identical across settings, rotating order by block.
- Each condition visits the 12 prompts exactly once per block. Start four clients at a barrier for each burst, then wait until every stream finishes before starting another. Serial clients make a single request at a time. Account for local connection, queue and decoding time from the client's request start. Record launch skew. This tests synchronized bursts, not sustained open-loop traffic.
- Request exactly 32 generated tokens with greedy sampling and end-of-sequence stopping disabled. Exclude startup and warm-up. Leave all measured requests in the record, including errors. Hash the returned text only to compare outputs. Forced-length generation is a timing workload. Neither a matching hash nor a fast response measures answer quality.
- Record nearest-rank p95 and p50 values. Report throughput as completed generated tokens divided by the sum of group wall times, with overlapping requests counted once. No user traffic, production workloads or customer latency measurements are involved.

## Follow-up after the original rejection

The [first protocol](https://github.com/sysops-cpu/ai-infrastructure-lab/commit/60900c68b23ccb7f9426153118183a43cd5afd00) produced no qualifier. At four slots the first output p95 under a burst was 860.620 ms. All three slot counts met the other two conditions.

For a separate run keep four slots, keep the same inputs and limits, and vary only `--threads-batch` across 4, 8 and 16. Repeat all six orders. Retain the four-thread configuration as a new paired control. The setting affects both batch and prompt processing, so the experiment cannot attribute any change solely to prompt prefill. Keep `--threads` at four. Compare exact response digests to the single-client four-batch-thread configuration within the same block.

The smallest batch-thread budget that passes both sets of pooled tests is the candidate for a further pilot. A bigger setting consumes a larger CPU budget. Report any per-block failures even if the pooled target passes. Leave all latency limits and prior results unchanged.
