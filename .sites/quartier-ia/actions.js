function actions(el,apply,focus,reset,choose){
  const launch=el('launch'),panel=el('ai-panel'),note=el('note'),log=el('log'),progress=el('progress');
  const get=id=>JSON.parse(el(id).textContent);
  const patches=new Map(),session={radius:250,source:'Panoramax IGN · Etalab 2.0',rows:[]};
  let worker,started,timer,spent=0,state='initial',index=0,poses=[],count=0,confirmed=[];
  const seconds=()=>Math.floor((spent+(started?performance.now()-started:0))/1000);
  const fmt=t=>Math.floor(t/60)+' min '+String(t%60).padStart(2,'0')+' s';
  const tick=()=>{el('elapsed').textContent=fmt(seconds())};
  function show(hide){panel.hidden=hide;el('show-ai').setAttribute('aria-expanded',!hide)}
  el('show-ai').onclick=()=>show(!panel.hidden);
  el('hide-ai').onclick=()=>show(true);
  el('back').onclick=()=>{choose(1);show(true)};
  el('gate').onclick=()=>{choose(4);show(true)};
  function download(name,raw,type){
    const a=document.createElement('a');a.download=name;
    const url=URL.createObjectURL(new Blob([raw],{type}));a.href=url;a.click();
    setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  el('save').onclick=()=>download('Observations-250m.json',JSON.stringify({...session,seconds:seconds(),accepted:confirmed},null,2),'application/json');
  el('ifc').onclick=()=>{el('ifc').disabled=true;worker.postMessage({task:'ifc'})};
  el('look').onclick=()=>{if(poses.length){focus(poses[index++%poses.length]);show(true)}};
  let dirty=false,lastUpdate=0;
  function refreshMesh(force=false){
    if(!dirty||(!force&&performance.now()-lastUpdate<22000))return;
    dirty=false;lastUpdate=performance.now();
    const packets=[...patches.values()];
    confirmed=packets.flatMap(p=>p.delta.accepted);poses=packets.flatMap(p=>p.focus);
    const add=packets.flatMap(p=>p.delta.add),remove=packets.flatMap(p=>p.delta.remove);
    if(confirmed.length)apply({add,remove,accepted:confirmed});
    el('ifc').hidden=el('look').hidden=!confirmed.length;
  }
  el('show-diag').onclick=()=>el('diag').showModal();
  el('dismiss').onclick=()=>el('diag').close();
  function rearStats(){
    const a=session.rows.filter(r=>r.rear>=0),added=confirmed.filter(o=>o.rear>=0);
    const pairs=a.filter(r=>r.pairs.some(p=>p.reason==='ok')).length;
    const label=session.plan
      ? 'Arrière · '+session.plan.rearTotal+' / 9 sections avec vue, dont '+session.plan.rearPairs+' avec paire. '+a.length+' traitées · '+pairs+' avec recalage · '+added.length+' baies en 3D.'
      : 'Deux murs · 9 sections. Aucune nouvelle baie vérifiée à l’arrière.';
    el('rear-summary').textContent=label;
    el('rear-detail').textContent=label+' Les nouvelles baies en 3D sont tracées en orange. Une porte détectée ne confirme pas une traversée.';
    for(let i=0;i<2;i++){
      const group=el('overlay-'+i);
      group.replaceChildren();
      for(const o of added.filter(e=>e.rear===i)){
        const l=(o.wall.width-o.width)*.5+o.cx,r=l+o.width,base=o.cy-o.height*.5,h=base+o.height-(o.rise||0);
        const path=document.createElementNS('http://www.w3.org/2000/svg','path');
        const head=o.rise?'A'+o.width*.5+' '+o.rise+' 0 0 0 '+r+' '+h:'H'+r;
        path.setAttribute('d','M'+l+' '+base+'V'+h+head+'V'+base+'Z');
        group.appendChild(path);
      }
    }
  }
  function stats(){
    rearStats();
    const a=session.rows,vs=a.flatMap(o=>o.views);
    const failed=vs.filter(v=>v.state==='download').length;
    const portals=confirmed.filter(o=>o.role==='portal').length,arched=confirmed.filter(o=>o.rise>0).length;
    log.textContent=(session.plan?session.plan.photos+' clichés éligibles · '+session.plan.buildings+' volumes ciblés · '+session.plan.failed+' secteurs incomplets\n':'')+
      a.length+' sections terminées · '+new Set(vs.filter(v=>v.state==='aligned').map(v=>v.id)).size+' clichés recalés\n'+
      confirmed.length+' nouvelles baies en 3D · '+arched+' cintrées · '+portals+' portes possibles'+
      (failed?'\n'+failed+' téléchargements échoués':'')+
      (a.some(r=>r.geometryError)?'\nDes découpes sont à vérifier dans le rapport.':'');
  }
  function stop(s,msg){
    if(started)spent+=performance.now()-started;
    started=0;state=s;clearInterval(timer);tick();
    el('eta').textContent='';el('save').disabled=false;
    const resume=s==='paused';
    launch.textContent=resume?'Reprendre l’analyse':'Nouvelle analyse';launch.disabled=false;
    refreshMesh(true);stats();note.textContent=msg;session.status=msg;
  }
  function begin(){
    state='active';started=performance.now();tick();timer=setInterval(tick,1000);launch.disabled=false;launch.textContent='Pause après cette section';
  }
  function receive({data:m}){
    if(m.step==='search')note.textContent='Catalogue · secteur '+m.done+' / '+m.total;
    if(m.step==='plan'){
      session.plan=m;stats();progress.hidden=!m.total;progress.max=m.total||1;progress.value=0;
      note.textContent=m.total+' sections de façade à traiter';launch.disabled=false;
    }
    if(m.step==='view'){
      count=m.count;
      if(state!=='pausing')note.textContent='Section '+m.wall+' / '+m.total+' · projection '+count+' / '+session.plan.projections;
    }
    if(m.step==='delta'){patches.set(m.id,m);dirty=true}
    if(m.step==='wall'){
      session.rows.push(m.row);progress.value=m.done;
      if(count>=8)el('eta').textContent='Reste ≈ '+fmt(Math.round((session.plan.projections-count)*seconds()/count));
      refreshMesh();stats();
    }
    if(m.step==='notice')session.warning=m.message;
    if(m.step==='paused'){stop('paused',session.warning||'Pause. Résultats partiels conservés.');session.warning=''}
    if(m.step==='done'){
      refreshMesh(true);
      const n=confirmed.length;
      stop('done',n?n+' ajouts sur '+patches.size+' bâtiments. Profondeurs et profils estimés.':
        !session.plan.photos?'Aucun cliché éligible dans le catalogue consulté.':
        !session.plan.total?'Aucune façade visible depuis les clichés éligibles.':
        'Aucune nouvelle découpe compatible avec les contrôles. Voir le rapport.');
    }
    if(m.step==='ifc'){el('ifc').disabled=false;download('Batiments-analyses-250m.ifc',m.text,'application/octet-stream')}
    if(m.step==='error'){
      if(m.action==='ifc'){el('ifc').disabled=false;note.textContent=m.message;return}
      stop('error','Analyse interrompue. '+m.message+' Vérifie la connexion et les autorisations du navigateur.');
    }
  }
  launch.onclick=()=>{
    if(state==='active'){
      state='pausing';launch.disabled=true;note.textContent='Fin de la section en cours…';worker.postMessage({task:'pause'});return;
    }
    if(state==='paused'){begin();note.textContent='Reprise…';worker.postMessage({task:'resume'});return}
    if(confirmed.length&&!window.confirm('Relancer remplacera les résultats de la session. Continuer ?'))return;
    worker?.terminate();patches.clear();session.rows=[];session.plan=null;session.status='';session.warning='';spent=0;index=0;count=0;poses=[];confirmed=[];lastUpdate=0;
    el('save').disabled=true;el('ifc').hidden=el('look').hidden=true;el('ifc').disabled=false;progress.hidden=true;log.textContent='';dirty=false;rearStats();reset();begin();
    launch.disabled=true;note.textContent='Lecture du terrain et du catalogue…';
    try{
      const url=URL.createObjectURL(new Blob([el('ai-code').textContent],{type:'text/javascript'}));
      try{worker=new Worker(url)}finally{URL.revokeObjectURL(url)}
      worker.onerror=e=>stop('error','Calcul indisponible. '+(e.message||'Worker local bloqué.'));
      worker.onmessage=receive;
      worker.postMessage({task:'start',input:get('ai-input')});
    }catch(e){stop('error','Démarrage impossible. '+e.message)}
  };
}