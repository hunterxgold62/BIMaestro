import * as T from 'three';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
const $=s=>document.querySelector(s),models=JSON.parse($('#geometry').textContent);
const root=$('#surface'),preview=$('#preview'),scene=new T.Scene();
const light=new T.DirectionalLight(0xfff0d7,2.1);
let camera,control,renderer,model,group,wire=false,plain=false,cut=false,shot;
function draw(){renderer?.render(scene,camera)}
try{
  renderer=new T.WebGLRenderer({antialias:true,alpha:true});
  renderer.setPixelRatio(Math.min(2,window.devicePixelRatio));
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFSoftShadowMap;
  renderer.localClippingEnabled=true;
  scene.add(new T.HemisphereLight(0xf0f6ff,0xdac6af,1.9),light,light.target);
  light.castShadow=true;
  light.shadow.mapSize.set(2048,2048);
  light.shadow.normalBias=.007;
  light.shadow.bias=-.00004;
  camera=new T.OrthographicCamera(-1,1,1,-1,.1,400);
  control=new OrbitControls(camera,renderer.domElement);
  control.addEventListener('change',draw);
  root.appendChild(renderer.domElement);
}catch{
  renderer=null;
  for(const button of document.querySelectorAll('#viewTools button'))button.disabled=true;
  $('#caption').textContent='Rendus fixes · WebGL indisponible';
}
function resize(){
  if(!renderer||!shot)return;
  const w=root.clientWidth,h=root.clientHeight;
  if(!w||!h)return;
  const aspect=w/h,half=Math.max(shot.span,shot.span*shot.ratio/aspect)/2;
  renderer.setSize(w,h);
  Object.assign(camera,{top:half,bottom:-half,left:-half*aspect,right:half*aspect});
  camera.updateProjectionMatrix();draw();
}
function select(i){
  shot=model.shots[i];
  document.querySelectorAll('#views button').forEach((b,k)=>b.setAttribute('aria-pressed',String(k===i)));
  preview.hidden=!!renderer;
  preview.src=shot.image;
  if(!renderer)return;
  control.target.set(...shot.target);
  camera.position.copy(control.target).addScaledVector(new T.Vector3(...shot.dir).normalize(),80);
  camera.zoom=1;
  light.target.position.copy(control.target);
  light.position.copy(control.target).add(new T.Vector3(-38,60,29));
  const span=Math.max(9,shot.span*1.6);
  Object.assign(light.shadow.camera,{left:-span,right:span,top:span,bottom:-span,near:.1,far:180});
  light.shadow.camera.updateProjectionMatrix();
  control.update();resize();
}
function toggle(){
  for(const [id,value] of [['plain',plain],['cut',cut],['lines',wire]])$('#'+id).setAttribute('aria-pressed',String(value));
  if(!renderer)return;
  const planes=cut?[new T.Plane(new T.Vector3(-1,0,0),model.section)]:[];
  group.children.forEach((g,i)=>{
    g.material.color.set(plain?0xe2dfd8:'#'+model.parts[i][0]);
    g.material.clippingPlanes=planes;g.material.clipShadows=true;g.material.needsUpdate=true;
    const line=g.children[0];line.visible=wire;line.material.clippingPlanes=planes;line.material.needsUpdate=true;
  });
  draw();
}
const svg=(kind,attrs={})=>{
  const node=document.createElementNS('http://www.w3.org/2000/svg',kind);
  for(const [k,v] of Object.entries(attrs))node.setAttribute(k,String(v));
  return node;
};
function source(){
  const {width:w,height:h}=model.wall;
  const pic=svg('svg',{viewBox:[0,0,w,h].join(' '),'aria-label':'Mur redressé et localisation des ouvertures'});
  pic.append(svg('image',{width:w,height:h,href:model.photo,preserveAspectRatio:'none'}));
  if($('#show').checked)for(const o of model.boxes){
    const paired=o.status==='photograph';
    const box=svg('rect',{x:w*.5+o.cx-o.width*.5,y:h-o.cy-o.height*.5,width:o.width,height:o.height,stroke:paired?'#3cf3c6':'#ffb944'});
    const title=svg('title');
    title.textContent=(paired?'Correspondance':'Estimation')+' · '+o.width.toFixed(2)+' × '+o.height.toFixed(2)+' m';
    box.append(title);pic.append(box);
  }
  $('#photo').replaceChildren(pic);
}
function button(label,fn){
  const el=document.createElement('button');el.textContent=label;el.onclick=fn;return el;
}
function load(i){
  model=models[i];
  document.querySelectorAll('#choices button').forEach((b,k)=>b.setAttribute('aria-pressed',String(k===i)));
  const s=model.stats;
  $('#name').textContent=s.before+' → '+s.recessed+' baies creusées';
  $('#info').textContent=Object.entries(s.elements).map(([k,n])=>n+' '+k+(n>1&&!k.endsWith('s')?'s':'')+(k==='porte'?' estimée':'')).join(' · ');
  $('#solids').textContent=s.parts+' pièces 3D · Sans photo plaquée';
  $('#paired').textContent=(s.after-s.additional)+' retenues sur les deux vues';
  $('#extra').textContent=s.additional+(s.additional===1?' contour supplémentaire':' contours supplémentaires');
  $('#sources').replaceChildren('Grand Lyon · Panoramax IGN · '+s.sources[0].date+' · Licence Ouverte 2.0',
    ...s.sources.map((v,k)=>{const a=document.createElement('a');a.textContent='Vue '+(k+1);a.href=v.url;a.target='_blank';a.rel='noreferrer';return a}));
  $('#download').href=model.file;
  $('#views').replaceChildren(...model.shots.map(({label},k)=>button(label,()=>select(k))));
  source();
  if(renderer){
    if(group){group.traverse(o=>{o.geometry?.dispose();o.material?.dispose()});scene.remove(group)}
    group=new T.Group();
    for(const [color,vertices] of model.parts){
      const geo=new T.BufferGeometry();
      geo.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
      geo.computeVertexNormals();
      const mesh=new T.Mesh(geo,new T.MeshStandardMaterial({color:'#'+color,side:T.DoubleSide,roughness:.82}));
      mesh.castShadow=mesh.receiveShadow=true;
      mesh.add(new T.LineSegments(new T.EdgesGeometry(geo,25),new T.LineBasicMaterial({color:0x34434a,transparent:true,opacity:.45})));
      group.add(mesh);
    }
    scene.add(group);
  }
  cut=false;
  toggle();select(0);
}
models.forEach((m,i)=>$('#choices').append(button('Façade '+(i+1),()=>load(i))));
$('#plain').onclick=()=>{plain=!plain;toggle()};
$('#cut').onclick=()=>{cut=!cut;toggle()};
$('#lines').onclick=()=>{wire=!wire;toggle()};
$('#show').onchange=source;
window.addEventListener('resize',resize);
load(0);
