// Re-read STEP point lists and indices independently of the generator.
import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const here=path.dirname(fileURLToPath(import.meta.url)),file=n=>path.join(here,n);
const req=createRequire(path.resolve('package.json')),T=req('three');
const vector=p=>new T.Vector3(...p);
export function validate(slug,arcade=false,comparison){
 const text=fs.readFileSync(file(slug+'.ifc'),'utf8');
 const complete=slug==='Quartier-automatique';
 const data=comparison??(complete?JSON.parse(fs.readFileSync(file('Halle-automatique.bimaestro-site.json'),'utf8')):JSON.parse(fs.readFileSync(file(slug+'.controle.json'),'utf8')));
 const entities=new Map([...text.matchAll(/^#(\d+)=(.*);$/gm)].map(([,id,entity])=>[id,entity]));
 assert(text.includes("FILE_SCHEMA(('IFC4'))"));
 for(const [,value] of entities)for(const [,id] of value.matchAll(/#(\d+)/g))assert(entities.has(id),'Référence STEP absente');
 const rows=s=>[...s.matchAll(/\(([-0-9.E+]+),([-0-9.E+]+),([-0-9.E+]+)\)/gi)].map(m=>m.slice(1).map(Number));
 let closed=0,triangles=0,volume=0,openBase=0;
 const scene=[];
 let shortest=Infinity;
 for(const entity of entities.values()){
   if(!entity.startsWith('IFCTRIANGULATEDFACESET'))continue;
   const [,ref,flag]=entity.match(/\(#(\d+),\$,\.(T|F)\./);
   const coords=rows(entities.get(ref));
   const tris=rows(entity);
   const geo=[];
   const edges=new Set();
   let part=0;
   for(const indexes of tris){
     const pts=indexes.map(i=>coords[i-1]);
     const [a,b,c]=pts.map(vector);
     assert(a.clone().sub(b).cross(c.clone().sub(b)).length()>1e-10,'Triangle nul '+slug);
     part+=a.dot(b.clone().cross(c))/6;
     for(let i=0;i<3;i++){
       const j=(i+1)%3,l=indexes[i],r=indexes[j];
       const key=l+'>'+r,rev=r+'>'+l;
       if(flag==='T')shortest=Math.min(shortest,vector(pts[i]).distanceTo(vector(pts[j])));
       if(edges.has(rev))edges.delete(rev);
       else {assert(!edges.has(key),'Arête répétée '+key);edges.add(key)}
     }
     geo.push(...pts.flat());
   }
   if(flag==='T'){
     assert.equal(edges.size,0,'Coque ouverte');
     assert(part>0,'Orientation inverse');
     volume+=part;closed++;
   }else openBase+=edges.size;
   triangles+=tris.length;
   const geometry=new T.BufferGeometry().setAttribute('position',new T.Float32BufferAttribute(geo,3));
   const mesh=new T.Mesh(geometry,new T.MeshBasicMaterial({side:T.DoubleSide}));
   scene.push(mesh);
 }
 assert.equal(closed,complete?data.buildings.reduce((n,b)=>n+(b.facadeSolids?.length??0),0):data.building.facadeSolids.length);
 const hits=(origin,dir,far=100)=>new T.Raycaster(vector(origin),vector(dir),0,far).intersectObjects(scene,false);
 if(comparison){
   assert(closed>0);
   assert.equal(openBase,0);
   const w=data.wall,dir=[-w.uy,w.ux,0];
   const shell=scene.at(-1);
   const {east,north}=data.repere;
   // The building shell is written last. Test the actual STEP faces, omitting
   // shutters and frames, which can legitimately cross a window centre.
   for(const f of data.openings){
     const o=[w.east-east+w.ux*f.cx+w.uy,w.north-north+w.uy*f.cx-w.ux,data.base+f.cy];
     const hit=new T.Raycaster(vector(o),vector(dir),0,3).intersectObject(shell,false)[0];
     assert(hit&&Math.abs(hit.distance-1-f.depth)<.005,'Retrait de baie incorrect '+slug+' '+hit?.distance);
   }
 }else if(complete||slug.startsWith('Auto-')){
   assert(closed>0);
   assert.equal(openBase,0);
 }else if(arcade){
   assert.equal(openBase,0);
   for(const x of [-4.8,0,4.8]){
     assert.equal(hits([x,-1,2],[0,1,0]).length,0);
     assert.equal(hits([x,6,2],[0,-1,0]).length,0);
     const z=x?4.7:5.35;
     assert.equal(hits([x,-1,z-.025],[0,1,0]).length,0);
     assert(hits([x,-1,z+.025],[0,1,0]).length);
   }
   for(const x of [-7,-2.55,2.55,7])assert(hits([x,-1,2],[0,1,0]).length);
 }else if(slug.startsWith('Paris')){
   assert.equal(openBase,0);
   const w=data.building.facadeEvidence.wall;
   const z=data.building.loops[0][0][2]*.3048;
   const dir=[-w.uy,w.ux,0];
   const from=(x,h)=>[w.east-data.repere.east+w.ux*x-dir[0],w.north-data.repere.north+w.uy*x-dir[1],z+h];
   assert.equal(hits(from(0,4.5),dir,38).length,0);
   assert(hits(from(0,4.5),dir,72).length,'L’aile au fond de la cour doit subsister');
   assert(hits(from(2.6,4.5),dir,2).length);
   assert(hits(from(0,8),dir,2).length);
   assert(hits(from(0,18),dir,2).length,'Couronnement absent');
 }else if(slug.startsWith('Lyon-garde')){
   assert.equal(openBase,0);
   assert.equal(data.building.facadeEvidence.elements.filter(f=>f.kind==='garde-corps').length,5);
   assert.equal(data.building.facadeSolids.filter(s=>s.kind==='rail').length,83);
   assert(data.building.facadeSolids.filter(s=>s.kind==='metal').length>60);
 }else{
   const w=data.building.facadeEvidence.wall;
   const dir=[-w.uy,w.ux,0];
   const offset=data.building.loops[0][0][2]*.3048;
   for(const f of data.building.facadeEvidence.elements.filter(f=>f.kind==='corniche'||f.kind==='appui')){
     const o=[w.east-data.repere.east+w.ux*f.cx+w.uy,w.north-data.repere.north+w.uy*f.cx-w.ux,offset+f.cy+f.height*(f.kind==='corniche'?.34:.12)];
     const d=hits(o,dir)[0]?.distance;
     assert(Math.abs(d-(1-f.depth))<.001,'Saillie incorrecte '+f.kind+' '+d);
   }
 }
 const result={slug,closed,triangles,volume:+volume.toFixed(5),openBase,shortest:+shortest.toFixed(5)};
 console.log(result);return result;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const results=[validate('Arcades-essai',true),validate('Lyon-reliefs')];
 if(fs.existsSync(file('Paris-ENSAM-variante.ifc')))results.push(validate('Paris-ENSAM-variante'));
 if(fs.existsSync(file('Lyon-garde-corps.ifc')))results.push(validate('Lyon-garde-corps'));
 fs.writeFileSync(file('Controle-IFC.json'),JSON.stringify(results,null,2));
 if(fs.existsSync(file('Analyse-photos.json'))){
   const auto=JSON.parse(fs.readFileSync(file('Analyse-photos.json'),'utf8')).filter(f=>f.applied).map(f=>validate('Auto-'+f.tag));
   auto.push(validate('Quartier-automatique'));
   fs.writeFileSync(file('Controle-auto-IFC.json'),JSON.stringify(auto,null,2));
 }
}
