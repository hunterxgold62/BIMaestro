'use strict';
// Adversarial test of the geometry pipeline, with one *synthetic* opening
// per neighbouring volume with an eligible wall. No test points are saved.
const path=require('node:path');
const local=require('node:module').createRequire(path.join(__dirname,'../bimaestro-site-local/package.json'));
const fs=require('node:fs/promises');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const {gunzipSync}=require('node:zlib');
const {buildDistrict}=require('./geometry.cjs');
const ft=.3048;
function probes(site,b){
  const list=[];
  for(const [idx,ring] of b.rings.entries()){
    const sign=(idx===0?1:-1)*Math.sign(ring.reduce((s,[x,y],i)=>s+x*ring[(i+1)%ring.length][1]-y*ring[(i+1)%ring.length][0],0));
    for(let i=0;i<ring.length;i++){
      const [x,y]=ring[i],[u,v]=ring[(i+1)%ring.length];
      const width=Math.hypot(u-x,v-y),mx=(x+u)/2,my=(y+v)/2;
      if(width<5||width>80||Math.hypot(mx,my)>site.r)continue;
      const ux=(u-x)*sign/width,uy=(v-y)*sign/width;
      const heights=b.envelope?.filter(([a,d,z])=>z>0&&Math.abs((a-mx)*uy-(d-my)*ux)<.01&&Math.abs((a-mx)*ux+(d-my)*uy)<width/2+.02).map(p=>p[2]*ft);
      const height=heights?.length?Math.min(...heights):b.height*ft;
      if(height<4||height>70)continue;
      const wall={east:site.east+mx,north:site.north+my,ux,uy,width,height};
      list.push({buildingId:b.id,wall,base:b.base*ft,cx:0,cy:1.75,width:1,height:1.22,score:.9});
    }
  }
  return list.sort((a,b)=>b.wall.width-a.wall.width);
}
async function run(){
 const {outputFiles}=local('esbuild').buildSync({entryPoints:[path.join(__dirname,'../campus-ia/mesh-update.cjs')],
   platform:'browser',format:'iife',globalName:'meshIA',minify:true,bundle:true,write:false});
 const box=vm.createContext({console},{codeGeneration:{strings:false,wasm:false}});
 new vm.Script(outputFiles[0].text).runInContext(box);
 const {changes}=box.meshIA;
 const {site,geometry,parts,stats}=await buildDistrict();
 assert.equal(site.ids.length,238);
 assert.equal(geometry.buildings.length,site.ids.length);
 assert.equal(stats.neighbours,233);
 assert.equal(stats.neighbourProfiles,68);
 assert.equal(stats.neighbourCourtyards,20);
 const neighbours=site.blocks.filter(b=>site.ids.includes(b.id)&&!stats.campusIds.includes(b.id));
 const walls=neighbours.map(b=>probes(site,b));
 const test=walls.flatMap(a=>a.slice(0,1));
 const all=changes(geometry,test);
 const jiti=local('jiti').createJiti(path.resolve(__dirname,'../bimaestro-site-local/test-district.cjs'),{fsCache:false});
 const {cutOpenings}=jiti('./lib/site-facade-cut-openings.ts');
 const reasons={};
 for(const o of test.filter(o=>!all.accepted.includes(o))){
   const b=geometry.buildings.find(b=>b.id===o.buildingId);
   const diag=cutOpenings(b,geometry.shared,[{...o,depth:.17}]);
   const why=diag.rejected[0]?.reason??'Filtre de géométrie';
   reasons[why]=(reasons[why]??0)+1;
 }
 const keys=new Map(all.remove.map(k=>[k,0]));
 assert.equal(keys.size,all.remove.length);
 const html=await fs.readFile(path.join(__dirname,'../campus-ensemble/Campus.html'),'utf8');
 const packet=JSON.parse(html.split('id="packet-photo">')[1].split('</script>')[0]);
 const raw=gunzipSync(Buffer.from(packet.gzip,'base64'));
 const vertices=new Float32Array(raw.buffer,raw.byteOffset,raw.byteLength/4);
 const combined=[vertices,...parts.map(([color,a])=>{
   assert(/^[a-f0-9]{6}$/.test(color)&&a.length%9===0&&a.every(Number.isFinite));
   return Float32Array.from(a);
 })];
 for(const a of combined)for(let i=0;i<a.length;i+=9){
  const k=a.subarray(i,i+9).join(',');
  if(keys.has(k))keys.set(k,keys.get(k)+1);
 }
 for(const [k,n] of keys)assert.equal(n,1,'Nombre de triangles pour '+k);
 for(const [key,a] of all.add)assert(/^[a-f0-9]{6}$/.test(key)&&a.length%9===0&&a.every(Number.isFinite));
 const wall=all.add.find(([c])=>c==='cbc2b1')[1];
 assert.equal(wall.length/9-all.remove.length,16*all.accepted.length);
 const other=site.blocks.filter(b=>stats.campusIds.includes(b.id)).flatMap(b=>probes(site,b));
 const allWalls=[...walls.flat(),...other];
 console.log(JSON.stringify({test:'synthetic only',eligibleWalls:allWalls.length,eligibleBuildings:new Set(allWalls.map(r=>r.buildingId)).size,neighbouringWalls:walls.flat().length,attempts:test.length,accepted:all.accepted.length,uniqueRemoved:all.remove.length,reasons}));
 assert.equal(all.accepted.length,test.length);
}
run().catch(e=>{console.error(e.message,String(e.stack).slice(-950));process.exitCode=1});
