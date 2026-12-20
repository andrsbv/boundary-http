# How unusual is a streak of 15 misses?

[Move the deadline](https://andrsbv.github.io/andrsbv/demos/boundary-latency.html?us=10000#order) · [Analysis plan](https://github.com/andrsbv/boundary-http/blob/552caf6e71588a4de38fc0e1e4c0f9858eaa3dce/docs/order-plan.md) · [Exact counts](traces/order-10000.json) · [Reusable Python module](../tools/streaks.py)

At a 10 ms deadline, 453 of the 1,000 measured requests exceeded the budget in the 24-client recording. The longest streak starts at submission 157 and ends at 171. **Only about 0.3340% of the possible placements of those 453 misses have a streak of 15 or more.** No permutations were sampled.

| Trace | Misses | First longest streak | Attainable lengths | Share at least as long |
|---|---:|---|---|---:|
| [4 clients](traces/c4.json) | 3 | 1, starting at 2 | 1 to 3 | 100% |
| [24 clients](traces/c24.json) | 453 | 15, starting at 157 | 1 to 453 | 0.3340% |

For the first trace every possible arrangement has at least one miss, so a longest streak of one cannot be unusually long. In the second, holding the miss count fixed exposes clustering that a percentile alone cannot describe. Each placement preserves the entire latency distribution when the measured values are permuted within their two classes.

## Counting the orders

Let $n$ be the number of submissions, $m$ the number of misses, and $L$ a positive streak length. Place the $n-m$ on-time requests first. This leaves $g=n-m+1$ gaps, including both ends. A vector of nonnegative gap sizes summing to $m$ determines exactly one binary order. Every such order corresponds to the same number of permutations of individually labeled requests.

The shortest attainable maximum is $\lceil m/g\rceil$, achieved by balancing the gap sizes. The longest is $m$. Fix $j$ specific gaps to contain at least $L$ misses each. Remove $L$ misses from each of these gaps. The remaining orders number $\binom{n-jL}{m-jL}$. Inclusion–exclusion counts orders in which at least one gap reaches the threshold.

$$
P(M\ge L\mid n,m)=
\frac{\displaystyle\sum_{j=1}^{\min(g,\lfloor m/L\rfloor)}
(-1)^{j+1}\binom{g}{j}\binom{n-jL}{m-jL}}{\binom{n}{m}}.
$$

The reference treats all binary orders with the fixed total as equally likely. A streak of length zero has tail share one, including a trace with no misses. A request at exactly the deadline is on time. The threshold comparison includes ties in the observed maximum.

For a small example, three misses in five requests give ten orders. Exactly one separates every miss, so nine have a streak of at least two. Three have a streak of three.

## Reproduce or reuse

Run from the repository root with Python 3.10+ and Node.js 18+.

```sh
python3 tools/streaks.py --us 10000 docs/traces/c4.json docs/traces/c24.json
python3 -m unittest discover -s tests -p 'test_streaks.py'
python3 tools/build_viewer.py --check
node tests/test_viewer.js
```

For other binary sequences, import the [MIT-licensed](../LICENSE) module directly. It requires only the standard library.

```python
from tools.streaks import placements, streaks

assert placements(5, 3, 2) == (9, 10)
report = streaks([True, True, False, True, False])
assert report["longest"] == 2 and report["first_start"] == 1
```

The CLI accepts the viewer's submission-order JSON schema. Results keep the exact favorable and total counts as decimal strings to prevent rounding in JSON consumers. The decimal share is for display. The browser computes the same integers using BigInt. For runs over 4,096 submissions both implementations still report the observed streak and the attainable range, with a null reference rather than a sampled approximation. The original viewer limit remains 100,000 per trace.

[Python tests](../tests/test_streaks.py) count the complement independently by adding one gap at a time. At each stage a sliding sum allows between zero and $L-1$ misses in the new gap. The recurrence and inclusion–exclusion agree on both recordings. The Python and [JavaScript tests](../tests/test_viewer.js) also enumerate all 8,190 nonempty binary strings through length 12. Each histogram checks every possible cutoff at every miss count.

## Interpretation

The data were already public and some streaks were known before the plan. This comparison is exploratory. Other deadlines can be inspected but selecting one after seeing a result changes the question. The order is the request list passed to the client executor. Concurrent operations may start, finish or be accepted in a different order. Client scheduling, loopback behavior and shared resources can all break exchangeability. The share is a descriptive reference for these recordings. It cannot attribute a cause, estimate production reliability or establish the probability of another slow run.

For related exact and recursive results see F. S. Makri, A. N. Philippou and Z. M. Psillakis, [Shortest and longest length of success runs in binary sequences](https://doi.org/10.1016/j.jspi.2006.07.007), Journal of Statistical Planning and Inference 137 (2007), 2226–2239. The gap derivation above specifies the conditional model implemented here.
