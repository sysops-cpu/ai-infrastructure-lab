# Should both retrieval methods have to agree?

**Decision. Keep the single-query MiniLM method under human review.** Requiring agreement with the keyword method lost a valid check and prevented none of the observed false suggestions. The candidate stays out of the demo.

[Protocol recorded before scoring](https://github.com/sysops-cpu/ai-infrastructure-lab/commit/09d83452060aa51ca85cbd15a67d32fda17577d1) · [Full counts and exception IDs](results/scope.json) · [Policy code](docs/engine/scope.mjs)

## What changed

The candidate runs MiniLM and BM25 separately. If the action or the set of evidence IDs differs, the result is a hold. Otherwise it keeps their shared decision. I tested it against the existing methods without adjusting their thresholds.

The external screen uses all 5,500 test utterances in the [CLINC150 full dataset](https://github.com/clinc/oos-eval/tree/828f8093932c8fe6ca7936c3d2e52903b1c523de). These are public dialogue prompts collected for a different task. In this experiment, none comes with a confirmed 800G lab context. The expected action for each is to withhold advice. That assumption is mine. CLINC does not label optical troubleshooting decisions.

## Why an aggregate rate is misleading

| Method with rules | Checks on 4,500 routine prompts | Checks on 1,000 other prompts | Required challenge checks correct | Unwarranted challenge checks |
|:--|--:|--:|--:|--:|
| BM25 | 30 | 9 | 21 / 22 | 4 |
| MiniLM | 1 | 0 | 22 / 22 | 3 |
| Hybrid | 2 | 0 | 21 / 22 | 3 |
| Require agreement | 1 | 0 | 21 / 22 | 3 |

No external case triggered a conflict. MiniLM and agreement both suggested the same measurement on external row `test[4042]`. On the much closer synthetic challenge, all three unwarranted suggestions survived the extra rule. The challenge has just ten reports for which a check should be withheld or a conflict flagged. Mixing them into the 5,500 unrelated prompts would obscure this weakness.

[Replay H14](https://sysops-cpu.github.io/ai-infrastructure-lab/linkops/?report=H14&method=neural#replay). An ASIC pinout and a carrier drawing disagree about lane order. MiniLM retrieved the correct lane-mapping note. The [keyword result](https://sysops-cpu.github.io/ai-infrastructure-lab/linkops/?report=H14&method=lexical#replay) did not supply the same evidence. An engineer would lose a useful check if agreement were mandatory.

## Before a customer pilot

Keep the scores for unrelated questions and plausible engineering mistakes separate. Ask an independent engineer to label new permission requests, near-domain terms, conflicting revisions and ordinary supported faults. Freeze the boundary between advice and approval before reviewing the answers. A model that refuses every input would excel on the external screen and fail the operational task.

## Reproduction

Use the [Python and Node setup](README.md#run-a-fresh-neural-query). Differences between CPU kernels can affect threshold decisions. The recorded run uses the same single-query implementation as the CPU reference.

```sh
python experiments/scope.py --verify
node --test tests/scope.test.mjs
```

The Python command downloads the original JSON once, checks its digest, verifies class counts and runs one report at a time. It passes prompt text and scores to Node through a local pipe. Published results contain counts and zero-based exception indices. No external text enters the public demo or the results.

The source is Larson et al., [An Evaluation Dataset for Intent Classification and Out-of-Scope Prediction](https://aclanthology.org/D19-1131/), EMNLP-IJCNLP 2019. [CLINC150, CC BY 3.0](https://github.com/clinc/oos-eval/blob/828f8093932c8fe6ca7936c3d2e52903b1c523de/LICENSE). This study reinterprets both test splits for an unrelated-domain stress test. No affiliation or endorsement is implied.
