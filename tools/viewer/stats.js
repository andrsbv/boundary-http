// All decisions use integer microseconds. Only convert units for display.
const latency = (() => {
  const bounded = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
  function read(data) {
    const s = data?.samples;
    if (s?.schema !== 'boundary-latency-v1' || s.unit !== 'us' || s.order !== 'submission' ||
        !bounded(data.requests, 1, 100000) || !bounded(data.concurrency, 1, 64) ||
        !bounded(data.payload_bytes, 1, 1048576) || !Array.isArray(s.values) ||
        s.values.length !== data.requests || !s.values.every(us => bounded(us, 0, 60000000))) {
      throw new Error('Expected Boundary HTTP JSON with --samples and valid request counts.');
    }
    const sorted = s.values.slice().sort((a,b) => a-b);
    const n = sorted.length;
    return {
      samples:s.values, sorted, n, clients:data.concurrency, bytes:data.payload_bytes,
      p50:(sorted[Math.floor((n-1)/2)]+sorted[Math.floor(n/2)])/2,
      p95:sorted[Math.ceil(n*95/100)-1], p99:sorted[Math.ceil(n*99/100)-1],
      max:sorted[n-1]
    };
  }

  function within(run, us) {
    let lo=0, hi=run.n;
    while (lo < hi) {
      const mid = (lo+hi) >>> 1;
      if (run.sorted[mid] <= us) lo=mid+1;
      else hi=mid;
    }
    return lo;
  }

  function csv(runs, us) {
    const rows = ['run,submission,latency_us,budget_us,over_budget'];
    runs.forEach((run,i) => run.samples.forEach((value,j) => {
      rows.push([i ? 'B' : 'A',j+1,value,us,Number(value > us)].join(','));
    }));
    return rows.join('\n') + '\n';
  }
  function cover(runs, percentile) {
    if (percentile !== 'p95' && percentile !== 'p99') throw new Error('Unknown coverage level.');
    return Math.max(...runs.map(run => run[percentile]));
  }
  // Earliest longest contiguous sequence of late submissions. The chart
  // keeps the maximum per bin, so even a single late sample stays visible.
  function raster(run, budget, pixels) {
    const peaks = new Array(Math.min(run.n, pixels)).fill(0);
    let length = 0, start = -1, current = 0;
    for (let i=0;i<run.n;i++) {
      const value=run.samples[i], bin=Math.floor(i*peaks.length/run.n);
      peaks[bin]=Math.max(peaks[bin],value);
      current=value>budget ? current+1 : 0;
      if (current>length) { start=i+1-current; length=current; }
    }
    return {peaks, start, length};
  }
  return {read, within, csv, cover, raster};
})();
if (typeof module !== 'undefined') module.exports = latency;
