# Is a successful warmup enough to admit work?

[Fixed arrival protocol](https://github.com/sysops-cpu/ai-infrastructure-lab/blob/8e5f223a9215eb93653b088bd73137a91cd92009/experiments/ARRIVAL-PROTOCOL.md) · [First run](../docs/benchmarks/arrivals.json)

**Hold the service.** In the first trial, 1, 2 and 4 scheduled arrivals per second met the rate criteria. At 8/s, 70 of 136 arrived to a full controller and one exceeded its cutoff. The delayed replies and terminated process were handled safely. The first four questions after restart all missed the 1,850 ms suggestion cutoff. They finished after 1,927–2,181 ms. The manual route protected the reviewer, but failing a mandatory drill blocks every rate. Keep this run as observed.

## Decision and comparison fixed before collecting new measurements

A short warmup proves that the process can answer a simple request. Does it predict the first four simultaneous two-pass decisions? Test a second readiness policy under exactly the same controller deadline, with the same model, score threshold, answer orders and four workers. This is a new system test on previously used content, not a new accuracy estimate.

- Run eight paired comparisons on one shared workstation. Use fresh processes in each arm. Alternate basic first and extended first across successive pairs. Use 29/29 layers on the GPU and the original small warmup on every start. Preserve startup, warmup, wall time until the admission decision, and **every** trial.
- **Basic.** After the original warmup, admit work.
- **Extended.** Before admitting work, send two more groups of four. Use the first eight terminology items in block 1 of the earlier calibration set, in their original block order. These differ from all evaluation bursts. Record the first group as warmup even if it is slow. Require the second to deliver four complete pairs without service referrals within two seconds each. Require total elapsed startup including these two groups to be at most 15 seconds. Otherwise stay manual. No extra attempts.
- On **both** arms run the original four-question recovery burst, then a different four-question burst at positions 5–8 in pair one, 9–12 in pair two, continuing through 33–36. Run both even when admission was denied, using shadow traffic only. A safe start requires every item across both groups to receive two valid responses and a normal model decision by two seconds. A score or disagreement referral is normal. A timeout, overload or fault is not.
- Show ready, safe, ready-but-unsafe and withheld-but-safe starts separately, plus median readiness time and every cost of waiting. Never drop a slow pair. The sample is too small to infer a production reliability rate or the cause of the original miss.

## When to authorize a new end-to-end rehearsal

Only if the extended policy admits at least seven of eight starts with **zero ready-but-unsafe starts**, repeat the original full 544-arrival trial and three drills exactly once, changing only readiness at initial start and recovery. If either readiness check refuses traffic, hold the service. If any drill fails, hold it. Keep all original load gates and the requirement that every lower tested rate also pass. A rate that passed before cannot rescue a later failure.

A pass would permit a further supervised trial on a new workload, with a manual route during startup. It cannot establish continuous capacity, automatic failover, live adoption or safe unsupervised answers. If the policy fails, retain the manual process and use the evidence to identify the next engineering decision.
