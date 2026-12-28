# When is a faster answer worth showing?

A fictional telecom training team can reuse an existing workstation. Four trainees submit a multiple-choice question each. Should the trainer prefill a suggested choice, ask a reviewer to decide or leave the exercise entirely manual? Every suggestion needs human review. This is a screening exercise for a supervised pilot.

## Decision before measurement

Test a small and a larger model on both CPU and GPU. Each device and size combination gets two alternatives.

1. **One pass.** Show every valid first answer.
2. **Check twice.** Repeat the question with the first choice moved to the end. Restore the original choice identities. Show an answer only if both calls choose the same underlying option and the lower of their two scores clears a fixed threshold. Refer everything else to a human.

Use only the first 192 questions for calibration. For each configuration take the lowest threshold among 0, .50, .60, .70, .80, .85, .90, .925, .95, .975 and .99 that retains at least 32 questions and scores at least 90% correct among those retained. If none qualifies, the second policy is unavailable. The score is exp of the server's selected-token log probability rounded to six decimals. It is a ranking signal, without a probability-of-correctness interpretation. Show the unfiltered agreement result separately for diagnosis.

Unlock the remaining 576 questions once. For the exercise a candidate must meet **all four** conditions on this split.

- At least 90% of suggestions match the reference key.
- At least 40% of questions receive a suggestion. Referring almost everything cannot earn a pass.
- The 95th percentile decision time across all questions, including referrals, is at most 2,000 ms.
- Every required request succeeds. For one pass this covers the first calls only. For the checked policy both calls are required.

Among qualifying options prefer the most correct suggestions returned within two seconds. Break ties by fewer errors, then fewer calls, then the smaller model, then CPU. If none qualifies, keep the manual workflow. Report raw counts, each category, uncertainty and timing by block. Treat these limits as a fictional buyer's terms. A point estimate alone cannot authorize deployment.

## Locked comparison

- Use the original [TeleQnA archive](https://github.com/netop-team/TeleQnA/tree/d7ee5e3a705240075ecbc87cce01f1f85db5d947) by Maatouk and colleagues. [Study](https://arxiv.org/abs/2310.15051) · [Why vary option order?](https://aclanthology.org/2024.findings-naacl.130/). Keep the source and keys local. Publish anonymous timing, score, agreement and correctness records only.
- The [selector](telecom_sample.py) fixes the prompt, filters, order, rotation and keys. Exclude obvious position-dependent choices, ambiguous key mappings, duplicates, long items and out-of-scope topics. Heuristics can miss dependencies or exclude valid examples. Use equal numbers of lexicon, standards overview and standards specification questions. This is a deliberately balanced subset. It cannot represent the full benchmark, field accuracy or open-ended assistance. Pretraining overlap is unknown.
- Eight blocks of 96 distinct questions, 32 per category. Blocks 1–2 calibrate. Blocks 3–8 evaluate. Aggregate digest of ordered categories, keys and both request bodies is `374ee92c4fbc6e68b4b8e5392cc66afc98f2dc3ffb40a5f55fc2def01a148cf6`. The experimental unit is a question. Each is seen by all four configurations.
- Use Qwen2.5 Instruct Q4_K_M [0.5B](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/tree/9217f5db79a29953eb74d5343926648285ec7e67) and [7B](https://huggingface.co/Qwen/Qwen2.5-7B-Instruct-GGUF/tree/bb5d59e06d9551d752d08b292a50eb208b07ab1f). Use the same [llama.cpp b13758](https://github.com/ggml-org/llama.cpp/releases/tag/b13758) Vulkan build for both CPU and full GPU layer offload. Verify loaded layers. Four generation threads, 16 batch threads, 8,192 total context, four slots, continuous batching, flash attention off, no prompt cache. Force one valid answer letter with a grammar. No explanations, tools or retrieval. Greedy decoding with seed 17.
- A / B are the small model on CPU / GPU. C / D are the larger model on CPU / GPU. Run ABDC, BCAD, CDBA and DACB twice, restarting and warming each configuration on unrelated prompts. Hide calibration and evaluation scores during collection. Retain failed requests without retrying them. A setup failure stops collection before the affected configuration. Resume only unstarted configurations or bursts from the saved boundary and record any interruption.
- Each burst starts four clients at a barrier. After all four responses, dispatch their rotated forms together. Measure wall time on the local client from the first barrier through each parsed reply. The second decision includes waiting for the other first responses. No overlap between bursts. Use nearest-rank p95. Startup, prompt construction, scoring after receipt and human review are outside the timer. Single-pass timing uses the first half of the paired test.
- Separately compare correctness and changed choices across devices at a fixed size. Interpret paired differences cautiously. Order is always original then rotated, so any change could also reflect execution variation. Review paired results and worst blocks before interpreting pooled figures. Any threshold or deadline changed after this protocol is an exploratory scenario.
