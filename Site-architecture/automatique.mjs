// Execute from the Site viewer copy with the original exchange, roof returns
// and their Lambert 93 tile origin. No wall, feature or building IDs as input.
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
const {facadeLayer}=j('./lib/site-facades.ts');
const {revitSolids,solidFaces,finish}=j('./lib/site-facade-solids.ts');
const {siteIfc}=j('./lib/site-ifc.ts');
const [exchange,returns,e,n]=process.argv.slice(2);
const raw=JSON.parse(fs.readFileSync(exchange,'utf8'));
const ft=.3048;
assert.equal(raw.sharedCoordinates.crs,'EPSG:2154');
const {origin,xAxis:[c,s]}=raw.sharedCoordinates;
const [east,north,alt]=origin.map(x=>x*ft);
function fromRevit([x,y]){return [(c*x-s*y)*ft,(s*x+c*y)*ft]}
const rev=(x,y,z)=>[(c*x+s*y)/ft,(c*y-s*x)/ft,z].map(v=>+v.toFixed(5));
const blocks=raw.buildings.map(b=>{
 const base=b.loops[0][0][2];
 return {id:b.id,rings:b.loops.map(r=>r.map(fromRevit)),height:b.height,base,lidarKind:b.lidarKind,
   envelope:b.envelope?.map(p=>[...fromRevit(p),p[2]-base])};
});
const points=fs.readFileSync(returns);
const xyz=new Float32Array(points.buffer,points.byteOffset,points.byteLength/4);
assert.ok(Number.isFinite(+e) && Number.isFinite(+n));
for(let i=0;i<xyz.length;i+=3){xyz[i]+=+e-east;xyz[i+1]+=+n-north}
const cloud=roofIndex([xyz]),start=performance.now();
const scan=await scanFacades({blocks,east,north,alt,r:raw.radius},cloud,new AbortController().signal);
const elapsed=Math.round(performance.now()-start);
const info={buildings:blocks.length,points:cloud.count,walls:scan.walls,returns:scan.returns,elapsed,truncated:scan.truncated,detected:scan.rows.length,results:[]};
const detected=[];
for(const row of scan.rows){
 const i=blocks.findIndex(b=>b.id===row.buildingId),block=blocks[i],source=raw.buildings[i];
 const positions=Float32Array.from(block.envelope.flatMap(([x,y,z])=>[x,y,z>0?2+z*ft:0]));
 const original=new T.BufferGeometry().setAttribute('position',new T.BufferAttribute(positions.slice(),3));
 original.computeVertexNormals();
 const transform=new T.Matrix4().set(c/ft,s/ft,0,0,0,0,1/ft,block.base-2/ft,s/ft,-c/ft,0,0,0,0,0,1);
 original.applyMatrix4(transform);
 const stage=new T.Group();
 const layer=facadeLayer([block],[original],[{positions,props:{},transform}],east,north,c/ft,s/ft,ft,stage);
 const update=layer([row],false);
 const proof=update.blocks[0].architecture;
 if(!proof)continue;
 const solids=revitSolids(proof,east,north,block.base,rev);
 assert(solids.length>0);
 assert(proof.elements.every(el=>el.confidence!=='manual'&&el.kind!=='arche'&&el.kind!=='passage'));
 assert.equal(layer([]).blocks[0].architecture,undefined);
 const entry={id:source.id,wall:proof.wall,features:proof.elements.map(f=>[f.kind,+f.cy.toFixed(2),+f.width.toFixed(2),+f.depth.toFixed(3),f.support,f.hostWall]),axis:proof.courtCandidate};
 info.results.push(entry);
 source.facadeEvidence=proof;source.facadeSolids=solids;detected.push(source);
}
console.log('Scan',JSON.stringify(info).slice(0,2000));
assert(detected.length);
fs.writeFileSync(file('Analyse-automatique.json'),JSON.stringify(info,null,2));
fs.writeFileSync(file('Halle-automatique.bimaestro-site.json'),JSON.stringify(raw));
const reloaded=JSON.parse(fs.readFileSync(file('Halle-automatique.bimaestro-site.json'),'utf8'));
for(const b of reloaded.buildings){delete b.facadeSolids;delete b.facadeEvidence}
assert.deepEqual(reloaded,JSON.parse(fs.readFileSync(exchange,'utf8')));
// Preserve the original axes but keep demo IFC coordinates close to the origin.
const local={...raw,sharedCoordinates:{...raw.sharedCoordinates,origin:[0,0,0]},trees:[]};
function exportBodies(buildings,name){
  const step=siteIfc({...local,buildings},{manifest:{sourceOrigin:[0,0,0]}},true);
  assert.equal((step.match(/IFCTRIANGULATEDFACESET\(#[0-9]+,\$,[.]T[.]/g)??[]).length,buildings.reduce((n,b)=>n+(b.facadeSolids?.length??0),0));
  fs.writeFileSync(file(name),step);
}
exportBodies(detected,'Quartier-automatique.ifc');
const models=[];
async function inspect(b,options){
 const proof=b.facadeEvidence,w=proof.wall;
 const {slug,tab,name,note,info,shots,original=false}=options;
 const parts=new Map(),base=b.loops[0][0][2];
 function append(color,points){
   if(!parts.has(color))parts.set(color,[]);
   for(const p of points){
     const [x,y]=fromRevit(p),u=x-(w.east-east),v=y-(w.north-north);
     parts.get(color).push(+(u*w.ux+v*w.uy).toFixed(5),+((p[2]-base)*ft).toFixed(5),+(u*w.uy-v*w.ux).toFixed(5));
   }
 }
 append('dccfba',b.envelope);
 if(!original)for(const s of b.facadeSolids)append(finish[s.kind],solidFaces(s).flat());
 exportBodies([original?{...b,facadeEvidence:undefined,facadeSolids:undefined}:b],slug+'.ifc');
 const model={tab,name,note,info,shots,section:0,parts:[...parts],file:slug+'.ifc'};
 await render(model,shots[0],file(slug+'.png'));
 model.cover='data:image/png;base64,'+fs.readFileSync(file(slug+'.png')).toString('base64');
 models.push(model);
}
const score=b=>Number(!!b.facadeEvidence.courtCandidate)*1000+Number(b.facadeEvidence.elements.some(f=>f.kind==='fronton'))*100+b.facadeEvidence.elements.length;
const selected=detected.slice().sort((a,b)=>score(b)-score(a))[0],proof=selected.facadeEvidence;
const detail=proof.elements.find(f=>f.kind==='fronton')??proof.elements[0];
const center=detail.cy,span=Math.max(5,detail.width*1.1);
const box=new T.Box3().setFromPoints(selected.envelope.map(p=>new T.Vector3(...fromRevit(p),p[2]*ft)));
const diagonal=box.getSize(new T.Vector3()).length();
const shots=[
 {label:'Profil détecté',target:[detail.cx,center,0],span,ratio:1.55,dir:[.43,.17,1]},
 {label:'Façade',target:[0,proof.wall.height*.56,0],span:proof.wall.height*1.45,ratio:1.55,dir:[.18,.08,1]},
 {label:'Vue d’ensemble',target:[0,proof.wall.height*.55,-diagonal*.22],span:diagonal*.8,ratio:1.55,dir:[.16,1.3,1]}];
const total=info.results.flatMap(r=>r.features).length;
const description=info.walls+' pans analysés · '+info.buildings+' bâtiments\n'+total+' reliefs sur '+detected.length+' bâtiments\n'+proof.elements.length+' reliefs sur le bâtiment affiché';
await inspect(selected,{slug:'Site-automatique',tab:'Détection LiDAR',name:'Reliefs trouvés sans pointage',note:'Mur sélectionné par le moteur. '+(proof.courtCandidate?'Axe vers cour à '+proof.courtCandidate.distance.toFixed(2)+' m. Sortie non confirmée, aucun percement. ':'')+'Les saillies restent estimées.',info:description,shots});
await inspect(selected,{slug:'Site-avant',tab:'Avant',name:'Coque de départ',note:'Même bâtiment et même cadrage, sans ajout de relief.',info:'Vue de référence · '+selected.id,shots,original:true});
console.log('Résumé',description,proof.elements.map(f=>[f.kind,f.support]));
if(models.length){
 const bundle=req('esbuild').buildSync({stdin:{contents:fs.readFileSync(file('inspecter.js'),'utf8'),resolveDir:process.cwd()},bundle:true,format:'iife',platform:'browser',minify:true,write:false});
 const html=fs.readFileSync(file('inspecter.html.in'),'utf8').replace('__MODELS__',()=>JSON.stringify(models).replaceAll('<','\\u003c')).replace('__SCRIPT__',()=>bundle.outputFiles[0].text.replaceAll('</script','<\\/script'));
 fs.writeFileSync(file('Site-automatique.html'),html);
}
