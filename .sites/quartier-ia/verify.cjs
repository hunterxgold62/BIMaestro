'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const assert=require('node:assert/strict');

const req=require('node:module').createRequire(path.resolve('package.json')), sharp=req('sharp');
const file=f=>path.join(__dirname,f);
const page=fs.readFileSync(file('Quartier-250m.html'),'utf8');
const {views,layers}=require('node:v8').deserialize(fs.readFileSync(file('scene.bin'))),modes=Object.keys(layers);
const stills={};
for(const m of modes)for(const [i] of views.entries()){
 const f='vue-'+i+'-'+m+'.png',bytes=fs.readFileSync(file(f));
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
 const el={},get=id=>el[id]??={textContent:imgs[id]||'',value:0,dataset:{},hidden:false,classList:{toggle(){}},style:{},clientWidth:1440,clientHeight:755,prepend(){},add(){},showModal(){this.open=true},close(){this.open=false},replaceChildren(){},setAttribute(n,v){this[n]=v}};
 const controls=[...modes,'cloud'].map(m=>{const b=get(m);b.dataset.layer=m;return b});
 const env={setInterval,clearInterval,performance,window:{devicePixelRatio:1,DecompressionStream:active?DecompressionStream:null},Option:class{},Blob,Response,DecompressionStream,atob,console,URL,TextDecoder,TextEncoder,
  document:{getElementById:get,querySelectorAll:()=>controls},requestAnimationFrame:cb=>cb(),ResizeObserver:class{observe(){}}};
 const context=vm.createContext(env);
 scripts[0].runInContext(context);
 const T=env.window.ensembleThree;
 assert(T.OrbitControls&&T.WebGLRenderer);
 const frames=[];
 if(active){
  T.OrbitControls=class{target=new T.Vector3();addEventListener(){}update(){}};
  T.WebGLRenderer=class{domElement={addEventListener(){}};shadowMap={};setPixelRatio(){}setSize(){}render(s,c){
    const mesh=s.children.find(k=>(k.isMesh||k.isPoints)&&k.name!=='essai');
    if(mesh)frames.push([mesh.name,mesh.geometry.attributes.position.count/(mesh.isPoints?1:3),...c.position.toArray()]);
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
 ui('show-diag').onclick();assert(ui('diag').open);ui('dismiss').onclick();
 ui('launch').onclick();assert.match(ui('note').textContent,/Démarrage impossible/);
 assert.equal(ui('launch').disabled,false);
 const packet=JSON.parse(imgs['packet-cloud']);
 assert.equal(packet.count,1154197);
 assert.equal(packet.marks,JSON.parse(fs.readFileSync(file('rear.json'))).reduce((s,w)=>s+w.samples,0));
 ui('back').onclick();assert.equal(ui('views').value,'1');
 const angle=frames.at(-1).slice(2);
 ui('cloud').onclick();
 for(let i=0;i<140&&frames.at(-1)?.[0]!=='cloud';i++)await new Promise(r=>setTimeout(r,40));
 assert.equal(frames.at(-1)[0],'cloud');
 assert.equal(frames.at(-1)[1],packet.count);
 assert.deepEqual(frames.at(-1).slice(2),angle);
 assert.equal(ui('trees').disabled,true);
 ui('switch').onclick();assert.equal(ui('still').src,stills['vue-1-photo.png']);
 ui('switch').onclick();
 console.log('Relevé et vue 3D synchronisés',packet.count,packet.marks);
 assert(frames.length>20);
 
 console.log('Contrôle réussi',triangles,frames.length,'appels de rendu simulé',Object.keys(stills).length,'PNG',page.length,'caractères HTML');
}

const code=page.split('id="ai-code">')[1].split('</script>')[0];
// A simulated catalogue exercises the planning path only. No fake
// detections, image data or certificates are mixed into project output.
const data={...JSON.parse(imgs['ai-input']),radius:250};
const {site}=data;
const proj=req('proj4')('+proj=lcc +lat_1=49 +lat_2=44 +lat_0=46.5 +lon_0=3 +x_0=700000 +y_0=6600000 +ellps=GRS80 +units=m','WGS84');
const fake=[];
for(const b of site.blocks.filter(b=>data.summary.campusIds.includes(b.id)))for(const l of b.rings.slice(0,1)){
 const sign=Math.sign(l.reduce((s,[x,y],i)=>s+x*l[(i+1)%l.length][1]-y*l[(i+1)%l.length][0],0));
 l.forEach(([x,y],i)=>{
  const [u,v]=l[(i+1)%l.length],w=Math.hypot(u-x,v-y);
  if(w<6||w>80)return;
  const dx=sign*(u-x)/w,dy=sign*(v-y)/w;
  for(const a of [-2,2]){
   const coordinates=proj.forward([site.east+(x+u)/2+dy*8+dx*a,site.north+(y+v)/2-dx*8+dy*a]);
   const id='fixture-'+fake.length;
   fake.push({id,collection:'local',geometry:{coordinates},assets:{hd:{href:'https://panoramax.ign.fr/'+id+'.jpg'}},links:[{rel:'via',href:'https://panoramax.ign.fr'},{rel:'license',href:'https://www.etalab.gouv.fr/licence-ouverte-open-licence/'}],properties:{'view:azimuth':0,'pers:interior_orientation':{field_of_view:360},license:'etalab-2.0',datetime:'2025-01-13',updated:'2025-01-15','geovisio:producer':'simulation locale'}});
  }
 });
}
async function execute(assets,session={}){
 const events=[];let requests=0;
 const env={console,URL,Blob,Response,AbortSignal,AbortController,DOMException,atob,TextDecoder,TextEncoder,performance,setTimeout,clearTimeout,crypto:globalThis.crypto,
  self:{postMessage:x=>events.push(x)},
  fetch:async u=>{
    if(!u.startsWith('https://api.panoramax.xyz/api/search?bbox='))throw Error('Network disabled');
    requests++;
    if(assets===null)throw Error('Offline');
    const [w,s,e,n]=new URL(u).searchParams.get('bbox').split(',').map(Number);
    return Response.json({features:assets.filter(v=>{const [x,y]=v.geometry.coordinates;return x>=w&&x<=e&&y>=s&&y<=n})});
  }
 };
 const ctx=vm.createContext(env,{codeGeneration:{strings:false,wasm:false}});
 new vm.Script(code).runInContext(ctx);
 const msg=task=>env.self.onmessage({data:{task,input:data}});
 await msg('start');assert(requests>0);
 if(!assets)assert.match(events.at(-1).message,/Catalogue/);
 else if(assets.length){
   const plan=events.find(t=>t.step==='plan');
   if(!plan)throw Error(JSON.stringify(events.slice(-1)));
   assert(plan.total>0);
   assert(plan.rearTotal>0 && plan.rearTotal<=9);
   assert(events.find(m=>m.step==='wall').row.rear>=0);
   if(events.at(-1).step==='paused')await msg('resume');
   assert(!events.some(m=>m.step==='error'||m.step==='delta'),JSON.stringify(events.filter(m=>m.step==='error')));
   assert(events.filter(m=>m.step==='wall').every(m=>m.row.views.every(v=>v.state==='download')));
   console.log('Catalogue artificiel sans JPEG',plan,events.at(-1));
 }else assert.equal(events.at(-1).step,'done');
}
async function tests(){
 await run();
 await execute([]);await execute(null);await execute(fake);
 const targets=require('./plan.cjs').split(site);
 let joins=0;
 for(const [key,q] of targets.hosts){
   const [buildingId,e,n]=key.split(':');
   if(q.wall.width<=17)continue;
   const width=q.wall.width/Math.ceil(q.wall.width/14);
   const patch=targets.windowFor({buildingId,wall:{...q.wall,width,east:+e,north:+n}});
   assert(patch.shift!==undefined);
   const projected=(patch.wall.east-q.wall.east)*q.wall.ux+(patch.wall.north-q.wall.north)*q.wall.uy;
   assert(Math.abs(projected-q.offset-patch.shift)<.0001);
   assert(Math.abs(projected)+patch.wall.width/2<=q.wall.width/2+.0001);
   if(q.offset+width/2>q.wall.width/2-.01)continue;
   const seam=width/2-.01-patch.shift;
   assert(Math.abs(seam)+3<patch.wall.width/2);
   const hit=targets.restore(patch,{buildingId,wall:patch.wall,confirmed:[{cx:seam},{cx:seam+.03}]});
   assert.equal(hit.confirmed.length,1);
   assert(Math.abs(hit.confirmed[0].cx-(q.offset+width/2-.01))<.0001);
   joins++;
 }
 assert(joins>0);
 console.log('Raccords couverts',joins);
 let n=0,rear=0,campus=0;
 for(const [key,obj] of targets.hosts){
   const {wall:w}=obj,[id,e,north]=key.split(':');
   if(w.width<5||w.height<4||Math.hypot(+e-site.east,+north-site.north)>250)continue;
   n++;
   if(data.summary.campusIds.includes(id))campus++;
   if(id.endsWith('241909483-0'))rear++;
   const row=targets.original({buildingId:id,wall:{east:+e,north:+north},confirmed:[{cx:0}]});
   assert(Math.hypot(w.east+row.offset*w.ux-e,w.north+row.offset*w.uy-north)<.0001);
 }
 console.log(n,'sections géométriques avant visibilité dont',campus,'sur le campus et',rear,'sur les ateliers');
}
tests().catch(e=>{console.error(e.message.slice(0,200),e.stack?.split('\n').slice(-5));process.exitCode=1});
