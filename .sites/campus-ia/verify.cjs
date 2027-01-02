'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const assert=require('node:assert/strict');
const {compare}=require('./score.cjs');
const req=require('node:module').createRequire(path.resolve('package.json')), sharp=req('sharp');
const file=f=>path.join(__dirname,f);
const page=fs.readFileSync(file('Campus-IA.html'),'utf8');
const {views,layers}=require('../campus-ensemble/shots.json'),modes=Object.keys(layers);
const stills={};
for(const m of modes)for(const [i] of views.entries()){
 const f='vue-'+i+'-'+m+'.png',bytes=fs.readFileSync(path.join(__dirname,'../campus-ensemble/',f));
 stills[f]='data:image/png;base64,'+bytes.toString('base64');
}
const imgs=Object.fromEntries([...page.matchAll(/<script type="application\/json" id="([^"]+)">([\s\S]*?)<\/script>/g)].map(t=>[t[1],t[2]]));
assert.deepEqual(JSON.parse(imgs.pictures),stills);
const scripts=[...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(t=>new vm.Script(t[1]));
assert.equal(scripts.length,2);
const triangles={};
for(const m of modes){
 const payload=JSON.parse(imgs['packet-'+m]);
 const contents=require('node:zlib').gunzipSync(Buffer.from(payload.gzip,'base64'));
 assert.equal(contents.length,payload.spans.reduce((k,b)=>k+4*b[1],0));
 const arr=new Float32Array(contents.buffer,contents.byteOffset,contents.length/4);
 assert(arr.every(Number.isFinite));
 triangles[m]=arr.length/9;
}
function harness(active){
 const el={},get=id=>el[id]??={textContent:imgs[id]||'',value:0,dataset:{},hidden:false,classList:{toggle(){}},style:{},clientWidth:1440,clientHeight:755,prepend(){},add(){},setAttribute(n,v){this[n]=v}};
 const controls=modes.map(m=>{const b=get(m);b.dataset.layer=m;return b});
 const env={window:{devicePixelRatio:1,DecompressionStream:active?DecompressionStream:null},Option:class{},Blob,Response,DecompressionStream,atob,console,URL,TextDecoder,TextEncoder,
  document:{getElementById:get,querySelectorAll:()=>controls},requestAnimationFrame:cb=>cb(),ResizeObserver:class{observe(){}}};
 const context=vm.createContext(env);
 scripts[0].runInContext(context);
 const T=env.window.ensembleThree;
 assert(T.OrbitControls&&T.WebGLRenderer);
 const frames=[];
 if(active){
  T.OrbitControls=class{target=new T.Vector3();addEventListener(){}update(){}};
  T.WebGLRenderer=class{domElement={addEventListener(){}};shadowMap={};setPixelRatio(){}setSize(){}render(s,c){
    const mesh=s.children.find(k=>k.isMesh);
    if(mesh)frames.push([mesh.name,mesh.geometry.attributes.position.count/3,...c.position.toArray()]);
  }};
 }
 scripts[1].runInContext(context);
 return {get,frames};
}
async function run(){
 const {get}=harness(false);
 for(const m of modes){
   get(m).onclick();
   for(let i=0;i<views.length;i++){
     get('views').value=i;get('views').onchange();
     assert.equal(get('still').src,stills['vue-'+i+'-'+m+'.png']);
   }
 }
 const {get:ui,frames}=harness(true);
 for(const mode of modes){
   ui(mode).onclick();
   for(let n=0;n<150&&frames.at(-1)?.[0]!==mode;n++)await new Promise(r=>setTimeout(r,40));
   assert.equal(frames.at(-1)?.[0],mode);assert.equal(frames.at(-1)[1],triangles[mode]);
   for(let i=0;i<views.length;i++){
    ui('views').value=i;ui('views').onchange();assert(frames.at(-1).slice(2).every(Number.isFinite));
   }
 }
 ui('switch').onclick();ui('next').onclick();ui('switch').onclick();
 assert(frames.length>20);
 
 console.log('Contrôle réussi',triangles,frames.length,'appels de rendu simulé',Object.keys(stills).length,'PNG',page.length,'caractères HTML');
}

const code=page.split('id="ai-code">')[1].split('</script>')[0];
async function execute(task,data,assets=[]){
 const events=[];
 let count=0;
 const env={console,URL,Blob,Response,AbortSignal,AbortController,DOMException,atob,TextDecoder,TextEncoder,performance,setTimeout,clearTimeout,
  self:{postMessage:x=>events.push(x)},
  fetch:async u=>{
    count++;
    if(!u.startsWith('https://api.panoramax.xyz/api/search?bbox='))throw Error('Network disabled');
    if(assets===null)throw Error('Offline');
    return Response.json({features:assets});
  },
  createImageBitmap:async (blob,opt)=>{
    const source=sharp(Buffer.from(await blob.arrayBuffer()));
    if(opt?.resizeWidth)source.resize({width:opt.resizeWidth});
    const {info,data}=await source.ensureAlpha().raw().toBuffer({resolveWithObject:true});
    return {width:info.width,height:info.height,data:new Uint8ClampedArray(data),close(){}};
  },
  OffscreenCanvas:class{getContext(){return {drawImage(pic){this.pic=pic},getImageData(){return this.pic}}}}
 };
 const ctx=vm.createContext(env,{codeGeneration:{strings:false,wasm:false}});
 new vm.Script(code).runInContext(ctx);
 await env.self.onmessage({data:{task,data}});
 const r=events.at(-1);
 if(task==='campus')assert(count>0);else assert.equal(count,0);
 if(!r||r.step==='error'&&assets!==null)throw Error(r?.message||'Message absent');
 return {r,events};
}
async function tests(){
 await run();
 const controls={};
 for(const task of ['paris','lyon']){
   const {reference,...data}=JSON.parse(imgs['ai-'+task]);
   const {r}=await execute(task,data);
   assert.equal(r.step,'test');
   const res=compare(r.boxes,reference,task==='lyon');
   console.log(task,r.W,r.H,res.matched,'/',res.total,'hors zone',res.outside);
   assert.equal(res.matched,task==='paris'?5:15);
   if(task==='lyon')assert.equal(r.model.count,18);
   controls[task]={...res,boxes:r.boxes,W:r.W,H:r.H};
 }
 const data={...JSON.parse(imgs['ai-input']),radius:100};
 const {r:empty}=await execute('campus',data);
 assert.equal(empty.step,'done');assert.equal(empty.result.accepted.length,0);
 const {r:error}=await execute('campus',{...data,radius:230},null);
 assert.equal(error.step,'error');assert.match(error.message,/Catalogue/);
 fs.writeFileSync(file('controls-result.json'),JSON.stringify(controls,null,2));
 console.log('Catalogue vide et erreur réseau distingués, aucun accès extérieur.');
}
tests().catch(e=>{console.error(e.message.slice(0,200),e.stack?.split('\n').slice(-5));process.exitCode=1});