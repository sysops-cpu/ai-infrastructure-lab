# Calibration log · 192 questions

These are the first two blocks of the [frozen design](https://github.com/sysops-cpu/ai-infrastructure-lab/blob/adcd2303baa74854e5b4bdf60e0d56788a0f8dad/experiments/TELECOM-PROTOCOL.md). No later outcomes were inspected for this analysis. The collector writes anonymous metrics, plus a local-only option index for paired comparison. The calibration command reads exactly 192 four-client pairs of bursts across the four settings.

| Model and device | First answer correct | Both orders agree | Correct among agreements | Min score ≥ .99 | Correct at .99 | Qualifying cutoff |
|:--|--:|--:|--:|--:|--:|:--|
| 0.5B CPU | 82 | 78 | 52 | 2 | 2 | None |
| 0.5B GPU | 81 | 80 | 53 | 2 | 2 | None |
| 7B CPU | 129 | 155 | 119 | 126 | 102 | None |
| 7B GPU | 130 | 155 | 119 | 124 | 102 | None |

The 7B GPU result at .99 illustrates why a selected token score cannot be sold as the probability of a correct answer. Of 124 suggestions still shown, 22 are wrong against the key. Very selective cutoffs on the smaller model fall below the 32-question minimum.

**Lock the outcome.** No threshold qualifies for the checked policy. Only one-pass answers can qualify in the final test. Report agreement without a cutoff as a diagnostic. Do not promote it after seeing evaluation labels. An exploratory check requiring both models and both rotations to agree retained only 48 of 192 calibration items, below even the 40% coverage target. It will not enter the candidate set.

Run after the first two complete blocks with the private checkpoint outside the repository.

```sh
python experiments/telecom_report.py --calibrate ../local-telecom.jsonl
```

[Selection and redaction](telecom_report.py) · [Collection](telecom_collect.py) · [Independent SQL scoring](telecom_audit.sql) · [Source dataset](https://github.com/netop-team/TeleQnA/tree/d7ee5e3a705240075ecbc87cce01f1f85db5d947)
