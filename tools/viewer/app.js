(() => {
  const $ = id => document.getElementById(id);
  const names = ['A','B'];
  const requestedPair=new URLSearchParams(location.search).get('pair');
  let activePair=/^[1-6]$/.test(requestedPair)?Number(requestedPair):0;
  const runs=pairs[activePair].map(latency.read);
  const loaded = [false,false];
  const tokens = [0,0];
  const controls = [];
  let budget = 10000, limit, floor = 0;
  const int = n => n.toLocaleString('en-US');
  const ms = us => Number((us/1000).toFixed(4)) + ' ms';
  const pct = (n,total) => n && n < total && n/total >= .9995 ? '>99.9%' :
    n && n/total <= .0005 ? '<0.1%' : (100*n/total).toFixed(1) + '%';

  function lane(i) {
    const el=$('lane'+i), c=document.createElement('canvas'), tag=document.createElement('b');
    const output=document.createElement('output'), jump=document.createElement('button');
    let index=0, streak;
    tag.textContent=names[i];
    c.height=72;
    c.width=1440;
    c.setAttribute('role','slider');
    c.setAttribute('aria-label','Submission in recording '+names[i]);
    c.setAttribute('aria-valuemin','1');
    c.tabIndex=0;
    el.append(tag,c,output,jump);
    function select(value) {
      const run=runs[i];
      index=Math.min(run.n-1,Math.max(0,value));
      const sample=run.samples[index];
      output.textContent='#'+int(index+1)+' · '+ms(sample)+(sample>budget?' over':' in');
      c.setAttribute('aria-valuemax',run.n);
      c.setAttribute('aria-valuenow',index+1);
      c.setAttribute('aria-valuetext',output.textContent);
      const ctx=c.getContext('2d');
      ctx.clearRect(0,0,c.width,c.height);
      const width=c.width/streak.peaks.length;
      streak.peaks.forEach((v,k)=>{
        const late=v>budget;
        ctx.fillStyle=late ? (i?'#FFC567':'#F2F7FA'):'#506776';
        const h=late ? 32+32*v/Math.max(1,run.max) : 9;
        ctx.fillRect(Math.floor(k*width),66-h,Math.max(1,Math.ceil(width)-1),h);
      });
      ctx.fillStyle='#fff';
      ctx.fillRect(Math.min(c.width-4,Math.max(0,(index+.5)*c.width/run.n-2)),0,4,c.height);
    }
    function locate(e) {
      const r=c.getBoundingClientRect();
      select(Math.floor((e.clientX-r.left)/r.width*runs[i].n));
    }
    c.onpointerdown=e=>{if(e.button===0){c.setPointerCapture(e.pointerId);locate(e)}};
    c.onpointermove=e=>{if(c.hasPointerCapture(e.pointerId))locate(e)};
    c.onkeydown=e=>{
      const keys={ArrowLeft:index-1,ArrowRight:index+1,ArrowUp:index+1,ArrowDown:index-1,
        Home:0,End:runs[i].n-1,PageDown:index-10,PageUp:index+10};
      if(Object.hasOwn(keys,e.key)){e.preventDefault();select(keys[e.key])}
    };
    jump.onclick=()=>{select(streak.start);c.focus()};
    return reset=>{
      streak=latency.raster(runs[i],budget,Math.max(1,Math.floor(c.clientWidth)));
      controls[i].longest=streak.length;
      controls[i].first=streak.length?streak.start+1:null;
      jump.disabled=!streak.length;
      jump.textContent=streak.length?'Longest · '+int(streak.length):'No misses';
      select(reset?0:index);
    };
  }
  const lanes=[lane(0),lane(1)];
  window.addEventListener('resize',()=>lanes.forEach(draw=>draw(false)));

  const frontiers=runs.map(latency.streakBudgets);
  const needed=k=>Math.max(frontiers[0][k]??0,frontiers[1][k]??0);
  let allowance=3;
  // Only the public recordings can be replayed from a URL. Local filenames,
  // samples and custom-run measurements never reach a permalink.
  function linkReading(){
    const link=$('readingLink');
    link.hidden=loaded.some(Boolean);
    if(link.hidden){
      link.removeAttribute('href');
      return;
    }
    const target=new URL(location.href);
    target.hash='';
    const q=new URLSearchParams({us:budget,floor,full:Number($('full').checked),streak:allowance});
    if(activePair) q.set('pair',activePair);
    const stamp=target.searchParams.get('v');
    if(/^[a-f0-9]{10}$/.test(stamp||''))q.set('v',stamp);
    target.search=q.toString();
    link.href=target.href;
  }
  function reportStreaks(){
    linkReading();
    const missed=budget<needed(allowance);
    $('outcome').textContent=ms(budget)+' · '+(missed?'Limit exceeded':'Within limit')+
      ' · Longest streaks: '+runs.map((r,i)=>names[i]+' '+int(controls[i].longest)).join(' / ');
    $('outcome').classList.toggle('over',missed);
  }
  function plan(k){
    const max=Math.max(...runs.map(r=>r.n));
    allowance=Math.max(0,Math.min(max,Math.round(k)));
    $('streakLimit').max=max;
    $('streakLimit').value=allowance;
    const target=needed(allowance), start=Math.max(0,Math.min(max-12,allowance-6));
    const scale=Math.max(1,needed(start));
    const bars=$('budgets');
    bars.replaceChildren();
    bars.classList.toggle("wide",start+12>99);
    for(let j=start;j<=Math.min(max,start+12);j++){
      const item=document.createElement('button'), bar=document.createElement('i');
      item.title=j+' consecutive misses · '+ms(needed(j));
      item.setAttribute('aria-label',item.title);
      item.setAttribute('aria-pressed',String(j===allowance));
      bar.style.height=(needed(j)/scale*73)+'%';
      item.append(bar,String(j));
      item.onclick=()=>{
        plan(j);
        bars.querySelector('[aria-pressed="true"]').focus({preventScroll:true});
      };
      bars.append(item);
    }
    $('solution').textContent=ms(target);
    $('under').disabled=target===0;
    if(target){
      const i=frontiers.findIndex(values=>values[allowance]===target);
      const {start,length}=latency.raster(runs[i],target-1,1);
      $('limiting').textContent='At '+ms(target-1)+', '+names[i]+' misses '+int(length)+
        ' in a row starting at #'+int(start+1)+'.';
    }else{
      $('limiting').textContent='Both runs already fit this allowance at zero milliseconds.';
    }
    reportStreaks();
  }

  function choosePair(i){
    const keep=budget;
    activePair=i;
    runs.forEach((_,j)=>{
      tokens[j]++;
      loaded[j]=false;
      runs[j]=latency.read(pairs[i][j]);
      frontiers[j]=latency.streakBudgets(runs[j]);
    });
    rescale(true);
    if(keep>limit)applyBudget(keep);
    plan(allowance);
  }
  const pairBars=pairs.map((pair,i)=>{
    const button=document.createElement('button'), tag=document.createElement('span');
    const value=document.createElement('b'), bar=document.createElement('i');
    bar.setAttribute('aria-hidden','true');
    tag.textContent=i?'Pair '+i:'First';
    button.append(tag,bar,value);
    button.onclick=()=>choosePair(i);
    $('pairs').append(button);
    return {button,bar,value};
  });
  function showPairs(){
    const lengths=pairs.map(pair=>latency.burstStats(pair[1].samples.values,budget).longest);
    const max=Math.max(1,...lengths);
    const own=loaded.some(Boolean);
    pairBars.forEach(({button,value,bar},i)=>{
      value.textContent=int(lengths[i]);
      bar.style.height=String(40*lengths[i]/max)+'px';
      button.setAttribute('aria-pressed',String(!own&&i===activePair));
      button.setAttribute('aria-label',(i?'Pair '+i:'Original pair')+', longest streak with 24 clients: '+lengths[i]);
    });
    $('pairNote').textContent=own?
      'Local input active. Choosing a published pair replaces both runs.':
      (activePair?'Pair '+activePair:'Original pair')+' · '+(activePair&&activePair%2===0?'B ran first':'A ran first')+
      ' · A has 4 clients and B has 24. Both used 1,000 requests.';
  }

  const orderRows=[];
  for(const name of names){
    const record=document.createElement('dl');
    const fields=['Misses','Longest streak','Possible range','Share of orders','Bursts','Few bursts','Same burst count'].map(label=>{
      const block=document.createElement('div'), dt=document.createElement('dt'), dd=document.createElement('dd');
      dt.textContent=label;
      block.append(dt,dd);
      record.append(block);
      return dd;
    });
    const row=document.createElement('div'), id=document.createElement('strong');
    row.className='orderRow';
    id.textContent=name;
    row.append(id,record);
    $('orderStats').append(row);
    orderRows.push(fields);
  }
  let orderReport=[];
  function compareOrder(){
    $('orderSlider').max=limit;
    $('orderSlider').value=budget;
    $('orderSlider').setAttribute('aria-valuetext',ms(budget));
    $('orderTime').textContent=ms(budget);
    $('orderReset').disabled=limit<10000;
    showPairs();
    orderReport=runs.map((run,i)=>{
      const m=run.n-latency.within(run,budget), longest=controls[i].longest;
      const stats=latency.orderReference(run.n,m,longest);
      const {count:bursts}=latency.burstStats(run.samples,budget);
      const tails=latency.burstReference(run.n,m,bursts,longest);
      const [misses,observed,range,share,blocks,few,fixed]=orderRows[i];
      blocks.textContent=int(bursts);
      few.textContent=tails.few_bursts?latency.orderPercent(tails.few_bursts):'Over 4,096';
      fixed.textContent=tails.fixed_bursts?latency.orderPercent(tails.fixed_bursts):'Over 4,096';
      misses.textContent=int(m)+' / '+int(run.n);
      observed.textContent=int(longest);
      range.textContent=stats.minimum===stats.maximum?int(m):int(stats.minimum)+'–'+int(m);
      share.textContent=stats.reference?latency.orderPercent(stats.reference):'Over 4,096';
      return {run:names[i],deadline_us:budget,n:run.n,misses:m,longest,
              first_start:controls[i].first,...stats,bursts,...tails,
              pair:loaded.some(Boolean)?null:activePair};
    });
    $('orderNote').textContent=(orderReport.some(r=>!r.reference)?
      'Exact shares are available up to 4,096 requests per run. Larger runs still show their possible range.':
      'The export includes the exact numerator and denominator for each run.');
  }
  $('orderSlider').oninput=()=>update($('orderSlider').valueAsNumber);
  $('orderReset').onclick=()=>update(10000);
  $('orderDownload').onclick=()=>{
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([JSON.stringify(orderReport,null,2)+'\n'],{type:'application/json'}));
    a.download='order-'+budget+'us.json';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1500);
  };
  function update(us, reset=false) {
    $('error').textContent='';
    budget = Math.min(limit, Math.max(0, Math.round(us)));
    $('budget').value = budget;
    $('budget').setAttribute('aria-valuetext', ms(budget));
    $('ms').value = budget/1000;
    $('fill').style.width = budget/limit*100+'%';
    $('cursor').style.left = budget/limit*100+'%';
    const below = [];
    for (const [id, direction] of [['prevSample',-1],['nextSample',1]]) {
      const t=latency.adjacent(runs,budget,direction);
      $(id).disabled=t===null;
      $(id).title=t===null ? 'End of recording' : 'Go to '+ms(t);
    }
    const late = runs.map((run,i) => {
      const count = latency.within(run, budget);
      $('dot'+i).style.left = budget/limit*100+'%';
      const height=latency.height(count,run.n,floor);
      $('dot'+i).hidden=height===null;
      if(height===null) below.push(names[i]);
      else $('dot'+i).style.bottom=height*100+'%';
      controls[i].within.textContent = pct(count,run.n);
      $('live'+i).textContent=controls[i].within.textContent;
      lanes[i](reset);
      controls[i].over.textContent = int(run.n-count)+' / '+int(run.n);
      return int(run.n-count);
    });
    reportStreaks();
    compareOrder();
    $('scaleInfo').textContent = below.length ? below.join(' + ')+' below '+floor+'%' :
      'Vertical range '+floor+'–100%';
    $('summary').textContent = 'Misses at ' + ms(budget) + '     A ' + late[0] + '   /   B ' + late[1];
  }

  function measureGap(){
    const gap=latency.widestGap(runs);
    const digits=gap.pp<.01?gap.pp.toPrecision(2):String(Number(gap.pp.toFixed(2)));
    $('widest').disabled=gap.pp===0;
    $('gapReading').textContent=gap.pp===0 ? 'Both traces have identical completion fractions at every deadline.' :
      'At '+ms(gap.us)+', A finishes '+int(gap.countA)+' of '+int(runs[0].n)+
      ' and B finishes '+int(gap.countB)+' of '+int(runs[1].n)+'. Gap of '+digits+' percentage points.';
    $('widest').onclick=()=>{
      floor=0;
      $('full').checked=gap.us>limit || $('full').checked;
      rescale();
      applyBudget(gap.us);
      $('budget').focus({preventScroll:true});
    };
  }
  function rescale(reset=false) {
    if(reset===true)measureGap();
    const peak = Math.max(...runs.map(r => $('full').checked ? r.max : r.p95));
    const scale = Math.pow(10, Math.floor(Math.log10(Math.max(1, peak))));
    const increment = Math.max(5, scale/2);
    limit = Math.max(5, Math.ceil(peak/increment)*increment);
    $('budget').max = limit;
    $('ms').max = limit/1000;
    $('axis').replaceChildren();
    for (let i=0;i<=5;i++) {
      const tick=document.createElement('span');
      tick.textContent = Number((limit*i/5000).toFixed(3)) + (i===5 ? ' ms' : '');
      tick.style.left = (i*20)+'%';
      $('axis').append(tick);
    }
    document.querySelectorAll('.ticks span').forEach((tick,i)=>{
      tick.textContent=(100-i*(100-floor)/4)+'%';
    });
    document.querySelectorAll('[data-floor]').forEach(btn=>{
      btn.setAttribute('aria-pressed',String(Number(btn.dataset.floor)===floor));
    });
    // The first visible step crosses the floor at an observed time.
    // Sample the remaining staircase at up to 1,001 screen coordinates.
    runs.forEach((run,i) => {
      const edge = floor ? run.sorted[Math.ceil(run.n*floor/100)-1] : 0;
      let path = '';
      if (edge <= limit) {
        const start=1000*edge/limit;
        let previous=latency.within(run,edge);
        const y=n=>(300*(1-latency.height(n,run.n,floor))).toFixed(3);
        path='M'+start+' 300V'+y(previous);
        for (let x=Math.floor(start)+1;x<=1000;x++) {
          const n = latency.within(run, limit*x/1000);
          if (n>previous) path += 'H'+x+'V'+y(n);
          previous=n;
        }
        path+='H1000';
      }
      $('curve'+i).setAttribute('d',path);
      controls[i].title.textContent = names[i]+'  /  '+run.clients+' client'+(run.clients===1?'':'s');
      $('legend'+i).textContent = controls[i].title.textContent;
      controls[i].info.textContent = (loaded[i] ? 'Local file' : 'Recorded') + '  '+int(run.bytes)+' B';
      for (const key of ['p50','p95','p99']) controls[i][key].textContent=ms(run[key]);
    });
    $('warning').textContent = runs[0].bytes !== runs[1].bytes ?
      'Payload sizes differ. Consider matching the response sizes before comparing runs.' : '';
    update(budget,reset===true);
  }

  function addRow(i) {
    const root=$('run'+i);
    const heading=document.createElement('h3');
    const title=document.createElement('span'), info=document.createElement('small');
    heading.append(title,info);
    root.append(heading);
    const refs={title,info};
    const columns={within:'Within budget',over:'Over budget',p50:'Median',p95:'p95',p99:'p99'};
    for (const [key,label] of Object.entries(columns)) {
      const block=document.createElement('div'), caption=document.createElement('small');
      caption.textContent=label;
      refs[key]=document.createElement('span');
      block.append(caption,refs[key]);
      root.append(block);
    }
    const file=document.createElement('input');
    file.type='file'; file.accept='.json,application/json'; file.hidden=true;
    file.setAttribute('aria-label','Recording '+names[i]+' JSON');
    const button=document.createElement('button');
    button.textContent='Load '+names[i];
    button.addEventListener('click', () => file.click());
    file.addEventListener('change', async () => {
      const input=file.files[0];
      if (!input) return;
      file.value='';
      const token=++tokens[i];
      try {
        if (input.size > 4194304) throw new Error();
        const run=latency.read(JSON.parse(await input.text()));
        if (token !== tokens[i]) return;
        runs[i]=run;
        frontiers[i]=latency.streakBudgets(run);
        loaded[i]=true;
        $('error').textContent='';
        rescale(true);
        plan(allowance);
      } catch {
        if (token === tokens[i]) $('error').textContent='Run '+names[i]+' unchanged. Choose a valid --samples JSON file up to 4 MiB.';
      }
    });
    root.append(button,file);
    controls.push(refs);
  }
  $('budget').addEventListener('input', e => update(Number(e.target.value)));
  $('ms').addEventListener('change', e => {
    const n=e.target.valueAsNumber;
    if (Number.isFinite(n) && n>=0 && n*1000<=limit) update(n*1000);
    else {
      update(budget);
      $('error').textContent='Enter a time from 0 to '+ms(limit)+' on the current scale.';
      return;
    }
    $('error').textContent='';
  });
  $('full').addEventListener('change',rescale);
  function applyBudget(us){
    if(us>limit){$('full').checked=true;rescale()}
    update(us);
  }
  for (const option of document.querySelectorAll('[data-floor]')) {
    option.onclick=()=>{
      floor=Number(option.dataset.floor);
      if(floor) $('full').checked=true;
      rescale();
    };
  }
  for (const [id,direction] of [['prevSample',-1],['nextSample',1]]) {
    $(id).onclick=()=>{
      const t=latency.adjacent(runs,budget,direction);
      if(t!==null) applyBudget(t);
    };
  }
  for(const option of document.querySelectorAll('[data-cover]')){
    option.onclick=()=>applyBudget(latency.cover(runs,option.dataset.cover));
  }
  $('streakLimit').onchange=e=>plan(Number.isSafeInteger(e.target.valueAsNumber)?e.target.valueAsNumber:allowance);
  $('useLimit').onclick=()=>applyBudget(needed(allowance));
  $('under').onclick=()=>{
    const us=needed(allowance);
    if(!us)return;
    applyBudget(us-1);
    const i=frontiers.findIndex(values=>values[allowance]===us);
    $('lane'+i).querySelector('button').click();
  };
  function point(e) {
    const r=$('plot').getBoundingClientRect();
    update((e.clientX-r.left)/r.width*limit);
  }
  $('plot').addEventListener('pointerdown',e=>{
    if (e.button !== 0) return;
    $('plot').setPointerCapture(e.pointerId);
    point(e);
  });
  $('plot').addEventListener('pointermove',e=>{
    if ($('plot').hasPointerCapture(e.pointerId)) point(e);
  });
  $('reset').addEventListener('click',()=>{
    floor=0;
    $('full').checked=false;
    budget=10000;
    allowance=3;
    choosePair(0);
  });
  $('export').addEventListener('click',()=>{
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([latency.csv(runs,budget)], {type:'text/csv;charset=utf-8'}));
    a.download = 'boundary-'+budget+'us.csv';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  });
  runs.forEach((_,i)=>addRow(i));
  const params=new URLSearchParams(location.search);
  const initial=latency.settings(params);
  floor=initial.floor;
  budget=initial.us;
  $('full').checked=initial.full;
  measureGap();
  rescale();
  // The chosen budget may exceed the default scale of the fixed recordings.
  if(initial.us>limit)applyBudget(initial.us);
  plan(initial.streak);
})();
