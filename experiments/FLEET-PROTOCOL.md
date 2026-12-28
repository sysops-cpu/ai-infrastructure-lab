# How many servers would you put in the contract?

A hypothetical infrastructure provider has a pool of 400 GPU servers. A buyer requests 396 available for at least **99.9% of elapsed time**. Is four servers of headroom enough? If a different reserve looks justified during sizing, test it on a second period before quoting. The reserve is a limit on sales within the same fleet. It buys no extra hardware.

## Evidence and boundaries

Use the [StepFun InfiniteHBD trace](https://github.com/stepfun-ai/InfiniteHBD-Trace/tree/7aacdc8c3d2352c5b784bc0ea31756e1620daed1) from Shou et al., [InfiniteHBD](https://arxiv.org/abs/2502.03885). The source describes a 400-server sample used for large-model pretraining. The study treats this sample as a hypothetical interchangeable fleet. No observation here is a customer's service-level agreement, a sales forecast or a provider's reported uptime.

Before this plan I checked the schema, sample size, event ordering, boundary timestamps and fault pairing. **Freeze the following rules before measuring any capacity, availability, reserve or holdout results.** Use the upstream file with SHA-256 `5871b881b341c9526223c025eda3a9bd2f0f875cf8d53441688ccd953e11b80d`. Publish only aggregates, code and source attribution. Do not publish node identifiers.

- Measure complete weeks inside the observed event range. Start on relative day 4. Use [4, 200) for sizing (28 weeks) and [200, 347) for evaluation (21 weeks). Replay earlier events to initialize the first window. Carry open faults through the split. No assumption about unobserved days beyond the last repair.
- A server is unavailable from a recorded fault start up to its matching repair. Match by node and recorded fault description, including class and level. Union overlapping intervals on one server. Handle simultaneous events as a group. Use integer units of 0.0001 day. Keep every recorded class, even when the cause is unknown.
- All 400 servers are otherwise available. Assume immediate, costless replacement by any healthy server in the pool. This optimistic capacity test ignores connectivity between healthy servers, placement, other tenants, restart time and workload performance. Passing it only justifies investigating feasibility. Failing it blocks a promise based on this evidence.

## Compare proposals

1. **Buyer request.** Hold four servers back, offer 396.
2. **Independent model.** Estimate one unavailable probability by dividing the sizing period's unavailable server-time by all 400 servers' elapsed time. For an independent, identical binomial model at one instant, choose the smallest reserve with at most 0.1% probability of exceeding it. This is a baseline. It assumes neither a repair-time law nor temporal independence.
3. **Observed concurrency.** Choose the smallest reserve that covers at least 99.9% of elapsed sizing time. Preserve simultaneous outages and their durations. An instant with exactly that many servers unavailable is covered.

Apply each reserve unchanged to evaluation. Use integer comparisons. Report elapsed time below the promised count, server-hours short, longest continuous breach, weekly variation and weeks above their own proportional budget. The primary test is pooled elapsed time. Show the smallest sufficient evaluation reserve only as hindsight. Flag the effect of omitting the worst week as sensitivity. Never use it to change a decision.

If the buyer's request misses in either period, decline the requested term. Offer a smaller pilot only if a preselected reserve passes both periods. Among preselected reserves that pass both, prefer the largest commitment. If none qualifies, reopen scope and measure a fresh period. Show commercial impact as committed server count and service exposure. Actual incident cost, reserved capacity value and penalty terms require buyer inputs.
