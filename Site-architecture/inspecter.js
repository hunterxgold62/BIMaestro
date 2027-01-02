import * as T from 'three';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
const $=s=>document.querySelector(s),models=JSON.parse($('#geometry').textContent);
const root=$('#surface'),preview=$('#preview'),scene=new T.Scene();
let camera,control,renderer,model,group,edges,wire=false,plain=false,cut=false;
const light=new T.DirectionalLight(0xfff0d7,2.1);
try{
  renderer=new T.WebGLRenderer({antialias:true,alpha:true});
  renderer.setPixelRatio(Math.min(2,window.devicePixelRatio));
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFSoftShadowMap;
  renderer.localClippingEnabled=true;
  root.appendChild(renderer.domElement);
  scene.add(new T.HemisphereLight(0xf0f6ff,0xdac6af,1.9),light,light.target);
  light.castShadow=true;
  light.shadow.mapSize.set(2048,2048);
  light.shadow.normalBias=.007;
  light.shadow.bias=-.00004;
  camera=new T.OrthographicCamera(-1,1,1,-1,.1,400);
  control=new OrbitControls(camera,renderer.domElement);
  control.addEventListener('change',draw);
}catch(error){console.warn(error);renderer=null}
function draw(){if(renderer)renderer.render(scene,camera)}
let height=20;
function resize(){
 if(!renderer)return;
 const w=root.clientWidth,h=root.clientHeight;
 const a=w/h;
 renderer.setSize(w,h);
 const v=Math.max(height,height*model.shots[selection].ratio/a)/2;
 Object.assign(camera,{top:v,bottom:-v,left:-v*a,right:v*a});
 camera.updateProjectionMatrix();draw();
}
let selection=0;
function select(i){
 selection=i;
 const s=model.shots[i];
 document.querySelectorAll('#views button').forEach((b,k)=>b.setAttribute('aria-pressed',String(k===i)));
 preview.src=model.cover;
 if(!renderer){$('#caption').textContent='Aperçu fixe · WebGL indisponible';return}
 control.target.set(...s.target);
 camera.position.copy(control.target).addScaledVector(new T.Vector3(...s.dir).normalize(),80);
 camera.zoom=1;
 height=s.span;
 light.target.position.copy(control.target);
 light.position.copy(control.target).add(new T.Vector3(-38,60,29));
 const w=Math.max(9,s.span*1.6);
 Object.assign(light.shadow.camera,{left:-w,right:w,top:w,bottom:-w,near:.1,far:180});
 light.shadow.camera.updateProjectionMatrix();
 resize();control.update();draw();
 preview.hidden=true;
}
function toggle(){
 $('#plain').setAttribute('aria-pressed',String(plain));
 $('#cut').setAttribute('aria-pressed',String(cut));
 $('#lines').setAttribute('aria-pressed',String(wire));
 if(!renderer)return;
 const planes=cut?[new T.Plane(new T.Vector3(-1,0,0),model.section)]:[];
 group.children.forEach((g,i)=>{
   g.material.color.set(plain?0xe2dfd8:'#'+model.parts[i][0]);
   g.material.clippingPlanes=planes;
   g.material.clipShadows=true;g.material.needsUpdate=true;
   const line=g.children[0];line.visible=wire;line.material.clippingPlanes=planes;line.material.needsUpdate=true;
 });
 draw();
}
let comparing=false,index=0;
function load(i,keepView=false){
 index=i;
 model=comparing&&models[i].before?models[i].before:models[i];
 if($('#compare')){
   $('#before').setAttribute('aria-pressed',String(comparing));
   $('#after').setAttribute('aria-pressed',String(!comparing));
 }
 document.querySelectorAll('#choices button').forEach((b,k)=>b.setAttribute('aria-pressed',String(k===i)));
 $('#name').textContent=model.name;$('#note').textContent=model.note;$('#info').textContent=model.info;
 $('#download').href=model.file;
 $('#views').replaceChildren(...model.shots.map(({label},k)=>{
   const b=document.createElement('button');b.textContent=label;b.onclick=()=>select(k);return b;
 }));
 if(renderer){
   if(group){
     group.traverse(o=>{o.geometry?.dispose();o.material?.dispose()});scene.remove(group)
   }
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
 if(!keepView)cut=false;
 toggle();
 if(keepView&&renderer){
   document.querySelectorAll('#views button').forEach((b,k)=>b.setAttribute('aria-pressed',String(k===selection)));
   draw();
 }else select(0);
}
if($('#compare')){
 $('#before').onclick=()=>{comparing=true;load(index,true)};
 $('#after').onclick=()=>{comparing=false;load(index,true)};
}
models.forEach(({tab},i)=>{const b=document.createElement('button');b.textContent=tab;b.onclick=()=>load(i);$('#choices').append(b)});
$('#plain').onclick=()=>{plain=!plain;toggle()};
$('#cut').onclick=()=>{cut=!cut;toggle()};
$('#lines').onclick=()=>{wire=!wire;toggle()};
window.addEventListener('resize',resize);
const thresholdExample=models.findIndex(m=>m.before&&m.shots.some(s=>s.label==='Seuil'));
load(Math.max(0,thresholdExample));
