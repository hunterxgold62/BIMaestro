function campusApp(T,site,saved,origin,analyse,model,attachWing,toIfc){
  const el=id=>document.getElementById(id+'9'),click=(id,fn)=>el(id).onclick=fn;
  let study=saved,view,mode=true,open=true,doors=true,live,context,framed=false,treeRef,treeVisible;
  const tick=performance.now(),seconds=()=>((performance.now()-tick)/1e3).toFixed(1).replace('.',',')+' s';
  const notice=text=>{el('detail').textContent=text};
  function show(next){
    mode=next;
    el('grille').disabled=!next||!study.gate.present;
    el('grille').setAttribute('aria-pressed',String(next&&study.gate.present&&doors));
    live?.show(next);
    el('base').setAttribute('aria-pressed',String(!next));
    el('photo').setAttribute('aria-pressed',String(next));
    el('summary').textContent=next?study.cuts.length+' baies · '+(study.gate.present?(doors?'grille estimée':'grille masquée'):'porche'):'0 baie · porche LiDAR';
    notice(next?'Essai local sur une seule aile · Profondeurs estimées'+(view==='zone'?'':' · Arbres masqués'):'Enveloppe V8 issue du calcul local à 100 m');
  }
  function frameShot(target){
    if(!live||!context)return;
    view=target;
    const {r,frame,host}=context,cam=host.camera;
    const wide=view==='zone',near=view==='porch';
    if(treeRef!==r.trees){treeRef=r.trees;treeVisible=!!treeRef?.visible}
    if(treeRef)treeRef.visible=wide&&treeVisible;
    const fov=2*Math.tan(cam.fov*Math.PI/360);
    const aim=wide?new T.Vector3(0,(r.center-r.alt+6)/.3048+r.group.position.y,0):
      near?live.toWorld(study.W/2+site.shell.facadeEvidence.estimatedAccess.cx,3.0,-.55):live.toWorld(study.W*.50,3.93,0);
    const direction=wide?new T.Vector3(-.44,.86,1):live.outward.clone().addScaledVector(live.right,near?-.32:.085);
    if(!wide)direction.y=near?-.07:.025;
    const span=wide?125:near?8.7:Math.max(11.9,study.W*1.14/Math.max(.5,cam.aspect));
    const off=direction.normalize().multiplyScalar(span/.3048/fov);
    frame(aim.clone().add(off),aim);
    for(const id of ['front','porch','zone'])el(id).setAttribute('aria-pressed',String(view===id));
    show(mode);
  }
  function receive(r,phase,host,frame){
    if(!r)return;
    if(!framed)el('progress').textContent='Site en cours · '+(r.volumes||0)+' volumes · '+(r.roofs||0)+' toitures · '+seconds();
    const mesh=r.neighbors;
    if(!mesh||!mesh.userData.mv9||!r.cloudPoints||phase==='volumes')return false;
    if(context?.r.neighbors===mesh)return true;
    try{
      const fresh=attachWing(T,mesh,origin,study,study,mesh.userData.mv9);
      live?.remove();live=fresh;
      if(!doors)toggleDoors(false);
      context={r,host,frame};show(mode);
      if(!framed){
        framed=true;el('wait').hidden=true;el('mv').hidden=false;
        frameShot('front');notice('Une photo fournie · Profondeurs estimées · Arbres masqués · Ouvert en '+seconds());
      }else if(view!=='zone'&&r.trees)r.trees.visible=false;
      return true;
    }catch(error){el('progress').textContent='Aperçu fixe · '+error.message}
  }
  function toggleDoors(visible){
    doors=visible;
    live.install(doors?study.boxes:study.boxes.filter(b=>!/portail|Remplissage estimé/.test(b.type)));
    show(true);
  }
  click('grille',()=>toggleDoors(!doors));
  function reset(next){
    doors=true;
    live.install(next.boxes);study=next;
    show(true);frameShot('front');
  }
  click('base',()=>show(false));click('photo',()=>show(true));
  for(const id of ['front','porch','zone'])click(id,()=>frameShot(id));
  click('fold',()=>{open=!open;el('mv').dataset.collapse=String(!open);el('fold').textContent=open?'−':'+'});
  click('initial',()=>reset(saved));
  click('save',()=>{
    const blob=new Blob([toIfc(study.boxes,study.triangles)],{type:'application/x-step'});
    const a=document.createElement('a');a.download='Entree-essai.ifc';a.href=URL.createObjectURL(blob);
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);
  });
  const control=el('picture');
  control.onchange=async()=>{
    const file=control.files[0];if(!file)return;
    control.disabled=true;notice('Lecture de la photo en local…');
    try{
      const start=performance.now(),img=await createImageBitmap(file);
      const canvas=document.createElement('canvas'),s=Math.min(1,2200/img.width,1800/img.height);
      const w=canvas.width=Math.floor(img.width*s),h=canvas.height=Math.floor(img.height*s);
      const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0,w,h);img.close();
      const p=ctx.getImageData(0,0,w,h).data,rgb=new Uint8Array(w*h*3);
      for(let i=0;i<w*h;i++)for(let k=0;k<3;k++)rgb[i*3+k]=p[i*4+k];
      const obs=analyse(rgb,w,h,site.shell.facadeEvidence.estimatedAccess);
      if(!obs.ok)throw Error(obs.reason);
      const next=model(site,obs);if(!next.cuts.length)throw Error('Aucune baie défendable');
      reset(next);
      notice(next.cuts.length+' baies retenues en '+Math.round(performance.now()-start)+' ms · Profondeurs estimées');
    }catch(e){notice('Vue refusée · '+e.message+' · Résultat précédent conservé')}
    finally{control.disabled=false;control.value=''}
  };
  setTimeout(()=>{if(!framed)el('progress').textContent='La 3D tarde à démarrer. Les deux rendus fixes restent disponibles.'},65000);
  return receive;
}