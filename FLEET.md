# How many of 400 GPU servers would you promise?

[**Revisit the offer**](https://sysops-cpu.github.io/ai-infrastructure-lab/fleet/) · [Decision rules committed before sizing](https://github.com/sysops-cpu/ai-infrastructure-lab/blob/01cb93a322ad92ec086a8895e97309a7c85679e1/experiments/FLEET-PROTOCOL.md) · [Reproduce the arithmetic](#reproduce)

**Decline 396. Pilot 367 if the buyer measures each period as a whole.** If the buyer measures every week separately, reopen the discussion. All three proposed commitments miss at least one week.

The buyer and the deal are fictional. The fault and repair events are from an independent, public record of 400 GPU servers used for large-model training. This exercise asks how much of such a fleet could be available at once. It makes the deliberately generous assumption that any healthy server can replace another immediately.

## The offer changes when the clock changes

The buyer wants the promised server count available at least 99.9% of the time. The first 28 weeks determine the reserve. The next 21 weeks test it unchanged. A shortage counts from the moment the **number of distinct unavailable servers** exceeds that reserve.

| Rule | Promise | Held back | First 28 weeks short | Last 21 weeks short | Weeks outside weekly budget |
|:--|--:|--:|--:|--:|--:|
| Buyer request | 396 | 4 | 3,158.72 h | 2,578.14 h | 45 / 49 |
| Independent model | 378 | 22 | 790.93 h | 9.39 h | 9 / 49 |
| Observed overlap | 367 | 33 | 2.83 h | 0 h | 1 / 49 |
| **Time allowed** | | | **4.704 h** | **3.528 h** | **10.08 min per week** |

- **Why 22?** During sizing, an average of 11.0104 servers were unavailable. Set each server’s unavailability to 11.0104 / 400 using full precision. Assuming equal, independent states, the smallest [binomial](https://www.itl.nist.gov/div898/handbook/eda/section3/eda366i.htm) reserve with at most 0.1% probability of a shortfall is 22. The model fails even in its sizing period. Differences in rates, changes over time or shared incidents could explain the mismatch. The count alone cannot identify the cause.
- **Why 33?** Weight the actual concurrent outage count by the duration of each interval. A reserve of 33 covers 99.9399% of sizing time. One early week accounts for all 2.8272 hours short. [Switch to weekly accounting](https://sysops-cpu.github.io/ai-infrastructure-lab/fleet/?offer=367&target=9990&period=weekly) to see why the same promise then fails.
- **How robust is the later result?** At 378, a single incident window in evaluation week 8 left 377 servers available for 9.3888 hours. Remove that week and 378 clears the remaining evaluation time. Keep it in the decision. A reserve of 23 would cover the final period in hindsight. It was not the reserve selected by either method.
- **Whose cost matters?** Moving from 378 to 367 gives up 11 potential commitments within the existing pool. Ask the supplier for the marginal value of those commitments and the buyer for the cost of a lost training window. Time short counts a deficient hour once. Server-hours short count how many servers were missing throughout it. In sizing, 367 missed for 2.8272 hours with 5.508 server-hours of shortage. Neither metric prices a stopped job.

## Would a cable replacement fix the deal?

After scoring, I replayed the 378-server offer 21 times, once without each recorded fault class. Removing every “Parameter Plane Cable” event while preserving all others erases the later shortfall. It still leaves **474.1464 hours** short in sizing. Removing network-interface-card faults leaves **all 9.3888 hours** of the later shortfall. Neither observation establishes the root cause of a service interruption.

This is a best-case screen for removing recorded intervals under fixed conditions. It is not a causal estimate. The cable category gives no assurance that a particular optical component is responsible. Several categories can affect the same incident. Never add those effects together. [Change the class](https://sysops-cpu.github.io/ai-infrastructure-lab/fleet/#objection) or inspect all results in the [aggregate record](docs/benchmarks/fleet.json).

## What I would ask the buyer to approve

[Download the offline workshop](https://sysops-cpu.github.io/ai-infrastructure-lab/fleet/#workshop) · [Run the session](WORKSHOP.md)

1. **Confirm the contract clock.** Agree on pooled versus weekly measurement, the demand boundary, maintenance exclusions and the precise definition of a usable server.
2. **Authorize an isolated placement pilot.** Replay representative job sizes and concurrent reservations. Check whether the replacement servers have compatible topology, local memory, storage and working network paths. Measure restart and checkpoint recovery, including their effect on training progress.
3. **Hold the release decision.** Keep current reservations in place until fresh evidence clears both availability and recovery. If either fails, restore the prior placement policy, narrow the commitment and retest. Changing the reporting window requires the buyer’s agreement.

## Reproduce

The source is Chenchen Shou and colleagues’ [InfiniteHBD, SIGCOMM 2025](https://arxiv.org/abs/2502.03885). [StepFun trace at the pinned revision](https://github.com/stepfun-ai/InfiniteHBD-Trace/tree/7aacdc8c3d2352c5b784bc0ea31756e1620daed1) · [Apache 2.0 terms](https://github.com/stepfun-ai/InfiniteHBD-Trace/blob/7aacdc8c3d2352c5b784bc0ea31756e1620daed1/LICENSE). The public output is a new aggregate analysis. Keep the original [fault_trace.json](https://raw.githubusercontent.com/stepfun-ai/InfiniteHBD-Trace/7aacdc8c3d2352c5b784bc0ea31756e1620daed1/fault_trace.json) outside this repository.

Run with Python 3.12, SQLite with JSON and window functions, and Node 20 or newer.

```sh
python experiments/fleet.py ../fault_trace.json --check docs/benchmarks/fleet.json
python experiments/audit_fleet.py ../fault_trace.json docs/benchmarks/fleet.json
python -m unittest discover -s tests -p test_fleet.py
node --test tests/fleet.test.mjs
```

- [Python](experiments/fleet.py) checks the pinned SHA-256, then pairs all 584 starts with repairs by node and fault signature. It merges overlapping faults, applies simultaneous transitions together and carries open faults through day 200. Time uses units of 0.0001 day, or 8.64 seconds. The first 28 weeks run from day 4 inclusive to day 200 exclusive. The next 21 end at day 347 exclusive.
- [Separate SQL reconstruction](experiments/fleet_audit.sql) sums signed transitions for each node and counts unavailable nodes at each boundary. A [second implementation](experiments/audit_fleet.py) compares every one of 3,430,000 time units, both reserves, all six exposures, the weekly sensitivity and the pilot choice. The units measure elapsed time. Adjacent observations are dependent.
- [Browser code](docs/engine/fleet.mjs) recomputes decisions from the saved anonymous intervals. Reporting intervals and custom offers outside the frozen test are exploratory. The charts can hide subpixel events, so use the weekly export for exact counts.

The real trace describes a sample, without an enforceable customer commitment, topology, workload wait time or future guarantee. This is independent portfolio work with AI assistance.
