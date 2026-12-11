(() => {
  const $ = id => document.getElementById(id);
  const names = ['A','B'];
  const runs = recordings.map(latency.read);
  const loaded = [false,false];
  const tokens = [0,0];
  const controls = [];
  let budget = 10000, limit;
  const int = n => n.toLocaleString('en-US');
  const ms = us => Number((us/1000).toFixed(4)) + ' ms';
  const pct = (n,total) => n && n < total && n/total >= .9995 ? '>99.9%' :
    n && n/total <= .0005 ? '<0.1%' : (100*n/total).toFixed(1) + '%';

  function update(us) {
    $('error').textContent='';
    budget = Math.min(limit, Math.max(0, Math.round(us)));
    $('budget').value = budget;
    $('budget').setAttribute('aria-valuetext', ms(budget));
    $('ms').value = budget/1000;
    $('cursor').style.left = budget/limit*100+'%';
    const late = runs.map((run,i) => {
      const count = latency.within(run, budget);
      $('dot'+i).style.left = budget/limit*100+'%';
      $('dot'+i).style.bottom = count/run.n*100+'%';
      controls[i].within.textContent = pct(count,run.n);
      controls[i].over.textContent = int(run.n-count)+' / '+int(run.n);
      return int(run.n-count);
    });
    $('summary').textContent = 'Over ' + ms(budget) + '  ·  A ' + late[0] + '   /   B ' + late[1];
  }

  function rescale() {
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
    // An empirical CDF sampled at 1,001 x coordinates. Counts use the original times.
    runs.forEach((run,i) => {
      let path = 'M0 300', previous = 0;
      for (let x=0;x<=1000;x++) {
        const n = latency.within(run, limit*x/1000);
        if (n !== previous) path += 'H'+x+'V'+(300-300*n/run.n).toFixed(3);
        previous=n;
      }
      $('curve'+i).setAttribute('d', path+'H1000');
      controls[i].title.textContent = names[i]+'  /  '+run.clients+' client'+(run.clients===1?'':'s');
      $('legend'+i).textContent = controls[i].title.textContent;
      controls[i].info.textContent = (loaded[i] ? 'Local file' : 'Recorded') + ' · '+int(run.bytes)+' B';
      for (const key of ['p50','p95','p99']) controls[i][key].textContent=ms(run[key]);
    });
    $('warning').textContent = runs[0].bytes !== runs[1].bytes ?
      'Payload sizes differ. Consider matching the response sizes before comparing runs.' : '';
    update(budget);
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
        loaded[i]=true;
        $('error').textContent='';
        rescale();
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
  for (const option of document.querySelectorAll('[data-cover]')) {
    option.addEventListener('click', () => {
      const target = latency.cover(runs,option.dataset.cover);
      if (target > limit) {
        $('full').checked=true;
        rescale();
      }
      update(target);
    });
  }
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
    runs.forEach((r,i)=>{ tokens[i]++; loaded[i]=false; runs[i]=latency.read(recordings[i]); });
    $('full').checked=false;
    $('error').textContent='';
    budget=10000;
    rescale();
  });
  $('export').addEventListener('click',()=>{
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([latency.csv(runs,budget)], {type:'text/csv;charset=utf-8'}));
    a.download = 'boundary-'+budget+'us.csv';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  });
  runs.forEach((_,i)=>addRow(i));
  rescale();
})();
