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
  // Count binary orders with a longest miss streak >= length. A trace has
  // n-m+1 gaps around its on-time requests. For j specified gaps containing
  // at least length misses, the remaining placements number C(n-jL,m-jL).
  // BigInt keeps the alternating sum exact even when terms almost cancel.
  function orderReference(n,m,length) {
    if(!Number.isSafeInteger(n)||n<1||n>100000||!Number.isSafeInteger(m)||m<0||m>n||
        !Number.isSafeInteger(length)||length<0||length>n)throw Error("Invalid streak counts");
    const gaps=n-m+1, minimum=Math.ceil(m/gaps);
    if(n>4096)return {minimum,maximum:m,reference:null};
    let total=1n;
    for(let k=1;k<=Math.min(m,n-m);k++)total=total*BigInt(n-k+1)/BigInt(k);
    let hits=length<=minimum?total:0n;
    if(length>minimum){
      let ways=total, choose=1n, removed=0;
      for(let j=1;j<=gaps&&j*length<=m;j++){
        choose=choose*BigInt(gaps-j+1)/BigInt(j);
        while(removed<j*length){
          ways=ways*BigInt(m-removed)/BigInt(n-removed);
          removed++;
        }
        hits+=(j%2?1n:-1n)*choose*ways;
      }
    }
    return {minimum,maximum:m,reference:{at_least:String(hits),all:String(total)}};
  }

  // Choose b occupied gaps. A positive composition distributes the misses.
  // Return actual placement counts, including the choice of gaps, so the
  // conditional denominators sum to all C(n,m) placements.
  function burstReference(n,m,b,length) {
    const g=n-m+1;
    if(!bounded(n,1,100000)||!bounded(m,0,n)||!bounded(length,0,n)||
       !bounded(b,Number(m>0),Math.min(m,g)))throw Error("Invalid burst counts");
    if(n>4096)return {few_bursts:null,fixed_bursts:null};
    let all=1n;
    for(let k=1;k<=Math.min(m,n-m);k++)all=all*BigInt(n-k+1)/BigInt(k);
    let ways=m?BigInt(g):1n, few=ways;
    for(let i=1;i<b;i++) {
      ways=ways*BigInt((g-i)*(m-i))/BigInt(i*(i+1));
      few+=ways;
    }
    let hits=ways;
    if(!m)hits=BigInt(length===0);
    else if((length-1)*b>=m) {
      // Move length-1 extra misses into each of j chosen nonempty gaps.
      // A running ratio removes those misses without repeated factorials.
      let choose=1n,remaining=ways,removed=0;
      hits=0n;
      for(let j=1;j<=b&&j*(length-1)<=m-b;j++) {
        choose=choose*BigInt(b-j+1)/BigInt(j);
        while(removed<j*(length-1)){
          remaining=remaining*BigInt(m-b-removed)/BigInt(m-1-removed);
          removed++;
        }
        hits+=(j%2?1n:-1n)*choose*remaining;
      }
    }
    return {few_bursts:{at_most:String(few),all:String(all)},
            fixed_bursts:{at_least:String(hits),all:String(ways)}};
  }

  function burstStats(values,us){
    let count=0, longest=0, current=0;
    for(const t of values) {
      if(t>us){
        if(!current)count++;
        current++;
        longest=Math.max(longest,current);
      }else current=0;
    }
    return {count,longest};
  }

  function orderPercent({at_least,at_most,all}) {
    const hits=BigInt(at_least??at_most), total=BigInt(all);
    if(hits===0n)return '0%';
    if(hits===total)return '100%';
    const value=Number((1000000n*hits+total/2n)/total);
    if(value<=1&&hits*1000000n<total)return '<0.0001%';
    if(value>=1000000)return '>99.9999%';
    return (value/10000).toFixed(4)+'%';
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
  return {read, within, csv, cover, raster, streakBudgets, adjacent, height, widestGap, settings, orderReference, orderPercent, burstReference, burstStats};
})();
if (typeof module !== 'undefined') module.exports = latency;
