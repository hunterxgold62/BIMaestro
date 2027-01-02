'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const req=require('node:module').createRequire(path.resolve('package.json'));
const j=req('jiti').createJiti(path.resolve('site-ia.cjs'),{fsCache:false});
const {siteIfc}=j('./lib/site-ifc.ts');
const {joinery}=j('./lib/site-facade-joinery.ts');
const {cutOpenings}=j('./lib/site-facade-cut-openings.ts');
const {geometry}=require('./reconstruct.cjs');
const file=f=>path.join(__dirname,f);
const ft=.3048;
const report={};
for(const lot of require('./replay.json').filter(t=>t.confirmed)){
 const {k}=lot,root=process.argv[2];
 const data=JSON.parse(fs.readFileSync(path.join(root,'pilot12',k+'-model.json'),'utf8'));
 const ref=JSON.parse(fs.readFileSync(path.join(root,k.startsWith('K')?'cannes10':'urban7',k+'-reference.json'),'utf8'));
 const source=lot.rows.flatMap(row=>row.confirmed);
 const {buildings,shared}=geometry(data,source.map(o=>o.buildingId));
 shared.origin[2]=ref.alt/ft;
 let count=0;
 for(const b of buildings){
  const features=source.filter(o=>o.buildingId===b.id).sort((a,b)=>b.score-a.score).map(o=>({...o,role:'window',depth:.17,rise:0}));
  const cut=cutOpenings(b,shared,features);
  b.envelope=cut.envelope;
  const elements=[];b.facadeSolids=[];
  for(const idx of cut.accepted){
    const q=features[idx],w=q.wall;
    function pt([x,y,d]){
     return [(w.east-data.east+x*w.ux+d*w.uy)/ft,(w.north-data.north+x*w.uy-d*w.ux)/ft,(q.base+y)/ft];
    }
    const label=({'template-pair':'motif','edges-pair':'contours','edges+AI':'IA et contours','AI+AI':'IA double'})[q.method];
    elements.push({kind:'Baie '+label});
    for(const s of joinery(q,elements.length-1)){
      const [x,y,z]=s.delta;
      b.facadeSolids.push({...s,loop:s.loop.map(pt),delta:[(x*w.ux+z*w.uy)/ft,(x*w.uy-z*w.ux)/ft,y/ft]});
    }
    count++;
  }
  b.facadeEvidence={elements};
 }
 assert.equal(count,source.length);
 const text=siteIfc({crs:'EPSG:2154',sharedCoordinates:shared,buildings,trees:[]},{manifest:{sourceOrigin:[0,0,0]}},true);
 assert(!/NaN|undefined|Infinity/.test(text));assert(text.includes('IFC4'));
 const ids=new Set([...text.matchAll(/^#(\d+)=/gm)].map(t=>t[1]));
 for(const [,i] of text.matchAll(/#(\d+)/g))assert(ids.has(i));
 const points=new Map();
 for(const [,id,xyz] of text.matchAll(/^#(\d+)=IFCCARTESIANPOINTLIST3D\(\((.*)\)\);/gm)){
   points.set(id,xyz.split('),(').length);
 }
 let faces=0,sets=0;
 for(const [,key,indices] of text.matchAll(/IFCTRIANGULATEDFACESET\(#(\d+),\$,.\w.,\((.*?)\),\$\)/g)){
   const size=points.get(key);assert(size>2);
   for(const t of indices.matchAll(/\((\d+),(\d+),(\d+)\)/g)){
     const index=t.slice(1).map(Number);
     assert(index.every(k=>k>=1&&k<=size)&&new Set(index).size===3);
     faces++;
   }
   sets++;
 }
 assert(sets>=buildings.length&&faces>0);
 const proxies=(text.match(/IFCBUILDINGELEMENTPROXY\(/g)||[]).length;
 assert(proxies>=buildings.length);

 assert.equal(proxies,count+buildings.length);
 const name=({Y:'Lyon-Croix-Rousse',I:'Est-lyonnais'})[k]||k;
 report[name]={buildings:buildings.length,openings:count,proxies,faces,sets,bytes:Buffer.byteLength(text)};
 fs.writeFileSync(file(name+'-IA.ifc'),text);
}
fs.writeFileSync(file('ifc-check.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify(report));
