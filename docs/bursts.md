# How much does the number of bursts explain?

[Compare all seven pairs](https://andrsbv.github.io/andrsbv/demos/boundary-latency.html?pair=5&us=10000#order) · [Plan before the new runs](https://github.com/andrsbv/boundary-http/blob/2c6d75d6d3df0432b5040dea42d738789af6288a/docs/burst-plan.md) · [Results as CSV](traces/bursts.csv) · [All twelve new recordings](traces/pairs)

A burst is a maximal stretch of submissions that missed the deadline. A single isolated miss counts as one burst. The original 24-client run had **453 misses in 224 bursts**. The longest burst contained 15 submissions, starting at number 157. Keeping the number of bursts fixed changes how unusual that length looks.

| What stays fixed among 1,000 submissions? | What do we count? | Share of orders |
|---|---|---:|
| 453 misses | At least 15 consecutive misses | 0.3340% |
| 453 misses | 224 or fewer bursts | 0.1217% |
| 453 misses and exactly 224 bursts | At least 15 consecutive misses | 1.3379% |

The last comparison uses a smaller reference set. A small number of bursts forces misses into fewer groups. These are overlapping questions. Multiplying the shares would not yield a joint probability.

## Six more pairs

The deadline was fixed at 10 ms. Each run used 1,000 requests. **None of the six new four-client runs missed this deadline.** Each has zero bursts and all three inclusive shares equal 100%. The original four-client run had three isolated misses. Below are all six new 24-client runs in acquisition order. The bar chart in the viewer lets you choose any pair.

| Pair | Ran first | Misses | Bursts | Longest | Start | Longest tail | Few bursts | Longest given burst count |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| [1](https://andrsbv.github.io/andrsbv/demos/boundary-latency.html?pair=1&us=10000#order) | 4 clients | 381 | 218 | 11 | 653 | 1.3829% | 0.8831% | 3.8574% |
| [2](https://andrsbv.github.io/andrsbv/demos/boundary-latency.html?pair=2&us=10000#order) | 24 clients | 418 | 228 | 9 | 450 | 19.6324% | 2.4159% | 33.2958% |
| [3](https://andrsbv.github.io/andrsbv/demos/boundary-latency.html?pair=3&us=10000#order) | 4 clients | 402 | 225 | 14 | 728 | 0.1502% | 2.2148% | 0.4205% |
| [4](https://andrsbv.github.io/andrsbv/demos/boundary-latency.html?pair=4&us=10000#order) | 24 clients | 390 | 220 | 11 | 734 | 1.7650% | 0.9085% | 4.7170% |
| [5](https://andrsbv.github.io/andrsbv/demos/boundary-latency.html?pair=5&us=10000#order) | 4 clients | 442 | 244 | 16 | 863 | 0.1016% | 37.0377% | 0.1094% |
| [6](https://andrsbv.github.io/andrsbv/demos/boundary-latency.html?pair=6&us=10000#order) | 24 clients | 406 | 252 | 7 | 277 | 66.4329% | 92.4322% | 53.1055% |

The new 24-client runs had 218–252 bursts and maximum lengths of 7–16. Pairs 3 and 6 are useful to compare after seeing the data. With 402 and 406 misses respectively, their longest bursts have lengths 14 and 7. The measurement order is the request list passed to the Python executor. It does not establish the timing of a server-side interruption.

All 12 jobs completed and all payloads were checked. Each fresh server process served 25 warmups and then a measured run of 4,096-byte responses, one connection per GET on loopback. Every new recording used GCC 14.2.0 at -O2, Linux x86_64, Python 3.12.16, four server workers and a pending limit of 128. The new binary SHA-256 begins with `43637b335451`. The older pair has its own build digest. Full metadata is stored per file. Background scheduling, client overhead and the shared host limit generalization. The comparisons are descriptive and do not estimate production capacity, isolate a mechanism or support inference on cross-run differences.

## Exact counts

Put the on-time submissions down first. There are $g=n-m+1$ gaps for $m$ misses, including the two ends. For a positive miss count, choose $b$ occupied gaps, then split $m$ into $b$ ordered positive integers. The number of binary placements with $b$ bursts is

$$
W_b=\binom{g}{b}\binom{m-1}{b-1}.
$$

Sum $W_k$ from 1 through the observed $b$ and divide by $\binom{n}{m}$ for the share with at most that many bursts. For the last column each occupied gap already has one miss. Forcing a chosen set of $j$ gaps to reach length $L$ costs another $j(L-1)$ misses. Inclusion–exclusion gives

$$
P(M\ge L\mid n,m,b)=
\frac{\sum_{j=1}^{b}(-1)^{j+1}\binom{b}{j}
\binom{m-1-j(L-1)}{b-1}}{\binom{m-1}{b-1}}.
$$

Here impossible binomial terms are zero. If $L$ is at or below the minimum possible maximum, the answer is one. With zero misses there is only one placement, with zero bursts and maximum length zero. Ties at the deadline are on time. The [original tail](order.md) is the average of the conditional tails weighted by their exact placement counts.

## Verify or reuse

From the repository root, Python 3.10+ and Node.js 18+ can verify the published recordings without starting a server.

```sh
python3 tools/burst_study.py --check
python3 tools/streaks.py --bursts --us 10000 docs/traces/c24.json
python3 -m unittest discover -s tests -p 'test_bursts.py'
python3 tools/build_viewer.py --check
node tests/test_viewer.js
```

The [Python module](../tools/streaks.py) accepts arbitrary boolean sequences with `streaks(flags, with_bursts=True)`. Exact counts are decimal strings on export. The upper limit is 4,096 samples. Longer traces retain the observed lengths and counts. The CLI's default output remains compatible with earlier versions.

Both implementations independently enumerate all 8,190 nonempty binary strings through length 12 in tests. Python also sums the conditional counts back to the original tail on all 14 traces. JavaScript checks all 14 rows of the recorded study. To collect another set of six alternating pairs on Linux, supply a new output directory.

```sh
make -B CXX=g++
python3 tools/record_pairs.py my-new-pairs
python3 tools/streaks.py --bursts my-new-pairs/*.json
```

The recorder refuses to overwrite a directory. Use each file locally in the viewer. The recorded reference inputs stay unchanged.
