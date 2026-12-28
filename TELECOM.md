# Would a faster answer help a telecom trainee?

[**Inspect 576 held-out decisions per configuration**](https://sysops-cpu.github.io/ai-infrastructure-lab/telecom/) · [Frozen design](https://github.com/sysops-cpu/ai-infrastructure-lab/blob/adcd2303baa74854e5b4bdf60e0d56788a0f8dad/experiments/TELECOM-PROTOCOL.md) · [Calibration before evaluation](https://github.com/sysops-cpu/ai-infrastructure-lab/blob/b8fe9bda86bc1de04b576188bfca01460cc8cc70/experiments/TELECOM-CALIBRATION.md) · [Anonymous observations](docs/benchmarks/telecom.json)

**Keep the broad training workflow manual.** On this workstation the 7B GPU configuration returned 406 correct answers within two seconds, compared with 37 on CPU. Only two more answers were correct in total. That is a strong timing result for the larger model and a poor case for trusting all its suggestions. It still gave 170 wrong answers out of 576.

[![Correct by two seconds. Of 576 questions, 253 qualified with 0.5B CPU, 255 with 0.5B GPU, 37 with 7B CPU and 406 with 7B GPU.](docs/assets/telecom.png)](https://sysops-cpu.github.io/ai-infrastructure-lab/telecom/)

## Decide before checking the answer key

Four trainees submit different multiple-choice questions simultaneously. To justify a supervised pilot, at least 90% of suggestions must be correct and at least 40% of questions must get one. Decision time p95 must stay within 2,000 ms, including referrals. Every required request must succeed. These are fictional buyer terms. The questions and model responses are real benchmark observations.

| One pass | Correct | Correct in 2 s | Wrong | Accuracy | Decision p95 |
|:--|--:|--:|--:|--:|--:|
| 0.5B CPU | 253 | 253 | 323 | 43.9% | 777 ms |
| 0.5B GPU | 255 | 255 | 321 | 44.3% | 611 ms |
| 7B CPU | 404 | 37 | 172 | 70.1% | 4,778 ms |
| 7B GPU | 406 | 406 | 170 | 70.5% | 1,134 ms |

All 6,144 calls succeeded, including the second answer orders and the calibration split. The 7B GPU first-pass p95 stayed below two seconds in all six evaluation blocks, from 1,077 to 1,583 ms. The 7B CPU missed in every block. On nine questions those devices selected different first answers. Four changed from wrong to right on the GPU, two from right to wrong, and three between incorrect choices. Do not treat a two-answer net difference as a model quality advantage.

## What if we ask twice?

Move the first option to the end and withhold an answer on disagreement. A suggested check based on answer agreement alone looks attractive. It also hides the cost of discarding correct responses.

| 7B GPU policy | Shown | Right | Wrong | Referred | Correct in 2 s | Decision p95 |
|:--|--:|--:|--:|--:|--:|--:|
| One pass | 576 | 406 | 170 | 0 | 406 | 1,134 ms |
| Same answer twice | 459 | 357 | 102 | 117 | 350 | 1,647 ms |
| Same answer and both scores ≥ .99 | 392 | 330 | 62 | 184 | 324 | 1,647 ms |

The two-pass rows are **diagnostic only**. On the first 192 calibration questions no configured threshold showed at least 32 suggestions with 90% correct. On evaluation the GPU changed its answer to 117 of the 576 questions. Of the changed answers, 49 moved from right to wrong, 39 from wrong to right and 29 between wrong choices. A score floor of .99 still left 62 errors among 392 suggestions. A per-token score cannot stand in for a validated accuracy estimate.

The clock changes the result too. The two-pass GPU p95 missed the target in one of six blocks (2,029 ms), despite the passing pooled latency. [Change the floor](https://sysops-cpu.github.io/ai-infrastructure-lab/telecom/?device=D&policy=score&threshold=0.99) to see which questions remain. Exploring the test set does not qualify a new rule.

## A different product decision on new questions

**Terminology qualified for a reviewer-supervised evaluation.** The 7B GPU got 163 of 192 terminology questions right on the first pass, versus 108 of 192 detailed standards questions. This distinction emerged during analysis. Testing a narrower use on those same questions would reward hindsight.

After the broad rejection I [locked a separate follow-up](https://github.com/sysops-cpu/ai-infrastructure-lab/blob/3c31894bc7e5bd09ae40b567551582000d1a76ec/experiments/LEXICON-PROTOCOL.md) and ran all 136 eligible terminology items left after deduplication and the original split. That added 272 calls. In this proposal a trainer supplies questions already classified as terminology. The study does not evaluate automatic topic selection.

| Follow-up, 136 new questions | Shown | Right | Wrong | Referred | Accuracy when shown | p95 |
|:--|--:|--:|--:|--:|--:|--:|
| One pass, diagnostic | 136 | 111 | 25 | 0 | 81.6% | 1,085 ms |
| Agreement, diagnostic | 120 | 104 | 16 | 16 | 86.7% | 1,501 ms |
| **Fixed rule, both agree and both scores ≥ .99** | **110** | **99** | **11** | **26** | **90.0%** | **1,501 ms** |

The fixed rule met the same terms. Coverage was 80.9%. All 272 calls succeeded, and all 99 correct suggestions reached the client within two seconds. Compared with one pass, the filter removed 14 wrong answers at the cost of withholding 12 correct ones. The original broad workflow still fails.

**One more wrong suggestion would drop accuracy to 89.1%.** The descriptive 95% Wilson interval is 83.0–94.3%. The 11 wrong suggestions occur at positions 12, 54, 62, 66, 69, 87, 98, 101, 102, 107 and 135 in the anonymous follow-up order. [Inspect the one-answer sensitivity](https://sysops-cpu.github.io/ai-infrastructure-lab/telecom/#terminology) · [All follow-up records](docs/benchmarks/lexicon.json)

For a real pilot, use trainer-approved reference passages and a new question set. Compare review time and consequential errors against unassisted review. Require human approval for every suggestion. Keep the manual process if speed or quality worsens. Expansion to standards questions requires a separate decision.

### Would the service be ready?

The [initial service rehearsal](SERVICE.md) subsequently failed after a process restart. Two additional warmup groups did not fix it. Only a different, scheduled proposal for four reviewers cleared its service criteria. It kept all 11 wrong suggestions. [Compare the two schedules](https://sysops-cpu.github.io/ai-infrastructure-lab/service/).

## Experiment design

**Question, scoring and population.** The [TeleQnA study by Maatouk et al.](https://arxiv.org/abs/2310.15051) supplies questions and reference keys. The [selector](experiments/telecom_sample.py) balances terminology, standards overviews and standards specifications. Each of eight blocks contains 32 items per category. Blocks 1–2 calibrate and 3–8 evaluate. Each of the 768 distinct questions appears in two answer orders on four configurations. That is 6,144 requests, with **576 evaluation questions** as the denominator per configuration. The same items recur across devices. The requests are not 6,144 independent questions.

**What a score means.** The server must choose one permitted letter. The second request moves the first option to the end, then maps the output back to the original option. A changed letter can mean the same answer. The selected-token score is the exponential of the reported log probability rounded to six decimals. It is a model signal. The exercise does not calibrate it as a probability of correctness. [Pezeshkpour and Hruschka](https://aclanthology.org/2024.findings-naacl.130/) examine how option order affects models. Our fixed order cannot isolate the impact of rotation from numerical and timing variation.

**What the clock includes.** Four local clients submit different questions at a barrier. The first wall time starts when the barrier opens and ends after parsing that response. Rotated requests start together after all four first calls finish. They keep the original time origin. A fast client can therefore wait for its slowest peer. The p95 includes all questions, including referrals, and uses nearest rank. The one-pass comparison uses first calls within this paired workload. Model loading, warm-up, text construction, downstream review and external network transport are excluded.

**Platform.** Windows x64, AMD Ryzen 9 5950X and Radeon RX 6950 XT. The same llama.cpp Windows Vulkan build ran both configurations at each size. Startup logs verified 0/25 and 25/25 offloaded layers at 0.5B, then 0/29 and 29/29 at 7B. The GPU configurations also use host resources. Four generation threads, 16 batch threads, four slots, 8,192 context tokens in total. Flash attention and prompt caching were off. The balanced order rotates which configuration runs first. The workstation was shared with other work. These are observations on this host. They do not isolate processor speed, electricity, memory, total cost or behavior under sustained traffic.

**Where the evidence stops.** These are single-letter choices in English. Questions can be related and pretraining overlap is unknown. Reference keys can be imperfect. We excluded obvious position-dependent answers with a heuristic, which can miss some. The [Wilson intervals](https://www.itl.nist.gov/div898/handbook/prc/section2/prc241.htm) in the replay are descriptive. They treat answered questions as independent and do not account for shared topics, bursts or threshold search. No outcome measures the quality of natural-language explanations, customer adoption or a real training workflow.

## Audit without a GPU

Every saved request has anonymous timing, score and correctness fields. The paired rows also record whether the two answers matched after rotation. The two GPU records include the first-answer agreement with the corresponding CPU control. No source text, answer key, letter choices, server logs, model weights or customer data are in the release.

```sh
python experiments/telecom_report.py --verify docs/benchmarks/telecom.json
python experiments/audit_telecom.py docs/benchmarks/telecom.json
python -m unittest discover -s tests -p test_telecom.py
python experiments/lexicon.py --verify docs/benchmarks/lexicon.json
node --test tests/telecom.test.mjs
```

The [Python validator](experiments/telecom_report.py), [SQLite query](experiments/telecom_audit.sql) and [browser replay](docs/engine/telecom.mjs) independently recompute the thresholds and policies. This cross-check validates the arithmetic. Independently checking the source labels or remeasuring the hardware requires a new run.

## Run a fresh trial

1. Follow the [original TeleQnA repository instructions](https://github.com/netop-team/TeleQnA/tree/d7ee5e3a705240075ecbc87cce01f1f85db5d947) to obtain the archived `TeleQnA.txt`. Keep the source and private checkpoint outside this repository. Do not redistribute the dataset. Use the linked commit for matching input and order.
2. Obtain the [llama.cpp b13758 Windows Vulkan build](https://github.com/ggml-org/llama.cpp/releases/tag/b13758), official Q4_K_M [0.5B](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/tree/9217f5db79a29953eb74d5343926648285ec7e67) and [7B](https://huggingface.co/Qwen/Qwen2.5-7B-Instruct-GGUF/tree/bb5d59e06d9551d752d08b292a50eb208b07ab1f) files. Keep both official 7B shards together. Check that Vulkan0 is the intended GPU and has sufficient available memory. The collector verifies the build identifier, all three weight digests and the aggregate workload digest.
3. With Python 3.12 or later, adjust the local paths. Each configuration starts an authenticated, loopback-only server and stops it before the next. A complete run takes time. Using the same checkpoint resumes at the first unsaved burst. For a fresh measurement use a new path.

```sh
python experiments/telecom_sample.py ../TeleQnA.txt
python experiments/telecom_collect.py --server ../bin/llama-server.exe --small ../models/qwen2.5-0.5b-instruct-q4_k_m.gguf --large ../models/qwen2.5-7b-instruct-q4_k_m-00001-of-00002.gguf --source ../TeleQnA.txt --out ../local-telecom.jsonl
python experiments/telecom_report.py --private ../local-telecom.jsonl --out ../anonymous-telecom.json
python experiments/audit_telecom.py ../anonymous-telecom.json
```

For the 136-question follow-up, use the same server, model and dataset arguments with [lexicon.py](experiments/lexicon.py) and a new `--out ../lexicon.json` path. The script rejects overlap with the original workload, checks the remaining digest and saves only anonymous rows. The [independent SQL query](experiments/lexicon_audit.sql) is exercised by the Python test suite.

The collector keeps a local choice index to compare devices. Only the redacted aggregate should leave the test machine. The included run was completed without replaying failed requests or changing the acceptance criteria. For the separate fixed-length generation study see [Streaming](STREAMING.md).

Haris Papadopoulos · Independent, AI-assisted portfolio project. The customer, acceptance terms and procurement question are fictional.
