// From the Site workspace, pass the original LoD2 exchange, unmodified
// roof + terrain XYZ buffers and their Lambert tile origin (metres).
// No image registration, precomputed surveys, wall IDs or storeys as input.
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {render} from './rendu.mjs';
const here=path.dirname(fileURLToPath(import.meta.url)),file=n=>path.join(here,n);
const req=createRequire(path.resolve('package.json')),T=req('three');
const j=req('jiti').createJiti(path.resolve('local-auto.cjs'),{fsCache:false});
const {roofIndex}=j('./lib/site-cloud-index.ts');
const {scanFacades}=j('./lib/site-facade-auto.ts');
const {estimatedFacades}=j('./lib/site-facade-estimate.ts');
const {facadeLayer}=j('./lib/site-facades.ts');
const {solidFaces,finish,facadeSolids}=j('./lib/site-facade-solids.ts');
const {snapshotSite,buildExchange}=j('./lib/site-exchange.ts');
const [exchange,returns,terrainPath,e,n]=process.argv.slice(2);
const raw=JSON.parse(fs.readFileSync(exchange,'utf8'));
const ft=.3048;
assert.equal(raw.sharedCoordinates.crs,'EPSG:2154');
const {origin,xAxis:[c,s]}=raw.sharedCoordinates;
const [east,north,alt]=origin.map(x=>x*ft);
function fromRevit([x,y]){return [(c*x-s*y)*ft,(s*x+c*y)*ft]}
const blocks=raw.buildings.map(b=>{
 const base=b.loops[0][0][2];
 assert(!b.facadeEvidence&&!b.facadeSolids);
 return {id:b.id,rings:b.loops.map(r=>r.map(fromRevit)),height:b.height,base,lidarKind:b.lidarKind,
   envelope:b.envelope?.map(p=>[...fromRevit(p),p[2]-base])};
});
function cloudIndex(source){
 const points=fs.readFileSync(source);
 const xyz=new Float32Array(points.buffer,points.byteOffset,points.byteLength/4);
 assert.ok(Number.isFinite(+e) && Number.isFinite(+n));
 for(let i=0;i<xyz.length;i+=3){xyz[i]+=+e-east;xyz[i+1]+=+n-north}
 return roofIndex([xyz]);
}
const cloud=cloudIndex(returns),ground=cloudIndex(terrainPath),start=performance.now();
function groundAt(x,y){
 const zs=[];
 ground.visit(x-1,y-1,x+1,y+1,(_x,_y,z)=>zs.push(z));
 return ((zs.sort((a,b)=>a-b)[zs.length>>1]??alt)-alt)/ft;
}
const r=raw.radius,site={blocks,east,north,alt,r,groundAt};
const scan=await scanFacades(site,cloud,new AbortController().signal);
const rows=estimatedFacades(site,scan.rows);
const results=new Map();
const info={buildings:blocks.length,points:cloud.count,ground:ground.count,walls:scan.walls,returns:scan.returns,
  lidarBuildings:scan.rows.length,estimatedBuildings:0,recesses:0,solids:0,eliminated:0};
for(const row of rows){
 const block=blocks.find(b=>b.id===row.buildingId);
 const positions=Float32Array.from(block.envelope.flatMap(([x,y,z])=>[x,y,z>0?2+z*ft:0]));
 const original=new T.BufferGeometry().setAttribute('position',new T.BufferAttribute(positions.slice(),3));
 original.computeVertexNormals();
 const transform=new T.Matrix4().set(c/ft,s/ft,0,0,0,0,1/ft,block.base-2/ft,s/ft,-c/ft,0,0,0,0,0,1);
 original.applyMatrix4(transform);
 const layer=facadeLayer([block],[original],[{positions,props:{},transform}],east,north,c/ft,s/ft,ft,new T.Group());
 const update=layer([row],false);
 const item=update.blocks[0],proof=item.architecture;
 if(!proof)continue;
 assert(proof.elements.every(el=>el.confidence!=='manual'&&!el.confirmedExit));
 info.eliminated+=row.architecture.proof.elements.length-proof.elements.length;
 info.recesses+=update.surveyed;
 info.solids+=facadeSolids(proof).length;
 if(proof.elements.some(f=>f.status==='estimated'))info.estimatedBuildings++;
 results.set(item.id,item);
 assert.equal(layer([]).blocks[0].architecture,undefined);
}
assert(info.solids>0&&info.solids<=12000);
// Only take the building delta from Site. Keep the existing terrain,
// publication, trees, roads, shared coordinates and project identity intact.
const g=new T.PlaneGeometry(2*r,2*r,64,64).rotateX(-Math.PI/2);
const pos=g.attributes.position;
for(let i=0;i<pos.count;i++)pos.setY(i,groundAt(pos.getX(i),-pos.getZ(i)));
const model={...site,blocks:[...results.values()],a:c/ft,b:s/ft,group:new T.Group(),
  terrain:new T.Mesh(g,new T.MeshLambertMaterial())};
const manifest={sourceOrigin:[0,0,0],sourceDocumentId:'essai-local',sharedCoordinates:raw.sharedCoordinates};
const snap=snapshotSite(model,manifest,{id:crypto.randomUUID(),revision:1},r,[],true,'L93',[],false,undefined,true);
const {buildings}=buildExchange(snap);
let count=0;
for(const item of buildings){
 const source=raw.buildings.find(b=>b.id===item.id);
 assert(item.facadeSolids.length<=4000&&item.envelope.length<=24000);
 assert(item.facadeSolids.every(s=>s.loop.length<=32&&s.feature<item.facadeEvidence.elements.length));
 count+=item.facadeSolids.length;
 source.envelope=item.envelope;
 source.envelopeFinishes=item.envelopeFinishes;
 source.facadeSolids=item.facadeSolids;
 source.facadeEvidence=item.facadeEvidence;
}
assert.equal(count,info.solids);
info.elapsedMs=Math.round(performance.now()-start);
const score=b=>Number(!!b.facadeEvidence.courtCandidate)*1000+Number(b.facadeEvidence.elements.some(f=>f.kind==='fronton'))*400+b.facadeEvidence.elements.length;
const selected=buildings.sort((a,b)=>score(b)-score(a))[0],proof=selected.facadeEvidence;
const bays=proof.elements.filter(f=>['fenêtre','porte'].includes(f.kind));
info.selected={id:selected.id,lidar:proof.elements.filter(f=>f.status==='lidar').length,
  solids:selected.facadeSolids.length,estimatedBays:bays.filter(f=>f.status==='estimated').length,
  arches:bays.filter(f=>f.rise>0).length,doors:bays.filter(f=>f.kind==='porte').length,photos:proof.sources.length};
fs.writeFileSync(file('Halle-reliefs.bimaestro-site.json'),JSON.stringify(raw));
fs.writeFileSync(file('Controle-reliefs.json'),JSON.stringify(info,null,2));
console.log(JSON.stringify(info));
const parts=new Map(),w=proof.wall,base=selected.loops[0][0][2];
function append(color,points){
 if(!parts.has(color))parts.set(color,[]);
 for(const p of points){
   const [x,y]=fromRevit(p),u=x-(w.east-east),v=y-(w.north-north);
   parts.get(color).push(u*w.ux+v*w.uy,(p[2]-base)*ft,u*w.uy-v*w.ux);
 }
}
append('dccfba',selected.envelope);
for(const s of selected.facadeSolids)append(finish[s.kind],solidFaces(s).flat());
await render({parts:[...parts]},{target:[0,w.height*.57,0],span:w.height*1.41,ratio:2.22,dir:[.24,.11,1]},file('Reliefs-automatiques.png'));
await render({parts:[...parts]},{target:[0,w.height*.52,0],span:w.height*.9,ratio:1.55,dir:[.40,.11,1]},file('Reliefs-detail.png'));
