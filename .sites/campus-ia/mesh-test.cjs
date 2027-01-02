'use strict';
// node mesh-test.cjs. Artificial openings for geometric regression only.
// No results are persisted or included in the live photo analysis.
const path=require('node:path');
const local=require('node:module').createRequire(path.join(__dirname,'../bimaestro-site-local/package.json'));
const fs=require('node:fs/promises');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const {gunzipSync}=require('node:zlib');

async function run(){
 const {outputFiles}=local('esbuild').buildSync({entryPoints:[path.join(__dirname,'mesh-update.cjs')],
   platform:'browser',format:'iife',globalName:'meshIA',minify:true,bundle:true,write:false});
 const box=vm.createContext({console},{codeGeneration:{strings:false,wasm:false}});
 new vm.Script(outputFiles[0].text).runInContext(box);
 const {changes}=box.meshIA;
 const input=JSON.parse(JSON.stringify(await require('./mesh-input.cjs').buildInput()));
 const site=await require('./site-data.cjs')();
 const shot=JSON.parse(await fs.readFile(path.join(__dirname,'../campus-ensemble/facades.json'),'utf8'));
 const probe=t=>{
   const [id,index,edge]=t.pan.split('/');
   const b=site.blocks.find(v=>v.id.endsWith(id)),ring=b.rings[+index];
   const sign=(+index===0?1:-1)*Math.sign(ring.reduce((s,[x,y],i)=>s+x*ring[(i+1)%ring.length][1]-y*ring[(i+1)%ring.length][0],0));
   const a=sign>0 ? +edge: ring.length-1-edge;
   const [x,y]=ring[a],[u,v]=ring[(a+sign+ring.length)%ring.length];
   const width=Math.hypot(u-x,v-y);
   const wall={east:site.east+(x+u)/2,north:site.north+(y+v)/2,ux:(u-x)/width,uy:(v-y)/width,width,height:t.height};
   return {buildingId:b.id,wall,base:b.base*.3048,cx:0,cy:Math.max(1.7,t.land+1.6),width:1,height:1.26,score:.9};
 };
 const test=shot.filter(t=>t.estimated>0).map(probe);
 const one=test[0],locked=shot.filter(t=>t.photo>0).map(probe);
 assert.equal(locked.length,5);
 assert.equal(input.buildings.filter(b=>b.protected).length,1);
 assert.equal(changes(input,[...locked,{...one,cx:Infinity},{...one,width:4},{...one,base:one.base+.1},
  {...one,buildingId:site.ids.at(-1)},{...one,wall:{...one.wall,ux:-one.wall.ux}}]).remove.length,0);
 const d=changes(input,[{...one,score:.76},one]);
 assert.equal(d.accepted.length,1);assert.equal(d.accepted[0],one);
 assert(d.remove.length && d.add.length && d.add.some(([k])=>k==='354d57'));
 // Validate every removal key against the original packed 3D layer.
 const html=await fs.readFile(path.join(__dirname,'../campus-ensemble/Campus.html'),'utf8');
 const packet=JSON.parse(html.split('id="packet-photo">')[1].split('</script>')[0]);
 const raw=gunzipSync(Buffer.from(packet.gzip,'base64'));
 const vertices=new Float32Array(raw.buffer,raw.byteOffset,raw.byteLength/4);
 const many=changes(input,test);
 const keys=new Map([...d.remove,...many.remove].map(k=>[k,0]));
 for(let i=0;i<vertices.length;i+=9){
  const k=vertices.subarray(i,i+9).join(',');
  if(keys.has(k))keys.set(k,keys.get(k)+1);
 }
 for(const [k,n] of keys)assert.equal(n,1,'Nombre de triangles pour '+k);
 for(const delta of [d,many]){
   for(const [key,a] of delta.add)assert(/^[a-f0-9]{6}$/.test(key)&&a.length%9===0&&a.every(Number.isFinite));
   assert.equal(new Set(delta.remove).size,delta.remove.length);
   const wall=delta.add.find(([c])=>c==='cbc2b1')[1];
   assert.equal(wall.length/9-delta.remove.length,16*delta.accepted.length);
 }
 assert.equal(new Set(many.accepted.map(o=>o.buildingId)).size,4);
 console.log(JSON.stringify({test:'synthetic only',protected:locked.length,one:d.remove.length,
   added:d.add.reduce((s,[,v])=>s+v.length/9,0),attempts:test.length,accepted:many.accepted.length,
   uniqueRemoved:many.remove.length,browserBytes:outputFiles[0].text.length}));
}
run().catch(e=>{console.error(e.message,String(e.stack).slice(-950));process.exitCode=1});
