import React from 'react';
import {createRoot} from 'react-dom/client';
import {Vector3} from 'three';
import {streetView} from './manet.mjs';
import {requestShare} from './reader.mjs';
import '../../app/globals.css';
import {MepViewer} from '../../components/mep-viewer';
import './style.css';

const seconds=ms=>(ms/1000).toFixed(2).replace('.',',')+' s';
let start=performance.now();
const stats={};
let launch, latest, target, crossing, painted=false, active='Quartier', hiddenTrees;
const timing=document.createElement('section');
timing.id='site-time';
timing.innerHTML='<header><b>Site · 250 m</b><span>Archives locales</span></header>'+
  '<p id="step">Ouverture de la Halle…</p><div id="times"></div><p id="counts"></p>'+
  '<label id="infill" hidden><input type="checkbox" checked>Fenêtres indicatives</label>'+
  '<nav></nav><p id="cameraNote" hidden></p><footer><button id="restart">Recalculer</button><button id="png" disabled>PNG</button><button id="info">Données</button></footer>'+
  '<div id="source" hidden>Halle · Arts et Métiers, Paris 13ᵉ<br>IGN BD ORTHO, MNT et MNH sur 500 × 500 m. Nuage ponctuel sur les 150 m centraux. Emprises BD TOPO et hauteurs archivées.<br>Sans photos de rue. Les baies, les matériaux et les saillies peuvent être estimés. Les couches absentes restent indisponibles.</div>';
document.body.appendChild(timing);
const el=id=>timing.querySelector('#'+id);
if(__SITE_READER__){
  timing.hidden=true;
  timing.querySelector('header span').textContent='Lecture seule';
  el('step').textContent='Lecture du partage…';
  el('source').textContent='Calcul local sur la version partagée. Dans Terrain, activer les vues Panoramax pour cette session. Choisir 24 paires pour couvrir jusqu’à 250 m. Vérifier le repère du projet si le calcul ne démarre pas.';
}
el('restart').onclick=()=>location.reload();
el('info').onclick=()=>{el('source').hidden=!el('source').hidden};
el('png').onclick=async()=>{
  if(!latest?.host.capture)return;
  const suggestedName='Site-250m-'+active+'.png';
  try{
    const file=window.showSaveFilePicker?await window.showSaveFilePicker({suggestedName,types:[{description:'Image PNG',accept:{'image/png':['.png']}}]}):null;
    const blob=await latest.host.capture();
    if(file){const stream=await file.createWritable();await stream.write(blob);await stream.close()}
    else{
      const link=document.createElement('a');link.download=suggestedName;link.href=URL.createObjectURL(blob);
      link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    }
  }catch(error){if(error.name!=='AbortError')el('step').textContent=error.message}
};
function note(label,ms){
  if(label in stats)return;
  stats[label]=Math.round(ms);
  const line=document.createElement('div'), value=document.createElement('b');
  line.append(label,value);value.textContent=seconds(ms);el('times').append(line);
}
function wallScore(b){
  const p=b.architecture,fs=p.elements;
  return (p.courtCandidate?100:0)+(fs.some(f=>f.kind==='fronton')?200:0)+fs.filter(f=>f.rise).length;
}
function pointCamera(kind){
  if(!latest)return;
  const {result:r,host,frame}=latest;
  const {camera}=host,ft=.3048;
  const aim=new Vector3(0,0,0);
  let length=495,dir=new Vector3(-.25,1.15,1);
  if(kind==='Halle'||kind==='Maquette'){
    host.bounds.getCenter(aim);
    length=Math.max(host.bounds.getSize(new Vector3()).length()*ft*.84,48);
    dir.set(.45,.88,1);
  }else if(kind==='Rue Manet'||kind==='Îlot'){
    const {wall:w,ground}=streetView(r);
    const x=w.east-r.east,y=w.north-r.north;
    const street=kind==='Rue Manet';
    aim.set(r.a*x+r.b*y,(ground-r.alt+(street?8.7:11))/ft+r.group.position.y,r.b*x-r.a*y);
    const normal=new Vector3(r.a*w.uy-r.b*w.ux,0,r.b*w.uy+r.a*w.ux).normalize();
    const along=new Vector3(r.a*w.ux+r.b*w.uy,0,r.b*w.ux-r.a*w.uy).normalize();
    if(street){
      dir.copy(normal).multiplyScalar(9).addScaledVector(along,14);
      dir.y=-5;
      length=dir.length()*2*Math.tan(camera.fov*Math.PI/360);
    }else{
      dir.copy(normal).addScaledVector(along,-.40);dir.y=1.02;length=66;
    }
  }else if(kind==='Porche'||kind==='Traversée'){
    if(!crossing)return;
    const {wall:w,cx,ground,height}=crossing;
    const near=kind==='Traversée';
    const u=near?cx:cx*.41;
    const x=w.east-r.east+u*w.ux,y=w.north-r.north+u*w.uy;
    aim.set(r.a*x+r.b*y,(ground-r.alt+(near?1.85:height*.93))/ft+r.group.position.y,r.b*x-r.a*y);
    dir.set(r.a*w.uy-r.b*w.ux,0,r.b*w.uy+r.a*w.ux).normalize();
    dir.y=near?.02:.085;
    length=near?height*1.41:Math.max(height*2.7,w.width*.79);
  }else if(kind==='Façade'||kind==='Portail'){
    if(!target)return;
    const {w,b}=target,x=w.east-r.east,y=w.north-r.north;
    const q=kind==='Portail';
    aim.set(r.a*x+r.b*y,b.base+w.height*(q?.39:.57)/ft+r.group.position.y,r.b*x-r.a*y);
    const outward=new Vector3(r.a*w.uy-r.b*w.ux,0,r.b*w.uy+r.a*w.ux).normalize();
    const right=new Vector3(-outward.z,0,outward.x);
    length=q?Math.max(9,w.height*1.05):Math.max(19,w.height*1.83);
    dir.copy(outward).addScaledVector(right,q?.22:-.105);dir.y=q?.045:.11;
  }
  if(hiddenTrees){hiddenTrees.visible=true;hiddenTrees=undefined}
  if(kind!=='Quartier'&&kind!=='Halle'&&kind!=='Maquette'&&r.trees?.visible){
    hiddenTrees=r.trees;hiddenTrees.visible=false;
  }
  el('cameraNote').hidden=!hiddenTrees;
  el('cameraNote').textContent='Arbres masqués pour cette vue';
  if(crossing&&(kind==='Porche'||kind==='Traversée')){
    el('cameraNote').hidden=false;
    el('cameraNote').textContent='Passage estimé · '+[crossing.width,crossing.height].map(v=>v.toFixed(1).replace('.',',')).join(' × ')+' m\nSol sous les deux façades · '+crossing.front+' et '+crossing.back+' cellules LiDAR'+(hiddenTrees?'\nArbres masqués pour cette vue':'');
  }
  const span=length/ft;
  const offset=dir.normalize().multiplyScalar(span/2/Math.tan(camera.fov*Math.PI/360));
  frame(aim.clone().add(offset),aim);
  active=kind;
  for(const button of timing.querySelectorAll('nav button'))button.setAttribute('aria-pressed',String(button.textContent===kind));
}
for(const label of (__SITE_READER__?['Quartier','Maquette','Façade','Portail','Porche','Traversée']:['Quartier','Halle','Rue Manet','Îlot','Façade','Portail','Porche','Traversée'])){
  const button=document.createElement('button');
  button.textContent=label;button.disabled=true;button.onclick=()=>pointCamera(label);
  timing.querySelector('nav').append(button);
}
function receive(state,host,frame){
  if(launch===undefined)return;
  const {phase,result:r,pending,error}=state;
  if(error)el('step').textContent=error;
  if(!r)return;
  const elapsed=performance.now()-launch;
  latest={result:r,host,frame};
  if(!stats.Volumes){
    note('Volumes',elapsed);
    pointCamera('Quartier');
  }
  if(!painted&&!error)el('step').textContent=pending?'Affinage du terrain et des toits…':'Calcul des façades…';
  if(r.cloudPoints&&phase!=='volumes')note('Toits et LiDAR',elapsed);
  const detailed=r.blocks.filter(b=>b.architecture);
  const accesses=detailed.map(b=>b.architecture.estimatedAccess).filter(Boolean);
  crossing=accesses[0];
  for(const button of timing.querySelectorAll('nav button')){
    if(['Porche','Traversée'].includes(button.textContent))button.disabled=!crossing;
  }
  const features=detailed.flatMap(b=>b.architecture.elements);
  const bays=features.filter(f=>['porte','fenêtre','vitrine'].includes(f.kind));
  const measured=features.filter(f=>f.status==='lidar').length;
  const generated=features.filter(f=>f.status==='estimated').length;
  if(features.some(f=>f.confidence==='manual'))throw Error('Relevé manuel inattendu');
  const ranked=detailed.slice().sort((a,b)=>wallScore(b)-wallScore(a))[0];
  if(ranked&&(!painted||generated)){
    const p=ranked.architecture;
    target={b:ranked,w:p.elements.find(f=>f.kind==='fronton')?.hostWall??p.wall};
  }
  const counts={radius:r.r,blocks:r.volumes,points:r.cloudPoints,ground:r.groundReturns,scan:r.autoScan.walls,
    paired:bays.filter(f=>f.status==='photograph').length,contours:bays.filter(f=>f.imageContour).length,
    indicative:r.infill?.mesh.count??0,complemented:r.infill?.ranges.filter(Boolean).length??0,
    buildings:detailed.length,observed:measured,estimated:generated,bays:bays.length,curved:bays.filter(f=>f.rise).length,
    sources:detailed.reduce((n,b)=>n+b.architecture.sources.length,0),selected:target?.b.id};
  timing.dataset.counts=JSON.stringify(counts);
  const toggle=el('infill').querySelector('input');
  el('infill').hidden=!counts.indicative;
  toggle.checked=state.decorate;
  toggle.onchange=()=>state.setDecorate(toggle.checked);
  el('counts').textContent=r.volumes+' volumes · '+detailed.length+' détaillés\n'+bays.length+' baies · '+counts.curved+' cintrées'+(accesses.length?'\n'+accesses.length+(accesses.length===1?' passage estimé':' passages estimés'):'');
  if(counts.indicative&&state.decorate)el('counts').textContent+='\n+'+counts.indicative.toLocaleString('fr-FR')+' fenêtres indicatives';
  if(painted||phase==='complete')el('counts').textContent+='\n'+(counts.paired+counts.contours?
    counts.paired+' sur photos · '+counts.contours+' par contours':'Aucune baie issue de photos');
  if(painted){el('step').textContent=generated?'Reliefs estimés activés':'Observations seules';return}
  if(phase!=='complete'||pending)return;
  if(!r.neighbors?.visible||!r.neighbors.parent){el('step').textContent='Bâtiments non affichés';return}
  if(!generated&&!__SITE_READER__){el('step').textContent='Aucun relief estimé';return}
  if(timing.dataset.scheduled)return;
  timing.dataset.scheduled='yes';
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
    const now=performance.now();
    painted=true;
    note('Site affiché',now-launch);
    note('Avec la maquette',now);
    el('step').textContent=generated?'Reliefs estimés activés':'Contexte chargé';
    for(const button of timing.querySelectorAll('nav button'))button.disabled=(!crossing&&['Porche','Traversée'].includes(button.textContent))||(!target&&['Façade','Portail'].includes(button.textContent));
    el('png').disabled=false;
    timing.dataset.timings=JSON.stringify(stats);
    console.info('Site 250 m',JSON.stringify({stats,counts}));
  }));
}
function run(){
  const button=document.querySelector('button[aria-label="Terrain"]');
  if(!button||button.disabled){
    if(__SITE_READER__&&performance.now()-start>120000){el('step').textContent='Maquette indisponible ou chargement trop long.';return}
    requestAnimationFrame(run);return;
  }
  launch=performance.now();
  note('Maquette prête',launch);
  el('step').textContent='Chargement du quartier…';
  if(button.getAttribute('aria-pressed')!=='true')button.click();
}
function mount(){
  receive.streetOptIn=__SITE_READER__;
  timing.hidden=false;start=performance.now();
  createRoot(document.getElementById('root')).render(<MepViewer observeSite={receive}/>);
  requestAnimationFrame(run);
}
if(!__SITE_FILE__&&(location.hash!=='#/atelier-local'||location.search.indexOf('archives-site=1')<0)){
  location.replace('/?archives-site=1#/atelier-local');
}else if(__SITE_READER__)requestShare(mount);
else mount();
