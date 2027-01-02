'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const assert=require('node:assert/strict');
const file=f=>path.join(__dirname,f);
let page=fs.readFileSync(file('Campus.html'),'utf8');
const {views,layers}=require('./shots.json'),modes=Object.keys(layers);
const stills={};
for(const m of modes)for(const [i] of views.entries()){
 const f='vue-'+i+'-'+m+'.png',bytes=fs.readFileSync(file(f));
 assert(bytes.readUInt32BE(16)===1440);stills[f]='data:image/png;base64,'+bytes.toString('base64');
}
if(!page.includes('id="pictures"')){
 page=page.replace("image.src='vue-'+view+'-'+mode+'.png';","image.src=pictures['vue-'+view+'-'+mode+'.png'];")
  .replace('<img id="still" src="vue-0-essai.png"', '<img id="still"')
  .replace('const views=info.views;', "const pictures=JSON.parse(el('pictures').textContent);const views=info.views;")
  .replace('if(!still)resize()','if(!still)frame()')
  .replace('Laisse les PNG dans le dossier du fichier HTML.', 'Vérifie le fichier complet.')
  .replace('</footer>',()=>'</footer><script type="application/json" id="pictures">'+JSON.stringify(stills)+'</script>');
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
 fs.writeFileSync(file('Campus.html'),page);
 console.log('Contrôle réussi',triangles,frames.length,'appels de rendu simulé',Object.keys(stills).length,'PNG',page.length,'caractères HTML');
}
run().catch(e=>{console.error(e.message.slice(0,200),e.stack?.split('\n').slice(-5));process.exitCode=1});
