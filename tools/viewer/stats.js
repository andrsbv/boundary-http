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
  // budgets[k] = max of the minima of all windows of k + 1 submissions.
  // A late streak longer than k exists iff the chosen budget is below this.
  // Pop each minimum when its right span ends. Equal minima merge leftwards.
  function streakBudgets(run) {
    const {samples, n}=run;
    const budgets=new Uint32Array(n+1);
    const stack=[];
    for(let i=0;i<=n;i++){
      while(stack.length && (i===n || samples[stack.at(-1)]>=samples[i])){
        const value=samples[stack.pop()];
        const span=i-(stack.at(-1) ?? -1)-1;
        budgets[span-1]=Math.max(budgets[span-1],value);
      }
      if(i<n)stack.push(i);
    }
    // A shorter window inside a span has at least the same minimum.
    for(let k=n-2;k>=0;k--)budgets[k]=Math.max(budgets[k],budgets[k+1]);
    return budgets;
  }
  // Find the nearest distinct measured value on either side of the cursor.
  // Times are integer microseconds, so within(t-1) excludes all ties at t.
  function adjacent(runs, us, direction) {
    const next = direction === 1;
    const candidates = runs.map(r => {
      const at = within(r, next ? us : us-1);
      return r.sorted[next ? at : at-1];
    }).filter(Number.isFinite);
    if (!candidates.length) return null;
    return (next ? Math.min : Math.max)(...candidates);
  }
  function height(count, total, floor) {
    // Keep a point at the lower edge. Never invent a point for an offscreen rank.
    const value = count*100 - floor*total;
    return value < 0 ? null : value/((100-floor)*total);
  }
  // Maximum absolute distance between two empirical CDFs. A single merge
  // visits tied observations together, so an intermediate rank cannot win.
  // The largest cross product is 10^10, safely below the exact integer limit.
  function widestGap([a,b]) {
    let i=0, j=0, distance=0, us=0, countA=0, countB=0;
    while(i<a.n || j<b.n){
      const t=Math.min(a.sorted[i] ?? Infinity,b.sorted[j] ?? Infinity);
      while(a.sorted[i]===t)i++;
      while(b.sorted[j]===t)j++;
      const gap=Math.abs(i*b.n-j*a.n);
      if(gap>distance){
        distance=gap;
        us=t;
        countA=i;
        countB=j;
      }
    }
    if (!distance) { countA=within(a,0); countB=within(b,0); }
    return {us, countA, countB, pp:100*distance/(a.n*b.n)};
  }
  function settings(params) {
    const integer=(key,max,fallback)=>{
      const text=params.get(key);
      return /^\d{1,5}$/.test(text) && Number(text)<=max ? Number(text) : fallback;
    };
    const floor=integer('floor',99,0);
    return {us:integer('us',60000,10000),floor:[95,99].includes(floor)?floor:0,
            full:params.get('full')==='1',streak:integer('streak',1000,3)};
  }
  return {read, within, csv, cover, raster, streakBudgets, adjacent, height, widestGap, settings};
})();
if (typeof module !== 'undefined') module.exports = latency;
