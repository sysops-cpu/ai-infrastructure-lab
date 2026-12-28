# Does a change of runtime change the advice?

[Run the comparison on this device](https://sysops-cpu.github.io/ai-infrastructure-lab/linkops/#compare) · [Enter a new report](https://sysops-cpu.github.io/ai-infrastructure-lab/linkops/#live) · [Inspect the recorded result](results/browser.json)

The buyer wants to evaluate a model on an engineer's laptop without sending reports to a hosted inference service. The decision is whether a browser can reproduce the reference workflow, including its failure cases. A correct deployment of a flawed rule still makes the wrong recommendation.

## Acceptance test

For each of 92 synthetic incidents, run MiniLM again, one report at a time. Rank the 12 active notes. Compare the **action and full set of cited note IDs** with both the recorded single-query CPU result and the expected answer. Check the first note separately. The worker never sees the expected answer. Compare scores after rounding to six decimals, as in the CPU reference.

| Question | Recorded browser run |
|:--|--:|
| Same action and citations as the CPU? | 92 / 92 |
| Same top-ranked note as the CPU? | 92 / 92 |
| Correct action and citations on development cases? | 59 / 60 |
| Correct action and citations on the challenge? | 29 / 32 |
| Largest absolute difference across 1,104 cosine pairs | 0.028294 on T26 |
| Median / p95 of 92 warm queries | 6.5 / 8.5 ms |

One run in headless Chrome 159 on a Ryzen 9 5950X with WebAssembly SIMD and a single inference thread. Each time spans tokenization, inference, pooling and scoring in a worker. It excludes model transfer, session creation, indexing, message delivery and display. Timings use the nearest rank. There is no claim about other devices, other reports, cold starts or simultaneous users.

**Decision.** Keep the browser path for interactive review. Both systems missed the second required source on [T42](https://sysops-cpu.github.io/ai-infrastructure-lab/linkops/?report=T42#replay). Both suggested checks when they should have withheld advice on [H28, H30 and H32](https://sysops-cpu.github.io/ai-infrastructure-lab/linkops/#evaluation). A deployment review needs an independently labeled test set. Matching the CPU cannot replace that review.

## Inspect the data flow

1. The default replay reads the saved scores. Keyword search needs no extra download. **Run MiniLM** or **Test all 92 reports** starts a dedicated worker. On first use it loads about 38 MB of same-origin resources. Use fictional reports only.
2. The [worker](docs/linkops/encoder.worker.mjs) checks the SHA-256 digests of the tokenizer, configuration, WebAssembly module and graph. The two JavaScript distributions are pinned and checked by the repository tests. The hashes detect unintended asset changes. They are part of the same deployment.
3. The tokenizer adds the start and end tokens. Longer inputs fail explicitly at 320 characters or 254 word pieces. Each report is encoded separately. The active notes use the same encoder. [Pooling and scoring](docs/engine/embedding.mjs) average the unpadded token vectors, normalize each 384-dimensional result, then compute dot products.
4. The [same decision rules](docs/engine/linkops.mjs) process both paths. The [comparison](docs/engine/compare.mjs) scores the report before looking up the expected decision. The optional JSON download contains benchmark IDs, expected and observed decisions, citations, score deltas and timings. It excludes anything typed into the form.
5. After loading, the worker can score new reports without another network request. A page reload needs the assets again if they are absent from the browser cache. A failed download leaves keyword search available. The separate Python loopback option sends text to that local process only when explicitly selected.

## Reproduce

Run `node --test` and serve `docs` on localhost as described in the [README](README.md). Open [the comparison](http://127.0.0.1:8000/linkops/#compare), run the test and download the result. For a warm comparison, run one fictional query first. The downloadable result contains no device identifier.

The [tokenizer parity test](tests/browser.test.mjs) checks all 13 note strings, including the retired one, followed by the 60 development reports and 32 challenge reports. To recreate the reference digest in the Python environment from the repository root, run the following.

```python
import hashlib
import json
from pathlib import Path
from tokenizers import Tokenizer

def read(path):
    return json.loads((Path("docs") / path).read_text(encoding="utf-8"))

tokenizer = Tokenizer.from_file("docs/vendor/tokenizer.json")
tokenizer.no_padding()
notes = read("engine/notes.json")
cases = read("benchmarks/cases.json") + read("benchmarks/challenge.json")
inputs = [n["title"] + ". " + n["scope"] for n in notes] + [c["prompt"] for c in cases]
ids = [tokenizer.encode(s).ids for s in inputs]
print(hashlib.sha256(json.dumps(ids, separators=(",", ":")).encode()).hexdigest())
```

[Runtime and model provenance](CREDITS.md) · [Why batch composition matters](SERVING.md) · [Evaluation design](METHODS.md)
