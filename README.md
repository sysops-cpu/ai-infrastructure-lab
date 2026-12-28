# AI infrastructure lab

How many GPU servers can you promise a customer? Can four engineers share a model? When should a system withhold advice? Change the acceptance criteria and inspect the evidence behind each answer.

[**Open the lab**](https://sysops-cpu.github.io/ai-infrastructure-lab/) · [Six-slide buyer case](docs/decision/the-sixth-replica.pdf) · [Run MiniLM in the browser](https://sysops-cpu.github.io/ai-infrastructure-lab/linkops/#live) · [Change the workload](https://sysops-cpu.github.io/ai-infrastructure-lab/capacity/)

| [![The sixth replica](docs/assets/case-card.jpg)](https://sysops-cpu.github.io/ai-infrastructure-lab/decision/) | [![LinkOps](docs/assets/link-card.jpg)](https://sysops-cpu.github.io/ai-infrastructure-lab/linkops/) | [![Inference economics](docs/assets/cost-card.jpg)](https://sysops-cpu.github.io/ai-infrastructure-lab/capacity/) |
|:---|:---|:---|
| [**Buyer case**](https://sysops-cpu.github.io/ai-infrastructure-lab/decision/) · Set acceptance criteria before pricing the solution. | [**Retrieval demo**](https://sysops-cpu.github.io/ai-infrastructure-lab/linkops/) · Try a new report or check the saved results on your device. | [**Capacity simulator**](https://sysops-cpu.github.io/ai-infrastructure-lab/capacity/) · Replay three designs against identical demand. |

## Would you commit 378 of 400 GPU servers?

[![Observed unavailable servers across 49 weeks. The later window exceeds a reserve of 22 once.](docs/assets/fleet.png)](https://sysops-cpu.github.io/ai-infrastructure-lab/fleet/)

An independent model called for 22 servers in reserve. The recorded overlap required 33 during sizing. On the final 21 weeks, the 378-server offer missed for **9 h 23 min** against a **3 h 32 min** budget. The 367-server proposal passed both periods, yet missed one early week. I would confirm the buyer’s reporting window and test real placement before agreeing to terms.

[**Test a different offer**](https://sysops-cpu.github.io/ai-infrastructure-lab/fleet/) · [Decision and reproduction](FLEET.md) · [Run the offline workshop](WORKSHOP.md) · [Separate SQL reconstruction](experiments/fleet_audit.sql) · [Source trace from StepFun](https://github.com/stepfun-ai/InfiniteHBD-Trace)

## Measured first-output latency with four simultaneous users

**One user would have approved every setting. Four users exposed the limit.** I tested a 500 ms first-output p95 and a 3 s completion p95 on a local Qwen server. Every request completed. Increasing concurrent slots alone missed the first target.

With four slots fixed in a follow-up test, the burst first-output p95 was **869 ms at four batch threads, 531 ms at eight and 470 ms at sixteen**. Only sixteen passed all six blocks. It uses a larger CPU budget. In 27 of 72 burst trials, the generated text differed from the single-request control. The next decision needs a quality review.

[**Change the 500 ms target**](https://sysops-cpu.github.io/ai-infrastructure-lab/#stream) · [Two experiments and 864 requests](STREAMING.md) · [Python streaming client](experiments/stream_serving.py) · [Separate SQL audit](experiments/stream_audit.sql)

The 800G incidents, lab procedures, purchasing scenarios and prices are fictional. A separate screening test uses public dialogue prompts. The Qwen and MiniLM timings are measurements. The capacity simulator uses assumed service times. None of these studies represents a customer deployment.

## Should the buyer schedule a sixth replica?

A support service sees a 15-minute peak each hour. Pick the least expensive design that meets **both** requirements in at least 18 of 20 simulated hours.

- Return the first token within 1.5 seconds for 95% of admitted peak requests.
- Complete at least 99% of all peak requests. A queue wait over 2 seconds counts as a rejection.

| Design | Monthly cost | First token p95 | Completion | Hours passed |
|:--|--:|--:|--:|--:|
| Five always on | $12,960 | 1,876 ms | 97.81% | 0/20 |
| Six always on | $15,552 | 1,191 ms | 99.84% | 20/20 |
| Scheduled sixth | $14,040 | 1,191 ms | 99.84% | 20/20 |

The table summarizes 63,219 peak requests per design. It reports the median of the hourly peak p95 values and pooled completion. The pass count is evaluated hour by hour.

**Pilot the schedule if demand is predictable.** The $1,512 monthly saving assumes a $3.60 hourly base price, a 1.25× timed rate and a 20-minute reservation, including five minutes of warm-up. [Shift the peak five minutes late](https://sysops-cpu.github.io/ai-infrastructure-lab/capacity/?trial=late) and the reservation passes only 7 of 20 hours.

I repeated the scenarios on 100 fresh seeds. The schedule passed all 100 on time and just 36 when five minutes late. Six permanent replicas passed all 100 in both conditions. With replies 25% longer, none of the three designs passed a single hour. A pilot would need to measure the real traffic distribution, startup time, batching behavior and billable increments.

[Queue implementation](docs/engine/capacity.mjs) · [20 trial hours](results/capacity.json) · [100 additional hours](results/stress.json) · [Model assumptions](METHODS.md#capacity)

## Which incident reports should an engineer trust?

[**Enter a new report**](https://sysops-cpu.github.io/ai-infrastructure-lab/linkops/#live) · [Watch the 90-second demo](https://sysops-cpu.github.io/ai-infrastructure-lab/linkops/#demo) · [Compare your device with the CPU](https://sysops-cpu.github.io/ai-infrastructure-lab/linkops/#compare)

LinkOps ranks synthetic lab notes, then checks whether the suggested measurement applies. A report can yield a cited check, conflicting guidance or a request for more evidence. It never controls equipment. There is no generative answer model.

| Method | Development, 60 | Challenge, 32 | Unwarranted checks on challenge |
|:--|--:|--:|--:|
| Nearest MiniLM note only | 40 | 19 | 10 |
| BM25 + rules | **60** | 27 | 4 |
| Hybrid + rules | 59 | 28 | 3 |
| MiniLM + rules | 59 | **29** | 3 |

Matches require the right decision **and** the complete set of note IDs. Development cases informed the rules. I froze them before adding the 32 challenge cases. Both sets came from the same author, so the counts measure behavior on these fixtures only.

**Keep an engineer in the loop.** The relevant notes appeared in the neural top three for all 28 expected references. The system still gave unwarranted checks for [a customer permission question](https://sysops-cpu.github.io/ai-infrastructure-lab/linkops/?report=H28&method=neural#replay), [a bicycle power meter](https://sysops-cpu.github.io/ai-infrastructure-lab/linkops/?report=H30&method=neural#replay) and [a billing counter](https://sysops-cpu.github.io/ai-infrastructure-lab/linkops/?report=H32&method=neural#replay). Improving retrieval alone would leave that problem unsolved.

**A proposed safeguard failed.** Requiring agreement with keyword search left the same one unwarranted suggestion across 5,500 public dialogue prompts and lost a correct lane-mapping check on the 32-case challenge. [Read the test protocol and decision](SCOPE.md).

[Decision rules](docs/engine/linkops.mjs) · [Synthetic notes](docs/engine/notes.json) · [Development errors](results/retrieval.json) · [Challenge errors](results/challenge.json) · [CPU timing samples](results/cpu.json)

## Can a serving optimization change the answer?

In a controlled CPU test, a query scored 0.327 alone and 0.317 with three neighbors. The same note stayed first, but the action crossed the 0.32 decision threshold. All three mixed batch sizes were slower on this workload.

Two workers processing separate requests reached **766 queries/s versus 386** with one worker. The action and citations matched the single-query reference on all 4,416 two-worker requests. The benchmark uses 92 synthetic reports repeatedly and more CPU parallelism. Matching the reference also preserves its mistakes.

[Replay the five controls](https://sysops-cpu.github.io/ai-infrastructure-lab/linkops/#batching) · [Read the serving study](SERVING.md) · [Inspect every changed output](results/drift.json)

## Can a browser replace the inference server for this demo?

For interactive review, yes. With an optional 38 MB download, new reports run on the visitor's device. In one WebAssembly run, the action and evidence IDs matched the CPU on **92 of 92** reports. Both runtimes matched the expected answer on **88 of 92**. The distinction matters when deciding what a pilot should automate.

[Run all 92 cases](https://sysops-cpu.github.io/ai-infrastructure-lab/linkops/#compare) · [Check the data flow and limits](BROWSER.md) · [Recorded comparison](results/browser.json)

## Reproduce the results

Use Node.js 20 or newer. The replay and simulation use built-in modules only. The repository includes the browser model. After cloning, these commands require no API key, package installation or additional download.

```sh
node --test
node experiments/retrieval.mjs --verify
node experiments/retrieval.mjs --challenge --verify
node experiments/capacity.mjs
node experiments/capacity.mjs --stress
```

To serve the static site locally, run `python -m http.server 8000 --bind 127.0.0.1 --directory docs` and open [the local lab](http://127.0.0.1:8000/). The browser replays saved cosine scores until you select a new report. You can then use keyword search or choose **Run MiniLM** to load the local browser model.

## Run a fresh neural query

Use a Python 3.12 virtual environment on an AVX2-capable x86-64 CPU. The first encoder run downloads the pinned tokenizer and quantized ONNX graph from Hugging Face, checks both file digests and caches them locally. Subsequent runs work offline.

```sh
python -m pip install -r requirements.txt
python -m unittest discover -s tests
python experiments/embed.py --query "Corrected codewords rise as the module warms" | node experiments/retrieval.mjs --stdin
python experiments/local.py
```

The CLI uses the hybrid ranker by default. For live MiniLM search, open [the loopback demo](http://127.0.0.1:8341/linkops/?local=1), expand **Try your own synthetic report** and select **Run MiniLM on this computer**. The server binds to the loopback interface. Use fictional reports only.

To rebuild the saved scores or time a warm encoder, run the following separately.

```sh
python experiments/embed.py
python experiments/bench_encoder.py
```

[Reproduce the 864-request serving study](STREAMING.md#reproduce-and-audit) · [Method, assumptions and audit trail](METHODS.md) · [Fonts, model and artwork](CREDITS.md) · [Another evaluation on real semiconductor data](https://github.com/sysops-cpu/ai-pivot)

Haris Papadopoulos · Independent, AI-assisted portfolio work. The bundled encoder and runtime are [credited and licensed](CREDITS.md). No employer materials or customer records are included.
