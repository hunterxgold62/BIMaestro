import * as T from 'three';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {facadeLayer} from './lib/site-facades.ts';
import {makeSurvey,traceFeature} from './lib/site-architecture.ts';
import {paintBuilding} from './lib/site-detail.ts';
function disposeSite(group){
  group.traverse(o=>{if(o.isMesh){if(o.isInstancedMesh)o.dispose();o.geometry.dispose();o.material.map?.dispose();o.material.dispose()}});
}
const el=id=>document.getElementById(id);
const samples=JSON.parse(el('fixtures').textContent);
const scene=new T.Scene(),host=el('scene'),camera=new T.PerspectiveCamera(36,1,.05,600);
const renderer=new T.WebGLRenderer({antialias:true,alpha:true});
renderer.setPixelRatio(Math.min(2,window.devicePixelRatio || 1));
host.prepend(renderer.domElement);
const controls=new OrbitControls(camera,renderer.domElement);
const hemi=new T.HemisphereLight(0xfffcf8,0xe6e1d7,1.9);
const sun=new T.DirectionalLight(0xfff9ed,1.8);
scene.add(hemi,sun);
let current,group,layer,level=3,seq=0;
function render(){renderer.render(scene,camera)}
controls.addEventListener('change',render);
new ResizeObserver(()=>{
  const {clientWidth:w,clientHeight:h}=host;
  camera.aspect=w/h;
  camera.updateProjectionMatrix();renderer.setSize(w,h,false);render();
}).observe(host);
function frame(){
  if(!current)return;
  const {target:{wall:w},block,east,north}=current;
  const normal=new T.Vector3(w.uy,0,w.ux), right=new T.Vector3(w.ux,0,-w.uy);
  const c=new T.Vector3(w.east-east,w.height*.49,-(w.north-north));
  const dist=Math.max(w.height*1.95, w.width*1.8/camera.aspect);
  controls.target.copy(c);
  camera.position.copy(c).addScaledVector(normal,dist).addScaledVector(right,dist*.32);
  camera.position.y+=dist*.18;
  sun.position.copy(normal).multiplyScalar(5).addScaledVector(right,-4);sun.position.y=8;
  controls.update();render();
}
function update(mode) {
  level=mode===4&&!current.manual ? 3 : mode;
  document.querySelector('[data-mode="4"]').hidden=!current.manual;
  const {target,data}=current,w=target.wall;
  const retained=data.openings.filter(o=>o.confidence==='strong').map(o=>({...o,kind:'fenêtre'}));
  if(level===4){
    const {dimensions:[width,height],mode,points}=current.manual;
    if(mode==='replace')retained.length=0;
    for(const [kind,x,y,r,b,depth] of points)
      retained.push(traceFeature(w,[x/width,y/height],[r/width,b/height],kind,depth));
  }
  const row=makeSurvey(target,data,retained,level>=3?4:2);
  const result=layer(level===1?[]:[row],false);
  const info=result.blocks[0].architecture;
  const real=info?.elements.filter(o=>o.depthStatus==='photogrammetry').length||0;
  document.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(+b.dataset.mode===level)));
  el('view').textContent=['','Enveloppe d’origine','Photographies projetées','Ouvertures en relief','Pointage sur la photo'][level];
  el('count').textContent=result.surveyed;
  el('coverage').textContent=Math.round(100*data.texture.coverage)+' %';
  el('residual').textContent=(100*data.median).toFixed(1).replace('.',',')+' cm';
  el('note').textContent=level===4?current.manual.credits+' Retraits estimés à 14 cm.':level===3?
    (result.surveyed?'Le relief est visible en tournant le modèle. '+(real?real+' retraits issus de la stéréo. Les autres sont estimés à 14 cm.':'Retraits de 14 cm estimés.'):
      'Aucune baie au niveau de confiance requis. La façade conserve sa photographie.') :
    level===2?'Seuls les triangles du mur reçoivent la photo. Les zones incertaines gardent leur matériau.':'Enveloppe fournie par Site avant enrichissement, sans fenêtres indicatives.';
  el('legend').textContent=(level===4?'Contours vérifiés visuellement. ':data.openings.length+' propositions, dont '+retained.length+' à fort accord en vert. ')+'L’écart mesure la différence entre les vues, sans garantir les dimensions réelles.';
  const canvas=el('photo'),ctx=canvas.getContext('2d');
  const {pixels,width,height}=data.texture;
  canvas.width=width;canvas.height=height;
  ctx.putImageData(new ImageData(pixels,width,height),0,0);
  ctx.strokeStyle='#52ffbf';ctx.lineWidth=Math.max(2,width/250);
  for(const b of retained)ctx.strokeRect(width*(.5+(b.cx-b.width/2)/w.width),height*(1-(b.cy+b.height/2)/w.height),width*b.width/w.width,height*b.height/w.height);
  render();document.body.dataset.ready='true';
}
async function load(i){
  const turn=++seq, item=samples[i], {block,target,east,north,data}=item;
  const img=new Image();
  img.src='data:image/png;base64,'+item.png;await img.decode();
  if(turn!==seq)return;
  const c=document.createElement('canvas');c.width=img.width;c.height=img.height;
  const ctx=c.getContext('2d');ctx.drawImage(img,0,0);
  data.texture.pixels=ctx.getImageData(0,0,img.width,img.height).data;
  if(group){scene.remove(group);disposeSite(group)}
  group=new T.Group();scene.add(group);current=item;
  const positions=Float32Array.from(block.envelope.flatMap(([x,y,z])=>[x,y,z===0?0:2+z*.3048]));
  const transform=new T.Matrix4().set(1,0,0,0,0,0,1,-2,0,-1,0,0,0,0,0,1);
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.BufferAttribute(positions.slice(),3));g.computeVertexNormals();
  g.setAttribute('uv',new T.BufferAttribute(new Float32Array(positions.length/3*2),2));
  g.applyMatrix4(transform);paintBuilding(g,{});
  layer=facadeLayer([{...block,base:0,height:block.height*.3048}],[g],[{positions,props:{},transform}],east,north,1,0,1,group);
  el('date').textContent=target.views[0].date;
  el('id').textContent=block.id+' · '+target.wall.width.toFixed(2)+' × '+target.wall.height.toFixed(2)+' m';
  el('sources').replaceChildren(...target.views.map((v,k)=>{
    const a=document.createElement('a');a.textContent='Vue '+(k+1)+' · '+v.author+' · MAJ '+v.updated+'  ';a.href=v.instance+'/api/pictures/'+v.id;a.rel='noreferrer';a.target='_blank';return a;
  }));
  frame();update(level);
}
samples.forEach((s,i)=>el('sample').add(new Option((s.k==='Y'?'Lyon':'Est lyonnais')+' · façade '+(i+1),i)));
el('sample').onchange=e=>load(+e.target.value);
el('frame').onclick=frame;
document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>update(+b.dataset.mode));
load(0);
