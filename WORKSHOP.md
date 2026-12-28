# Run a capacity review in ten minutes

[Download the standalone file](https://sysops-cpu.github.io/ai-infrastructure-lab/fleet/#workshop) · [Try the example](https://sysops-cpu.github.io/ai-infrastructure-lab/fleet/workshop.html) · [Inspect the calculation](experiments/workshop/core.mjs)

**Decision to get from the room** — Is there enough evidence to spend time on a workload placement pilot, or should the provider revise its offer first?

The buyer owns the acceptable disruption. The provider owns the capacity estimate. Ask an operations engineer to confirm the event definition. You can demonstrate the exercise with the built-in sample without anyone sharing data.

## Before you open the later period

1. **Minutes 0–2.** Ask which training runs need to start together. Is a missed week a breach even if the quarter passes? Do other teams already rely on the same spare servers? Exclude any capacity previously committed elsewhere.
2. **Minutes 2–4.** Select **Try the 64-server example**. The fictional buyer needs 60 servers available 99.9% of every week. With four held back the first period loses at most 540 seconds in a week. The weekly allowance is 604.8 seconds.
3. **Minutes 4–6.** Ask someone else to state the pass condition before clicking **Reveal the example result**. The second period loses 740 seconds in one week. A two-week total would conceal that miss. Keep the original weekly decision.
4. **Minutes 6–8.** Ask how much usable work one missing server prevents. The example has 880 missing server-seconds across 740 seconds of elapsed shortage. A distributed job could stall completely. The calculator cannot infer lost work.
5. **Minutes 8–10.** Print the decision brief. For a failed test, keep the current allocation and request a revised proposal with fresh evaluation evidence. For a pass, agree on a reversible test of placement, network paths, storage and recovery under representative contention. Record the accountable buyer, owner and review date outside the tool.

## Use local counts

Save the HTML file and open it in a browser. Use only data you have permission to process. It requires no backend. The page makes no network requests and does not keep a history. The file chooser reads data locally. The operator controls any files printed or exported.

Provide two non-overlapping periods, earlier then later. For both, start the elapsed time at zero on the same weekday and clock boundary. Preserve prior open outages in the first interval. Supply the number of **distinct servers** unavailable in a fixed pool at every moment. Do not pass event logs, asset IDs, hostnames, dates or customer identifiers.

```csv
start_s,end_s,offline
0,3600,2
3600,604800,0
```

- Use UTF-8, the literal header and unsigned decimal integers without padding. No quotes, spaces, thousands separators or blank rows. Each window covers 1–104 whole periods of 604,800 seconds. The calculator uses elapsed seconds, independent of timezone or daylight saving changes.
- Count an interval from its start up to, but excluding, its end. Include healthy intervals. Missing time, overlaps, invalid counts and extra fields stop the run. The tool flags identical normalized timelines, but only the data owner can confirm that two periods are genuinely separate.
- Maximums are 100,000 servers, 100,000 intervals and 4,000,000 bytes per file. The weekly CSV contains the offer, target in basis points, period results and recommendation. A 99.9% target is 9,990 basis points. An elapsed-time breach condition uses integer comparison before rounding.
- **Clear and restart** removes file selections and calculated results from the page. A new offer after examining results is exploratory. Use an unseen evaluation period for a fresh decision.

## Rebuild and test

The tool is separate from the historical [400-server case](FLEET.md). It contains two synthetic samples and no research records. Node 20 or newer is sufficient.

```sh
node experiments/workshop/build.mjs
node experiments/workshop/build.mjs --check
node --test tests/workshop.test.mjs
```

The browser artifact contains the calculation, interface and style in one file. The build uses only repository sources. The tests compare the two capacity calculations on identical time series across 492 combinations of offer, target and accounting period.
