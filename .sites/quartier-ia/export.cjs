'use strict';
// Local IFC4 context only. Do not include any project mesh or source document.
// The input geometry is in internal feet. Site converts it to metres exactly once.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const assert=require('node:assert/strict');
const ft=.3048;
const file=f=>path.join(__dirname,f);
const read=f=>JSON.parse(fs.readFileSync(file(f),'utf8'));
const packageDir=file('../bimaestro-site-local');
const local=require('node:module').createRequire(path.join(packageDir,'package.json'));

function exporter(){
 // Use the district's actual clipped terrain in place of Site's interactive
 // on-demand terrain mesher. Keep the existing IFC structure and placements.
 const pathIFC=path.join(packageDir,'lib/site-ifc.ts');
 const raw=fs.readFileSync(pathIFC,'utf8');
 const gate='const terrain=buildingsOnly?[]:terrainMesh(data,s);';
 assert(raw.includes(gate)&&raw.includes('finish[solid.kind],solidFaces(solid)'));
 const moduleText=raw.slice(0,raw.indexOf('function ground('))+raw.slice(raw.indexOf('export function siteIfc('));
 const source=moduleText.replace(gate,'const terrain=buildingsOnly?[]:data.zones;')
   .replace('finish[solid.kind],solidFaces(solid)','solid.color||finish[solid.kind],solidFaces(solid)');
 const compiled=local('esbuild').buildSync({stdin:{contents:source,resolveDir:path.dirname(pathIFC),loader:'ts'},
   bundle:true,define:{global:'globalThis'},format:'iife',globalName:'siteWriter',target:'es2022',platform:'browser',write:false,minify:true});
 const context=vm.createContext({crypto:require('node:crypto').webcrypto,console,TextEncoder,TextDecoder},{codeGeneration:{strings:false,wasm:false}});
 new vm.Script(compiled.outputFiles[0].text).runInContext(context);
 return context.siteWriter.siteIfc;
}

function courtyard(door){
 // Reproduce the measured state of campus-ensemble/fit.cjs only. The older
 // speculative facade generator is never invoked and its files stay intact.
 const selection=read('../campus-ensemble/selection.json');
 const ref=selection.records.find(r=>r.index===selection.selected)?.result;
 assert(ref?.ok&&ref.id===door.id);
 const porch=require('../campus-monovue/model.cjs').model({shell:door},ref.analysis);
 const {origin:[e,n,h],axis:[ux,uy]}=porch;
 const place=([x,y,z])=>[e+(x*ux+z*uy)/ft,n+(x*uy-z*ux)/ft,h+y/ft];
 let lastWindow=-1;
 const elements=porch.cuts.map(()=>({kind:'Fenetre porche photo'}));
 const face=elements.push({kind:'Parement entree de cour'})-1;
 const gate=elements.push({kind:'Passage et portail estimes'})-1;
 const solids=porch.boxes.map(b=>{
   const {x,y,z,w,h,d,color,type}=b;
   if(type==='Vitrage')lastWindow++;
   const isWindow=/^(Vitrage|Dormant|Meneau|Appui|Larmier|Barreau de baie|Lisse)$/.test(type);
   const feature=isWindow?lastWindow:/portail|^Seuil|latérale|Tableau|Remplissage/.test(type)?gate:face;
   assert(elements[feature]);
   const start=place([x,y,z]),end=place([x,y,z+d]);
   return {feature,kind:type==='Vitrage'?'glass':/portail|Barreau/.test(type)?'rail':/Brique/.test(type)?'stone':'sill',
     color:color.slice(1),loop:[start,place([x+w,y,z]),place([x+w,y+h,z]),place([x,y+h,z])],delta:end.map((a,k)=>a-start[k])};
 });
 assert.equal(lastWindow+1,6);assert.equal(porch.cuts.length,6);assert(porch.gate.present);
 return {id:door.id,envelope:porch.triangles.flatMap(t=>t.points.map(place)),
   facadeSolids:solids,facadeEvidence:{elements},openSkin:true};
}

function audit(text,expected){
 assert(text.startsWith('ISO-10303-21;')&&text.endsWith('END-ISO-10303-21;'));
 assert(text.includes("FILE_SCHEMA(('IFC4'))")&&text.includes('IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)'));
 assert(!/NaN|undefined|Infinity|sourceDocumentId|publicationId|\.rvt\b|\bC:\\/i.test(text));
 const entities=new Map(),vertices=new Map(),objects=new Map(),guids=new Set();
 const bounds={min:[Infinity,Infinity,Infinity],max:[-Infinity,-Infinity,-Infinity]};
 let sets=0,triangles=0,pointCount=0,terrainTable,terrainTriangles=0;
 for(const line of text.split('\n')){
   if(!line.startsWith('#'))continue;
   const head=/^#(\d+)=(\w+)\(/.exec(line);
   assert(head&&line.endsWith(');'));
   const [,id,name]=head;
   assert(!entities.has(id));entities.set(id,name);
   if(name==='IFCCARTESIANPOINTLIST3D'){
      let n=0;
      for(const [,a,b,c] of line.matchAll(/\((-?\d+\.\d+),(-?\d+\.\d+),(-?\d+\.\d+)\)/g)){
        const xyz=[+a,+b,+c];
        for(let i=0;i<3;i++){
          assert(Number.isFinite(xyz[i]));
          bounds.min[i]=Math.min(bounds.min[i],xyz[i]);bounds.max[i]=Math.max(bounds.max[i],xyz[i]);
        }
        n++;
      }
      assert(n>=3);vertices.set(id,n);pointCount+=n;terrainTable??=id;
   }else if(name==='IFCTRIANGULATEDFACESET'){
      const [,ref]=line.match(/FACESET\(#(\d+),/);
      const n=vertices.get(ref);
      assert(n>2);
      let count=0;
      for(const [,a,b,c] of line.matchAll(/\((\d+),(\d+),(\d+)\)/g)){
         assert(+a>=1&&+b>=1&&+c>=1&&+a<=n&&+b<=n&&+c<=n&&a!==b&&b!==c&&a!==c);
         count++;
      }
      assert(count>0);sets++;triangles+=count;
      if(ref===terrainTable)terrainTriangles+=count;
   }else if(name==='IFCBUILDINGELEMENTPROXY'){
      const [,guid,label]=line.match(/PROXY\('([^']+)',\$,'([^']+)'/);
      assert(guid.length===22&&!guids.has(guid));guids.add(guid);objects.set(id,label);
   }
 }
 for(const [,ref] of text.matchAll(/#(\d+)/g))assert(entities.has(ref),'Référence IFC absente '+ref);
 const containment=text.split('\n').find(line=>line.includes('=IFCRELCONTAINEDINSPATIALSTRUCTURE('));
 const refs=[...containment.matchAll(/#(\d+)/g)].slice(1,-1).map(t=>t[1]);
 assert.equal(refs.length,objects.size);
 assert.equal(new Set(refs).size,objects.size);
 assert(refs.every(id=>objects.has(id)));
 const names=[...objects.values()];
 const count=re=>names.filter(v=>re.test(v)).length;
 const check={buildings:count(/^Batiment /),trees:count(/^Arbre /),zones:count(/^(Voirie|Terrain|Occupation du sol)/),
    openings:count(/^(Fenetre|fenetre|porte) /),passages:count(/^Passage et portail/),profiles:count(/ - profil estime - /)};
 assert.deepEqual(check,expected);
 assert.equal(objects.size,check.buildings+check.trees+check.zones+check.profiles);
 return {entities:entities.size,proxies:objects.size,sets,triangles,points:pointCount,terrainTriangles,bounds,check,bytes:Buffer.byteLength(text)};
}

async function run(){
 const {site,geometry,stats}=await require('./geometry.cjs').buildDistrict();
 const ref=read('../../Site-architecture/Halle-automatique.bimaestro-site.json');
 const measured=read('../../Site-architecture/Halle-photos.bimaestro-site.json');
 const garden=require('node:v8').deserialize(fs.readFileSync(file('terrain.bin')));
 const door=read('../campus-monovue/site.json').shell;
 const extra=require('./lidar-extra.cjs').extraParts();
 const campus=new Set(stats.campusIds);
 const large=measured.buildings.find(o=>o.envelopeFinishes&&o.facadeEvidence?.courtCandidate);
 const entrance=courtyard(door);
 const surveyed=large.facadeEvidence.elements.filter(e=>['fenêtre','porte'].includes(e.kind));
 assert.equal(surveyed.length,39);
 const byId=new Map(ref.buildings.map(b=>[b.id,b]));
 let added=0,old=0;
 const buildings=geometry.buildings.map(b=>{
    if(b.id===door.id)return entrance;
    const source=b.id===large.id?large:byId.get(b.id);
    const elements=(source.facadeEvidence?.elements??[]).map(e=>({kind:e.kind+(['fenêtre','porte'].includes(e.kind)?e.status==='photograph'?' photo':' estime':'')}));
    const solids=[...(source.facadeSolids??[])];
    if(!campus.has(b.id))old+=elements.length;
    const more=extra.byBuilding.get(b.id);
    if(more){
      assert(!campus.has(b.id));
      const offset=elements.length;
      for(const e of more.elements)elements.push({kind:e.kind+' LiDAR'});
      for(const s of more.solids)solids.push({...s,feature:s.feature+offset});
      added+=more.elements.length;
    }
    for(const s of solids)assert(elements[s.feature]);
    return {id:b.id,envelope:b.envelope,facadeSolids:solids,facadeEvidence:{elements}};
 });
 assert.equal(old,68);assert.equal(added,extra.stats.moulures+extra.stats.corniches);
 const {zones,trees}=garden;
 const profileCount=buildings.reduce((n,b)=>n+new Set(b.facadeSolids.map(s=>s.feature)).size,0);
 const sourceOrigin=ref.registration.sourceOrigin;
 const sharedCoordinates=ref.sharedCoordinates;
 const model={sharedCoordinates,crs:sharedCoordinates.crs,buildings,trees,zones};
 const text=exporter()(model,{manifest:{sourceOrigin}});
 for(const refId of [ref.sourceDocumentId,ref.publicationId,ref.revision])if(typeof refId==='string'&&refId.length>10)assert(!text.includes(refId));
 const initial=[site.east,site.north,ref.registration.alt];
 assert(text.includes('IFCCARTESIANPOINT(('+initial.map(n=>n.toFixed(5)).join(',')+'))'));
 const expected={buildings:238,trees:trees.length,zones:zones.length,openings:45,passages:1,profiles:profileCount};
 const checks=audit(text,expected);
 assert(Math.abs(checks.terrainTriangles-garden.stats.groundTriangles)<16);
 const report={
    file:'Quartier-250m.ifc',schema:'IFC4',units:'metres',crs:sharedCoordinates.crs,origin:initial,
    radius:site.r,projectGeometryIncluded:false,objectType:'IfcBuildingElementProxy',nativeRevitTest:false,
    buildings:buildings.length,terrain:garden.stats,terrainZones:zones.length,trees:trees.length,
    previousOpenings:{boulevardObserved:surveyed.filter(e=>e.status==='photograph').length,boulevardEstimated:surveyed.filter(e=>e.status==='estimated').length,porch:6},
    passage:{count:1,openSkin:true},neighbourProfiles:{previous:old,additional:added,total:old+added,extra:extra.stats},
    checks
 };
 fs.writeFileSync(file(report.file),text);
 assert.equal(fs.readFileSync(file(report.file),'utf8'),text);
 fs.writeFileSync(file('ifc-check.json'),JSON.stringify(report,null,2));
 console.log(JSON.stringify(report));
}
run().catch(e=>{console.error(e.message,String(e.stack).slice(-900));process.exitCode=1});
