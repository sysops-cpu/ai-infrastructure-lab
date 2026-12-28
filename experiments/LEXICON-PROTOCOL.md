# A narrower decision after the broad screening failed

**Keep the general telecom workflow manual.** On the 576-question evaluation, Qwen2.5 7B with GPU offload produced 406 correct answers by two seconds and 170 wrong first choices. The CPU produced 37 correct answers by two seconds. Over the two orderings the GPU repeated the same wrong answer on 102 questions. The original [experiment rules](TELECOM-PROTOCOL.md) and [calibration decision](TELECOM-CALIBRATION.md) remain in force.

## Why try terminology only?

The 7B GPU first answers were correct on 163/192 terminology questions and 108/192 detailed standards questions. This suggests a narrow training aid might be worth a separate evaluation. Across the original terminology items, requiring agreement and the highest previously considered token score floor (.99) gave 36/43 correct suggestions in calibration and 150/160 in evaluation. These figures are **exploratory**. The difference between the two periods is a warning against promising either result.

## Freeze a single follow-up before measuring it

- Restrict the product to a set of known terminology questions selected by a trainer. Exclude every question in the original study. Do not train an automatic topic detector or claim that the procedure can classify incoming requests.
- Use **all 136 remaining eligible Lexicon items** from the same pinned corpus. Reuse the same filters, global normalized question deduplication and hash ordering. Take the remaining suffix after the first 256 eligible terminology questions. Aggregate digest `057b2915a18d543ce1264d9de1cec4be9c5021777e538b851da5f9be6b148fc4`. This new split is disjoint from the earlier workload. It comes from the same benchmark, with the same possible pretraining overlap.
- One warmed Qwen2.5 7B Q4_K_M server with the same verified 29/29-layer offload and settings. Submit 34 bursts of four, original order then rotate once, using the same [collector](telecom_collect.py). Use both requests for every question, including referrals. Count failures and use elapsed time from the original burst.
- The only candidate requires both answers to match after restoring option identities and both reported scores to be at least .99. Report one-pass and simple agreement as diagnostics only. Keep the prior terms. At least 90% of suggestions must be correct, at least 40% of questions must receive a suggestion, p95 must be no more than 2,000 ms, and all 272 requests must succeed.
- A pass justifies a **reviewer-only pilot** for the screened topic. A miss keeps the workflow manual. Report the descriptive Wilson 95% interval, every wrong suggestion, total referrals and correct answers on time. This small follow-up cannot establish a production accuracy guarantee. Do not relax terms, narrow again or try another cutoff on this set.
