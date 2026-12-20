# Do deadline misses cluster in submission order?

The recorded totals and some streaks are already public. This exploratory plan fixes the statistic and comparisons before computing their conditional reference distributions. It does not introduce a new benchmark.

- Use the [4-client](traces/c4.json) and [24-client](traces/c24.json) loopback traces at revision 9b7fa5db. Keep all 1,000 measured requests in each. Use the viewer default of 10,000 µs. A miss must be strictly later than the deadline.
- For each trace, record the length of the longest consecutive block of misses in **submission order**, with the first start on a tie. Keep the total number of misses fixed. Count uniformly all placements of those misses and report the fraction with longest block at least as long as observed. Count ties in the tail. An empty miss set has longest length zero.
- Give exact integer counts and the share for both traces, including unremarkable results. Validate the formula by exhaustive enumeration on short strings and an independent recurrence on both recordings. Reversing a trace must keep the length and reference share.
- Compare to the attainable shortest and longest streaks given the same total. Other deadlines are interactive exploration only. No cutoff for declaring a discovery, no picking the smallest share across deadlines and no extrapolation to production.
- Thread scheduling, concurrent clients and queue behavior can invalidate exchangeability. The uniform ordering is a descriptive reference. Request order in the submitted list differs from wall-clock completion order. The calculation identifies no cause.
