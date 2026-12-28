# Four reviewers, one GPU

[**Replay all 34 groups**](https://sysops-cpu.github.io/ai-infrastructure-lab/service/) · [Run an offline check](#verify-offline) · [Controller](experiments/review_gate.py) · [Original model evaluation](TELECOM.md)

**Keep the general service on hold. Offer one supervised, scheduled session.** Four reviewers submit one question each every two seconds. Using one active worker and at most three waiting cut decision p95 by **37.2%**, including time in line, on one shared workstation. The same model still made 11 wrong suggestions. Keep every answer subject to review.

[![The last decision in each of 34 groups per design. Across all 136 individual decisions the four-worker p95 was 1,687 ms and the one-worker p95 was 1,060 ms.](docs/assets/service.png)](https://sysops-cpu.github.io/ai-infrastructure-lab/service/)

The buyer and commercial terms are fictional. The timings are measurements. Each of the following decisions was committed before the corresponding run. The failed results are part of the release.

## 1. The first service failed after restart

[Fixed plan](https://github.com/sysops-cpu/ai-infrastructure-lab/blob/8e5f223a9215eb93653b088bd73137a91cd92009/experiments/ARRIVAL-PROTOCOL.md) · [Records](docs/benchmarks/arrivals.json) · [Collection](experiments/arrival_collect.py) · [SQL](experiments/arrival_audit.sql)

The [original terminology test](https://sysops-cpu.github.io/ai-infrastructure-lab/telecom/#terminology) waited for a group to finish before submitting the next one. The new client sends questions on a clock. Each worker obtains two answers independently, rotating the order of alternatives for the second. Only matching answers with both token scores at or above .99 reach a reviewer. The model receives neither the reference key nor the first reply in the second prompt.

| Arrivals/s | Correct / shown | Disagree | Low score | Full | Late | All p95 | Shown p95 |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 99 / 110 | 16 | 10 | 0 | 0 | 327 ms | 311 ms |
| 2 | 99 / 110 | 16 | 10 | 0 | 0 | 320 ms | 314 ms |
| 4 | 99 / 110 | 16 | 10 | 0 | 0 | 354 ms | 349 ms |
| 8 | 51 / 55 | 8 | 2 | 70 | 1 | 1,562 ms | 1,605 ms |

**The misleading number is 92.7% correct at eight arrivals per second.** It describes only the 55 shown. Just 51 of 136 arrivals received a correct suggestion, compared with 99 at four per second. Every arrival counts toward coverage and latency. Rejecting a request quickly can improve a percentile while leaving the buyer with more work.

All 948 attempted model calls in the rate blocks completed. Capacity and timing still failed at 8/s. Each rate covered four blocks of 34 questions, with a different ordering of rates in each block. Decisions use nearest-rank p95 from the planned arrival, including scheduling delay. That delay reached 23.5 ms. There were no retries.

**The mandatory drills overruled all four rate results.** A deliberate delay caused four timely referrals and a fifth refusal while the workers remained occupied. Stopping this experiment’s server after sending the second request produced a transport failure. The next question went to manual review without invoking the model. But after restart, all four pairs took longer than the 1,850 ms suggestion cutoff, finishing in 1,927–2,181 ms. They were withheld. The contract requires a clean recovery.

## 2. More warmup did not fix admission

[Comparison fixed before collection](https://github.com/sysops-cpu/ai-infrastructure-lab/blob/0c7693a6c95a72bca40a16d84ce3481bdb0a2458/experiments/READINESS-PROTOCOL.md) · [All 16 starts](docs/benchmarks/readiness.json) · [Implementation](experiments/readiness.py)

Compare the basic short warmup with two additional groups of four representative questions. Require the last probe to pass and the extended startup to take at most 15 seconds. Alternate the launch order in eight pairs. Every start then faces the same four recovery questions and a second group that varies by pair.

| Startup check | Median time to open | Opened | Both groups clean | Opened then missed | Held despite success |
|:--|--:|--:|--:|--:|--:|
| Basic | 4.92 s | 8 | 5 | 3 | 0 |
| Extended | 7.42 s | 8 | 4 | 4 | 0 |

The basic check missed in pairs 1, 4 and 8. Extended missed in 2, 3, 4 and 8. All misses occurred in the first group. The next group always cleared the service checks. The extended procedure cost 2.50 seconds at the median and failed the zero-miss condition. **Reject it.** The original 544-arrival rehearsal was not repeated. These eight comparisons do not establish which component caused the misses.

## 3. Change the scheduling decision

[Separate scheduled test plan](https://github.com/sysops-cpu/ai-infrastructure-lab/blob/4a8a2772f4f2155ae685f36256968e2f17e92d75/experiments/WAVES-PROTOCOL.md) · [All scheduled decisions](docs/benchmarks/waves.json) · [Runner](experiments/waves.py) · [SQL](experiments/waves_audit.sql)

For a narrower training session the buyer can control the cadence. Four questions arrive together every two seconds, whether the previous group finished or not. Both arms use four server slots, the same basic warmup and the same 136 questions in 34 groups. Change only how the client dispatches admitted work. Alternate which design runs first in four blocks of 9, 8, 9 and 8 groups. Each block starts a fresh process per design.

| Per 136 arrivals | Four active workers | One active, up to three waiting |
|:--|--:|--:|
| Correct / shown | 95 / 106 (89.6%) | 99 / 110 (90.0%) |
| Coverage | 77.9% | 80.9% |
| Wrong suggestions | 11 | 11 |
| Disagree / low score | 16 / 10 | 16 / 10 |
| Late / all other service referrals | 4 / 0 | 0 / 0 |
| p95 across all decisions | 1,687 ms | 1,060 ms |
| p95 when shown | 1,562 ms | 1,035 ms |
| Slowest decision | 1,855 ms | 1,193 ms |
| Groups with a service referral | 1 of 34 | 0 of 34 |
| First groups with no service referrals | 4 of 4 | 4 of 4 |
| Median start by position, ms | 11, 11, 11, 11 | 10, 245, 484, 716 |
| p95 per block, ms | 1,563 / 1,530 / 1,855 / 1,687 | 1,136 / 1,112 / 1,060 / 1,035 |

The serial design finished the final decision sooner in 21 groups. The four-worker design won 13. The 37.2% difference compares p95 over all individual decisions, using unrounded times. Question order inside a simultaneous group may vary with the event loop. The chart orders by actual arrival within each design. It compares groups and positions, not individuals.

**[Inspect group 21](https://sysops-cpu.github.io/ai-infrastructure-lab/service/?group=21).** The four-worker pairs finished in 1,875–2,010 ms. The controller had already sent all four to manual review. Three pairs finished before two seconds but after the agreed 1,850 ms cutoff. The 150 ms margin was reserved before the test. With one worker, even the last correct suggestion arrived by 906 ms. These four items were the only differences in route or correctness between the two designs. There is no evidence that queueing made the underlying model smarter.

### What happens during failures?

- **Slow reply.** Delaying the active second response an extra 2.2 seconds led to four referrals within 1,855 ms. At two seconds a fifth item found the controller full. Once the active work finished at about 2,422 ms, all three queued requests had expired. None started a model call. The late reply could not change an issued decision.
- **Lost process.** The runner stopped only its own loopback server immediately after sending the second request. The first response alone did not reach a reviewer. A transport referral arrived in 384 ms. The controller suspended further admissions. The next item needed zero model requests.
- **Explicit restart.** Loading and warming a new server took 4.86 seconds. The four decisions then completed within 946 ms. Manual review is needed during the restart. The drill did not test uninterrupted service.

### What the buyer gets

For the scheduled workload, one active worker cleared the criteria of at least 90% accuracy when shown, 40% coverage, p95 within two seconds, zero service referrals in normal traffic and three successful drills. One additional error in 110 suggestions would have failed. The next decision is whether a reviewer-assisted session reduces work without raising consequential errors. Establish a human baseline, compare on new material, record overrides and time spent correcting answers. Stop on deterioration. Do not remove supervision.

## Verify offline

After cloning, Python 3.12 with SQLite JSON and window functions is sufficient. No package installation, raw questions, server, network access or GPU is needed for this audit.

```sh
python experiments/verify.py
python experiments/verify.py --weekly
python -m unittest discover -s tests -p test_review_gate.py
python -m unittest discover -s tests -p test_arrivals.py
python -m unittest discover -s tests -p test_readiness.py
```

The [validator](experiments/verify.py) checks the recorded decisions, including both SQL calculations and the preserved failure. These records cannot independently verify model outputs or the content of the source labels. The controller receives text and answer options. A separate comparison turns a suggested index into a correctness flag before writing an anonymous record. Scores, prompts, model choices and answer keys are absent from the service files.

## Repeat on hardware

Follow [the model and data setup](TELECOM.md#run-a-fresh-trial). For each named runner, supply the same local paths. Use a new output file per study. This exercise starts and stops its own authenticated loopback-only processes. Keep model weights and source questions outside the checkout.

```sh
python experiments/waves.py --server ../bin/llama-server.exe --small ../models/qwen2.5-0.5b-instruct-q4_k_m.gguf --large ../models/qwen2.5-7b-instruct-q4_k_m-00001-of-00002.gguf --source ../TeleQnA.txt --out ../new-waves.json
python experiments/wave_report.py ../new-waves.json
```

The same flags work with `arrival_collect.py` and `readiness.py` for their respective protocols. Audit fresh files with `python experiments/arrival_report.py ../new-arrivals.json` or `python experiments/readiness.py --verify ../new-readiness.json`. These are separate experiments. The recorded conclusions describe the published data only.

**Limits.** One shared Windows workstation, Ryzen 9 5950X, Radeon RX 6950 XT, llama.cpp b13758 and Qwen2.5 7B Q4_K_M with 29 of 29 layers offloaded. The four application workers are client threads. They do not represent four GPUs. HTTP transit stays on loopback. The questions were reused from a known [TeleQnA](https://github.com/netop-team/TeleQnA) subset. These tests measure scheduling on this host, not new model accuracy, production capacity, availability, operating cost or adoption. The timings exclude time a human spends reviewing.

Haris Papadopoulos · Independent, AI-assisted portfolio work. No employer materials or customer data.
