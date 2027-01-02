// Offline integration check of the actual comparison module. Graphics device
// and DOM are test doubles. Mesh hits, instancing, UVs and cameras use Three.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const here=path.dirname(fileURLToPath(import.meta.url));
const req=createRequire(path.resolve('package.json'));
const sharp=req('sharp'),T=req('three');
const html=fs.readFileSync(path.join(here,'Facades-Lyon.html'),'utf8');
const raw=html.match(/<script id="fixtures" type="application\/json">([\s\S]*?)<\/script>/)[1];
const fixtures=JSON.parse(raw);
const items=new Map();
const modes=[1,2,3,4].map(mode=>({dataset:{mode},setAttribute(){}}));
const element=id=>{
  if(!items.has(id))items.set(id,{textContent:id==='fixtures'?raw:'',clientWidth:660,clientHeight:650,
     dataset:{},add(){},prepend(){},replaceChildren(){},
     getContext(){return {drawImage(img){this.pic=img},getImageData(){return {data:this.pic.data}},putImageData(){},strokeRect(){}}}});
  return items.get(id);
};
const doc={body:element('body'),createElement:()=>element('temp'),getElementById:element,querySelectorAll:()=>modes,querySelector:()=>modes[3]};
class Img {
 async decode(){
   const {data,info}=await sharp(Buffer.from(this.src.split(',')[1],'base64')).ensureAlpha().raw().toBuffer({resolveWithObject:true});
   this.data=new Uint8ClampedArray(data);this.width=info.width;this.height=info.height;
 }
}
const code=fs.readFileSync(path.join(here,'comparaison.js'),'utf8')
  .replace('new T.WebGLRenderer({antialias:true,alpha:true})','{setPixelRatio(){},setSize(){},render(){}}')
  .replace('new OrbitControls(camera,renderer.domElement)','{target:new T.Vector3(),update(){camera.lookAt(this.target);camera.updateMatrixWorld()},addEventListener(){}}')
  .replace('load(0);','globalThis.testScene={load,update,camera,controls,scene};');
const bundle=req('esbuild').buildSync({bundle:true,format:'cjs',platform:'node',packages:'external',write:false,
 stdin:{contents:code,resolveDir:process.cwd()}});
const state={};
Function('document','require','Image','ImageData','Option','ResizeObserver','window','globalThis',bundle.outputFiles[0].text)(
  doc,req,Img,class{},class{},class{observe(){}},{devicePixelRatio:1},state);
const {load,update,scene,camera,controls}=state.testScene;
const renders=[];
for(let i=0;i<fixtures.length;i++){
 await load(i);
 const item=fixtures[i], w=item.target.wall;
 for(const mode of item.manual?[1,2,3,4]:[1,2,3]){
  update(mode);
  const group=scene.children.find(o=>o.isGroup);
  assert.equal(group.children.length,1);
  const mesh=group.children[0],surface=mesh.children.find(o=>o.userData.architecture);
  assert.equal(!!surface,mode!==1);
  const accepted=Number(element('count').textContent);
  const expected=item.data.openings.filter(o=>o.confidence==='strong').length;
  assert.equal(accepted,mode<3?0:mode===4&&item.tag==='Y_1'?17:expected);
  if(mode===4&&item.tag==='I_3')assert.ok(surface.children.some(m=>m.name.startsWith('enseigne')));
  scene.updateMatrixWorld();
  const normal=new T.Vector3(w.uy,0,w.ux),right=new T.Vector3(w.ux,0,-w.uy);
  const center=new T.Vector3(w.east-item.east,0,-w.north+item.north);
  for(const obs of surface?.userData.architecture.elements||[]){
   if(!['fenêtre','porte','vitrine'].includes(obs.kind))continue;
   const o=center.clone().addScaledVector(right,obs.cx).addScaledVector(normal,1);o.y=obs.cy;
   const r=new T.Raycaster(o,normal.clone().negate());
   const hits=r.intersectObject(mesh,true);
   assert.ok(hits.length && !hits.some(v=>v.object===surface),'texture inside opening');
   const glazing=hits.find(v=>v.object.name==='Vitrages observés');
   assert.ok(glazing && Math.abs(glazing.distance-1-obs.depth+.023)<.0002);
   assert.ok(Math.abs(glazing.uv.x-.5-obs.cx/w.width)<.0001);
   const recess=hits.find(v=>v.object===mesh).distance-1;
   assert.ok(Math.abs(recess-obs.depth)<.0002);
  }
  console.log(item.tag,mode,accepted);
  if(item.tag!=='Y_1'||mode===2)continue;
  // Diagnostic front elevation with a shallow oblique view. Test that real
  // pixels are sampled on the original mesh and rejected in recesses.
  const width=400,height=560,buf=Buffer.alloc(width*height*3);
  const ray=new T.Raycaster(),ndc=new T.Vector2();
  camera.aspect=width/height;
  camera.position.copy(controls.target).addScaledVector(normal,44).addScaledVector(right,12);
  camera.position.y+=5;camera.lookAt(controls.target);camera.updateMatrixWorld();camera.updateProjectionMatrix();
  const color=new T.Color(),local=new T.Vector3(),light=new T.Vector3().addScaledVector(normal,.65).addScaledVector(right,-.75);light.y=.5;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    ndc.set(2*(x+.5)/width-1,1-2*(y+.5)/height);
    ray.setFromCamera(ndc,camera);
    const hits=ray.intersectObject(mesh,true);
    const offset=(y*width+x)*3;
    color.setHex(0xe4ebe7);
    if(hits.length){
      const front=hits.find(h=>h.object===surface || h.object.name==='Vitrages observés');
      const h=hits[0],attr=h.object.geometry.attributes.color;
      if(attr) color.fromBufferAttribute(attr,h.face.a);else color.setHex(0xc0b9a7);
      const lum=Math.max(.4,Math.min(1,.56+.52*h.face.normal.dot(light)));
      color.multiplyScalar(lum);
      if(front && front.distance-h.distance<.005){
        const {data,width:W,height:H}=surface.material.map.image;
        const k=4*(Math.min(W-1,Math.floor(front.uv.x*W))+W*Math.min(H-1,Math.floor(front.uv.y*H)));
        if(data[k+3]>127)color.setRGB(data[k]/255,data[k+1]/255,data[k+2]/255,T.SRGBColorSpace);
      }
    }
    const rgb=color.getHex();
    buf[offset]=rgb>>16;buf[offset+1]=rgb>>8;buf[offset+2]=rgb;
  }
  renders.push(await sharp(buf,{raw:{width,height,channels:3}}).png().toBuffer());
 }
}
const titles=['Volume de départ','6 baies automatiques','17 contours pointés'];
const header=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1248" height="688"><rect width="1248" height="688" fill="#fafaf8"/><g font-family="Segoe UI, sans-serif" fill="#143d34"><text x="20" y="34" font-size="24" font-weight="600">BIMaestro  /  Site   ·   Lyon</text>'+titles.map((t,i)=>'<text x="'+(20+410*i)+'" y="71" font-size="18">'+t+'</text>').join('')+'<text x="20" y="674" font-size="14">Contrôle par rayons Three.js · Retraits estimés à 14 cm · © IGN · Panoramax IGN, Grand Lyon, 29/11/2022, mise à jour 02/06/2025 · Licence Ouverte 2.0</text></g></svg>');
await sharp(header).composite(renders.map((input,i)=>({input,left:20+i*410,top:84}))).png().toFile(path.join(here,'Comparaison.png'));
