const assert = require('node:assert/strict');
const stats = require('../tools/viewer/stats.js');
const recordings = [4,24].map(c => require('../docs/traces/c' + c + '.json'));
const runs = recordings.map(stats.read);
for (const [index, run] of runs.entries()) {
  const metrics = recordings[index].latency_ms;
  for (const key of ['p50','p95','max']) assert.equal(run[key]/1000, metrics[key]);
  for (let limit=0;limit<=run.max+100;limit+=137) {
    assert.equal(stats.within(run,limit),run.samples.filter(x=>x<=limit).length);
  }
  assert.equal(stats.within(run,run.max),1000);
}
const input = recordings[0];
const data = values => ({...input, requests:values.length, samples:{...input.samples,values}});
const equal = stats.read(data([20,10,20,30]));
assert.equal(stats.within(equal,20),3);
assert.equal(equal.p50,20);
assert.equal(stats.read(data([12,13])).p50,12.5);
assert.equal(stats.read(data([5])).p99,5);
assert.equal(stats.read(data(Array.from({length:100},(_,i)=>i+1))).p95,95);
assert.deepEqual(stats.csv([equal, runs[0]],20).split('\n').slice(1,5),
  ['A,1,20,20,0','A,2,10,20,0','A,3,20,20,0','A,4,30,20,1']);
for (const bad of [null,{},data([]),data([NaN]),data(['200']),data([-1]),data([1.5]),
                   data([60000001]), data([null]), {...input,requests:1001}, {...input,concurrency:0},
                   {...input,samples:{...input.samples,unit:'ms'}}]) assert.throws(()=>stats.read(bad));
assert.deepEqual(runs.map(r=>r.n-stats.within(r,10000)),[3,453]);
console.log('Verified percentile parity, budget edges, malformed samples and CSV order.');

for (const p of [95,99]) {
  const goal = stats.cover(runs,'p' + p);
  assert.ok(runs.every(run => stats.within(run,goal) * 100 >= p * run.n));
  assert.ok(runs.some(run => stats.within(run,goal-1) * 100 < p * run.n));
}
assert.equal(stats.cover(runs,'p99'),30320);
assert.equal(stats.cover([equal,stats.read(data([1]))],'p95'),30);

const stripe = stats.read(data([21, 31, 20, 0, 42, 100]));
assert.deepEqual(stats.raster(stripe,20,2), {peaks:[31,100], start:0, length:2});
assert.deepEqual(stats.raster(stripe,31,1), {peaks:[100], start:4, length:2});
assert.deepEqual(stats.raster(stripe,100,20), {peaks:stripe.samples, start:-1, length:0});
const large = stats.read(data(Array.from({length:100000},(_,i)=>i)));
assert.equal(stats.raster(large,0,10).length,99999);
for (const run of runs) {
  const {start,length}=stats.raster(run,10000,400);
  console.log('Longest streak at 10 ms', run.clients, start+1, length);
  assert.ok(run.samples.slice(start,start+length).every(v=>v>10000));
}

// Enumerate all 3,279 ternary traces up to length 7, including ties and zeros.
// Independent oracle: search all possible integer budgets, counting misses.
let checked=0;
for(let n=1;n<=7;n++){
  for(let code=0; code<3**n; code++){
    const values=Array.from({length:n},(_,i)=>Math.floor(code/3**i)%3);
    const trace=stats.read(data(values)), budgets=stats.streakBudgets(trace);
    for(let k=0;k<=n;k++){
      const brute=[0,1,2].find(us=>{
        let count=0;
        return values.every(v=>(count=v>us?count+1:0)<=k);
      });
      assert.equal(budgets[k],brute);
    }
    checked++;
  }
}
assert.equal(checked,3279);
assert.equal(stats.streakBudgets(large)[50000],49999);
assert.equal(stats.streakBudgets(stats.read(data([60000000,60000000,0])))[1],60000000);
for(const run of runs){
  const budgets=stats.streakBudgets(run);
  for(let k=0;k<=run.n;k++){
    const us=budgets[k];
    assert.ok(stats.raster(run,us,1).length<=k);
    if(us>0)assert.ok(stats.raster(run,us-1,1).length>k);
  }
}
console.log('Checked every streak allowance on both runs and',checked,'small traces.');

// Zoom changes geometry only. Stepping skips duplicate values across traces.
const pairs=[equal,stats.read(data([0,20,25,30,50]))];
for(let t=0;t<=55;t++){
  const unique=[0,10,20,25,30,50];
  assert.equal(stats.adjacent(pairs,t,1),unique.find(n=>n>t)??null);
  assert.equal(stats.adjacent(pairs,t,-1),unique.filter(n=>n<t).at(-1)??null);
}
for(const floor of [0,95,99]){
  for(let n=0;n<=1000;n++){
    const y=stats.height(n,1000,floor);
    if(n<10*floor)assert.equal(y,null);
    else assert.equal(y,(n-10*floor)/(1000-10*floor));
  }
}

// Compare the merge against direct counts, including equal sample times,
// unequal recording lengths and a tie for the earliest largest gap.
for(const pair of [[equal,equal],[stats.read(data([0,0,4])),stats.read(data([0,0,4]))],[stripe,equal],[runs[1],runs[0]],runs,
  [stats.read(data([0,2])),stats.read(data([1,1]))],
  [stats.read(data([0,0,3])),stats.read(data([0,2,2,4]))]]){
  const [a,b]=pair, gap=stats.widestGap(pair);
  let best=0, time=0;
  for(const t of [...new Set([...a.samples,...b.samples])].sort((x,y)=>x-y)){
    const delta=Math.abs(a.samples.filter(x=>x<=t).length*b.n-b.samples.filter(x=>x<=t).length*a.n);
    if(delta>best){best=delta; time=t;}
  }
  assert.equal(gap.us,time);
  assert.equal(gap.pp,100*best/(a.n*b.n));
  assert.equal(gap.countA,stats.within(a,time));
  assert.equal(gap.countB,stats.within(b,time));
}
console.log('Largest recorded completion gap', stats.widestGap(runs));

const state = text => stats.settings(new URLSearchParams(text));
assert.deepEqual(state(''),{us:10000,floor:0,full:false,streak:3});
assert.deepEqual(state('us=3200&floor=99&full=1&streak=0'),
                 {us:3200,floor:99,full:true,streak:0});
assert.deepEqual(state('us=60000&floor=95&full=0&streak=1000'),
                 {us:60000,floor:95,full:false,streak:1000});
for (const invalid of ['us=60001&floor=94&full=true&streak=1001','us=-1&floor=x&streak=1.5',
                       'us=1e3&floor=33&full=0&streak=-2','us=&floor=&streak=']) {
  assert.deepEqual(state(invalid),state(''));
}
assert.equal(state('us=0').us,0);

// Independent histogram from every placement, including ties and no misses.
for(let n=1;n<=12;n++){
  const hist=Array.from({length:n+1},()=>Array(n+1).fill(0));
  for(let mask=0;mask<2**n;mask++){
    const bits=mask.toString(2).padStart(n,'0');
    hist[bits.split('1').length-1][Math.max(...bits.split('0').map(x=>x.length))]++;
  }
  for(let m=0;m<=n;m++){
    const sum=xs=>xs.reduce((a,b)=>a+b,0);
    for(let l=0;l<=n;l++){
      const r=stats.orderReference(n,m,l);
      assert.equal(r.reference.at_least,String(sum(hist[m].slice(l))));
      assert.equal(r.reference.all,String(sum(hist[m])));
      assert.equal(r.minimum,hist[m].findIndex(x=>x>0));
      assert.equal(r.maximum,m);
    }
  }
}
const planned=require('../docs/traces/order-10000.json');
planned.forEach((row,i)=>{
  const r=stats.orderReference(row.n,row.misses,row.longest);
  assert.equal(r.reference.at_least,row.reference.at_least);
  assert.equal(r.reference.all,row.reference.all);
  assert.equal(stats.orderPercent(r.reference),i?'0.3340%':'100%');
});
assert.equal(stats.orderReference(4097,4,2).reference,null);
assert.equal(stats.orderPercent(stats.orderReference(4096,2048,2048).reference),'<0.0001%');
assert.equal(stats.orderPercent(stats.orderReference(1000,480,2).reference),'>99.9999%');
for(const values of [[0,0,0],[2,-1,1],[1,2,1],[2,1,1.5],[100001,1,1]]){
  assert.throws(()=>stats.orderReference(...values));
}
console.log('Order reference verified on all 8,190 nonempty binary sequences through length 12 and two recordings.');

// Joint enumeration verifies both denominators and inclusive tails, including
// all-on-time and all-late traces. This does not call the Python implementation.
for(let n=1;n<=12;n++){
  const cases=new Map();
  for(let mask=0;mask<2**n;mask++){
    const bits=mask.toString(2).padStart(n,'0');
    const sizes=(bits.match(/1+/g)||[]).map(x=>x.length);
    const m=bits.split("1").length-1, count=sizes.length, longest=Math.max(0,...sizes);
    assert.deepEqual(stats.burstStats(Array.from(bits,Number),0),{count,longest});
    if(!cases.has(m))cases.set(m,[]);
    cases.get(m).push({count,longest});
  }
  for(const [m,all] of cases){
    for(const b of new Set(all.map(r=>r.count))){
      const same=all.filter(x=>x.count===b);
      const few=all.filter(x=>x.count<=b).length;
      for(let length=0;length<=n;length++){
        const hits=same.filter(x=>x.longest>=length).length;
        assert.deepEqual(stats.burstReference(n,m,b,length),{
          few_bursts:{at_most:String(few),all:String(all.length)},
          fixed_bursts:{at_least:String(hits),all:String(same.length)}
        });
      }
    }
  }
}
const original=stats.burstReference(1000,453,224,15);
assert.equal(stats.orderPercent(original.fixed_bursts),'1.3379%');
assert.equal(stats.orderPercent(original.few_bursts),'0.1217%');
assert.deepEqual(stats.burstReference(4097,24,7,12),{few_bursts:null,fixed_bursts:null});
for(const bad of [[5,4,3,1],[0,0,0,0],[1,1,0,1],[2,0,1,0],[5,4,1,1.2]]) {
  assert.throws(()=>stats.burstReference(...bad));
}
const csv=require('node:fs').readFileSync(require('node:path').join(__dirname,'../docs/traces/bursts.csv'),'utf8');
for(const line of csv.trim().split('\n').slice(1)){
  const [pair,c,m,b,l,first,unconditional,few,fixed]=line.split(',');
  const source=pair==='original'?require('../docs/traces/c'+c+'.json'):require('../docs/traces/pairs/pair'+pair+'-c'+c+'.json');
  const r=stats.read(source);
  const late=r.n-stats.within(r,10000);
  assert.equal(late,+m);
  assert.deepEqual(stats.burstStats(r.samples,10000),{count:+b,longest:+l});
  assert.equal(stats.raster(r,10000,10).start+1,+first);
  const tails=stats.burstReference(r.n,+m,+b,+l);
  const check=(ref,value)=>assert.ok(Math.abs(Number(ref.at_least??ref.at_most)/Number(ref.all)-Number(value))<1e-11);
  check(tails.few_bursts,few);
  check(tails.fixed_bursts,fixed);
  check(stats.orderReference(r.n,+m,+l).reference,unconditional);
}
console.log('Burst distribution verified on all binary sequences through length 12 and 14 recorded runs.');
