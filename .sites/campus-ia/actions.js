function actions(el,apply,focus,reset,compare){
function proofView(data){
 const T=window.ensembleThree,host=el('inspect-3d');
 const renderer=new T.WebGLRenderer({antialias:true});
 renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));
 const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.1,220);
 scene.background=new T.Color('#dfe7ea');
 scene.add(new T.HemisphereLight(0xf6fcff,0xded7ce,2.24));
 const light=new T.DirectionalLight(0xffefd4,2.15);
 light.position.set(.66,.95,.8);scene.add(light);
 for(const [color,points] of data.parts){
   if(!points.length)continue;
   const g=new T.BufferGeometry();
   g.setAttribute('position',new T.BufferAttribute(Float32Array.from(points),3));
   g.computeVertexNormals();
   const mesh=new T.Mesh(g,new T.MeshLambertMaterial({color:'#'+color,side:T.DoubleSide}));
   scene.add(mesh);
 }
 const orbit=new T.OrbitControls(camera,renderer.domElement);
 orbit.target.fromArray(data.target);camera.position.fromArray(data.dir).normalize().multiplyScalar(68).add(orbit.target);
 camera.lookAt(orbit.target);
 function draw(){renderer.render(scene,camera)}
 orbit.addEventListener('change',draw);orbit.update();
 host.replaceChildren(renderer.domElement);
 function size(){
   const w=Math.max(host.clientWidth,1),h=Math.max(host.clientHeight,1),ratio=w/h;
   const span=data.span*.5*Math.max(1,.74/ratio);
   Object.assign(camera,{top:span,bottom:-span,left:-span*ratio,right:span*ratio});
   camera.updateProjectionMatrix();renderer.setSize(w,h,false);draw();
 }
 const observer=new ResizeObserver(size);observer.observe(host);size();
 return ()=>{observer.disconnect();orbit.dispose();scene.traverse(o=>{if(o.isMesh){o.geometry.dispose();o.material.dispose()}});
   renderer.dispose();renderer.forceContextLoss();host.replaceChildren()};
}
  const testView=el('test-view'),host=el('inspect-3d'),legend=el('key');
  let stopModel;
  function clean(){stopModel?.();stopModel=null;host.hidden=true;legend.hidden=false;testView.hidden=true;testView.onclick=null}
  const launch=el('launch'),panel=el('ai-panel'),diag=el('diag'),note=el('note'),log=el('log');
  const get=id=>JSON.parse(el(id).textContent);
  let worker=null,dialogWorker=null,started=0,timer,rows=[],report,idx=0,sceneFocus=[];
  const time=()=>Math.floor((performance.now()-started)/1000);
  const duration=()=>Math.floor(time()/60)+' min '+String(time()%60).padStart(2,'0')+' s';
  const tally=()=>rows.flatMap(r=>r.confirmed).length;
  function make(){
    const url=URL.createObjectURL(new Blob([el('ai-code').textContent],{type:'text/javascript'}));
    try{return new Worker(url)}finally{URL.revokeObjectURL(url)}
  }
  const clock=()=>{el('elapsed').textContent=duration()};
  function finish(msg){
    worker?.terminate();worker=null;clearInterval(timer);clock();launch.textContent='Relancer Panoramax';
    el('area').disabled=false;note.textContent=msg;
    report.seconds=time();report.status=msg;report.rows=rows;
    el('save').disabled=false;
  }
  function stats(){
    const views=rows.flatMap(r=>r.views);
    log.textContent=rows.length+' pans terminés · '+views.filter(v=>v.state==='aligned').length+' projections recalées · '+
      views.reduce((n,v)=>n+v.items.length,0)+' candidats sur les images · '+tally()+' accords après contrôle'+
      (views.some(v=>v.state==='download')?' · '+views.filter(v=>v.state==='download').length+' téléchargements échoués':'');
  }
  el('save').onclick=()=>{
    const a=document.createElement('a');a.download='Campus-IA-observations.json';
    a.href=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  };
  el('look').onclick=()=>{if(sceneFocus.length)focus(sceneFocus[idx++%sceneFocus.length])};
  launch.onclick=()=>{
    if(worker){finish('Arrêt demandé. Le rapport conserve les pans terminés.');return}
    const radius=+el('area').value;
    rows=[];sceneFocus=[];idx=0;report={radius,source:'Panoramax IGN · Etalab 2.0',depthEstimateM:.17};
    el('save').disabled=true;el('area').disabled=true;el('look').hidden=true;
    started=performance.now();clock();timer=setInterval(clock,1000);
    note.textContent='Préparation du terrain et de la recherche…';log.textContent='';
    launch.textContent='Arrêter';reset();
    try{
      const current=worker=make();
      current.onerror=e=>{if(worker===current)finish('Calcul interrompu. '+(e.message||'Vérifie la prise en charge des workers locaux.'))};
      current.onmessage=({data:m})=>{
        if(worker!==current)return;
        if(m.step==='search')note.textContent='Recherche Panoramax · secteur '+m.done+' / '+m.total;
        if(m.step==='plan'){
          report.plan=m;
          note.textContent=m.photos+' vues éligibles · '+m.total+' pans à examiner · '+m.failed+' secteurs incomplets';
        }
        if(m.step==='view')note.textContent='Pan '+m.wall+' / '+m.total+' · projection '+m.count+' · '+m.n+' candidats sur cette vue';
        if(m.step==='wall'){rows.push(m.row);stats()}
        if(m.step==='error')finish('Analyse interrompue. '+m.message+' Vérifie la connexion et les autorisations du navigateur.');
        if(m.step==='done'){
          report.accepted=m.result.accepted;
          stats();sceneFocus=m.focus;
          const n=m.result.accepted.length;
          if(n){
            apply(m.result);el('look').hidden=false;
            finish(n+' nouvelles baies en 3D dans Photos · profondeur estimée de 17 cm.');el('look').onclick();
          }else if(!report.plan.photos)finish('Aucune vue éligible dans le catalogue consulté. Maquette inchangée.');
          else if(!rows.length)finish('Vues disponibles, aucun pan visible compatible avec les caméras. Maquette inchangée.');
          else finish(tally()?'Les propositions concernent des zones protégées ou sont incompatibles avec la coque.':'Aucune baie suffisamment confirmée sur deux vues. Maquette inchangée.');
        }
      };
      current.postMessage({task:'campus',data:{...get('ai-input'),radius}});
    }catch(e){finish('Démarrage impossible. '+e.message)}
  };
  function endTest(){dialogWorker?.terminate();dialogWorker=null}
  diag.onclose=()=>{endTest();clean()};
  el('dismiss').onclick=()=>diag.close();
  function example(task){
    endTest();clean();
    const paris=task==='paris',text=el('result'),layer=el('boxes'),pic=el('testpic');
    layer.replaceChildren();text.textContent='Calcul en cours sur les images locales…';
    el('title-test').textContent=paris?'Entrée de cour · Paris':'Croix-Rousse · Lyon';
    el('credit').textContent=paris?'Cliché fourni · Détection sur une image. Référence issue du relevé précédent. Aucun changement de la maquette.':'Deux panoramas IGN · Grand Lyon · 29 novembre 2022 · Etalab 2.0. Contrôle limité aux quatre rangées supérieures. La vue de fond est déjà redressée.';
    if(!diag.open)diag.showModal();
    try{
      const {reference,image,...input}=get('ai-'+task);
      pic.src='data:image/png;base64,'+image;
      const check=dialogWorker=make();
      check.onerror=e=>{text.textContent='Essai interrompu. '+(e.message||'Worker local indisponible.');endTest()};
      check.onmessage=({data:m})=>{
        if(check!==dialogWorker)return;
        if(m.step==='error'){text.textContent=m.message;endTest();return}
        if(m.step!=='test')return;
        const {hits,scope,matched,total,unmatched,outside}=compare(m.boxes,reference,!paris);
        text.textContent=matched+' / '+total+' cadres concordants · '+unmatched+' sans correspondance'+(outside?' · '+outside+' hors zone évaluée':'');
        layer.setAttribute('viewBox','0 0 '+m.W+' '+m.H);
        function mark([l,t,r,b],color,dash){
          const box=document.createElementNS('http://www.w3.org/2000/svg','rect');
          for(const [key,value] of Object.entries({x:l,y:t,width:r-l,height:b-t,stroke:color,fill:'none','stroke-width':dash?1.6:2.5,'vector-effect':'non-scaling-stroke','stroke-dasharray':dash?'6 4':'none'}))box.setAttribute(key,value);
          layer.append(box);
        }
        reference.forEach(v=>mark(v,'white',true));
        if(m.model){
          const observed=m.row.confirmed.filter((q,i)=>hits.includes(i)&&q.method.includes('AI')).length;
          const original=text.textContent+' · dont '+observed+' avec détection IA directe';
          text.textContent=original;
          testView.hidden=false;testView.textContent='Voir le relief 3D';
          testView.onclick=()=>{
            if(!host.hidden){
              host.hidden=true;legend.hidden=false;testView.textContent='Voir le relief 3D';text.textContent=original;
              return;
            }
            host.hidden=false;legend.hidden=true;
            try{
              stopModel??=proofView(m.model);
              text.textContent=m.model.count+' découpes sur le mur entier · profondeur et menuiseries estimées';
              testView.textContent='Voir les observations';
            }catch{clean();text.textContent=original+' · WebGL indisponible'}
          };
        }
        m.boxes.forEach((b,i)=>mark(b,!scope[i]?'#82ccff':hits.includes(i)?'#36ffc3':'#ffaf50',false));endTest();
      };
      check.postMessage({task,data:paris?{image,width:input.width}:input});
    }catch(e){text.textContent=e.message;endTest()}
  }
  el('gate-example').onclick=()=>example('paris');
  el('lyon-example').onclick=()=>example('lyon');
  el('show-ai').onclick=()=>{panel.hidden=!panel.hidden;el('show-ai').setAttribute('aria-expanded',!panel.hidden)};
  el('hide-ai').onclick=()=>el('show-ai').onclick();
}