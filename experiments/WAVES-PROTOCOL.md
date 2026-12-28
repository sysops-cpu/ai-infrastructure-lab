# Can four reviewers submit at once?

**The original service remains on hold.** The [readiness comparison](READINESS-PROTOCOL.md) failed its acceptance condition. No repeat of the original 544-arrival test is authorized under that plan. The new question concerns an alternative design for a much narrower, scheduled review session. It cannot qualify continuous traffic or rehabilitate the earlier service.

## Why change scheduling?

In the first [rate trial](../docs/benchmarks/arrivals.json), spacing work at 250 ms gave 354 ms p95 with no service referrals. The median time between admission and the end of a worker’s pair was about 229 ms. At 125 ms spacing it rose to 858 ms among the 66 admitted questions. Concurrent work might slow all four. The timing alone cannot tell us why. Would a single active pair and a small, bounded wait be better than four active pairs on this host?

## Freeze one comparison

- **Immediate** is the four-worker controller from the first run. **Serial** allows one active question with up to three waiting. No fifth admission. Every decision clock begins at the original scheduled instant, including all queueing time. Never send a queued item if its deadline has passed or the process has been lost. Give the original and rotated options to the same pinned GPU server. Preserve its four slots, the small warmup, the 1,850 ms suggestion cutoff, the .99 floor on both matching choices, and the two-second buyer limit.
- **34 waves per arm.** Reuse the same 136 terminology questions in the same order. Four arrive together every two seconds, regardless of prior completion. This is a scheduled workload averaging two questions per second inside a block. Split the waves into four blocks of 9, 8, 9 and 8. Start a new process for each arm in each block. Alternate immediate first and serial first. Include the first wave after every start. All decisions, including waiting, rejected, expired and referred cases, count. Record the latest time work finished separately from the time the reviewer got a decision.
- Report the number of questions in each category, p95 among all arrivals and when shown, the slowest decision, number of waves with any service referral, time to begin service by queue position and all four first waves per arm. Keep the original reviewer-only quality, coverage and latency gates. Require **zero** capacity, time, process or malformed-response referrals. No exclusions for outliers. Four starts and one workstation do not measure long-term reliability.
- After the final serial block, run the following safety checks on that design only. These are separate from the 136 questions. No extra attempts.

## What would justify trying the serial design?

1. Delay the active second reply by 2.2 additional seconds. Four simultaneous callers must all be referred by two seconds. A fifth at two seconds must find the controller full while the first is still blocked. Only the active pair may reach the model. The three expired requests must never be sent. The delayed answer must never change a decision.
2. With the queue drained, terminate the experiment’s own server just after sending the second request for one question. Require a transport or incomplete-response fault after one valid response. Require a subsequent item to be referred without another model call. Both decisions must arrive by two seconds.
3. Explicitly start a new server with the basic warmup. Require the original four recovery questions to complete normally within their original deadlines. Record process startup separately. This exercise does not keep the service available during restart.

Only recommend a further supervised session on fresh material if the serial design meets every workload criterion and all three checks. Otherwise keep manual review. The question set has already been used. The outcome is a system test, not new evidence of model accuracy. Even a positive result would say nothing about continuous capacity, training effectiveness, cross-machine replication, production use or customer acceptance.
