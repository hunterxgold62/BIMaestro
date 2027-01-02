// From .sites/bimaestro-site-local, using archived, rectified stereo inputs.
// No camera parameters, building IDs, ROI, or opening coordinates are set here.
import path from 'node:path';
import fs from 'node:fs';
import {deserialize} from 'node:v8';
import {inflateRawSync} from 'node:zlib';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {render} from '../rendu.mjs';
const dir=import.meta.dirname, p=n=>path.join(dir,n), ft=.3048;
const req=createRequire(path.resolve('package.json')), T=req('three');
const j=req('jiti').createJiti(path.resolve('street-check.cjs'),{fsCache:false});
const {observeWall,photoSurveys}=j('./lib/site-facade-photo-auto.ts');
const {isOpening}=j('./lib/site-architecture.ts');
const {estimatedFacades}=j('./lib/site-facade-estimate.ts');
const {facadeLayer}=j('./lib/site-facades.ts');
const {solidFaces,finish}=j('./lib/site-facade-solids.ts');
const {snapshotSite,buildExchange}=j('./lib/site-exchange.ts');
const {siteIfc}=j('./lib/site-ifc.ts');
const fromJson=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const records=fromJson('node_modules/.checks/samples.json');
const samples=fromJson(p('../Quartiers/Y-observations.json'));
const models=[], measures=[];
globalThis.fetch=()=>{throw Error('Network disabled for archived test')};
for(const [i,t] of samples.attempts.entries()){
  const data=deserialize(inflateRawSync(fs.readFileSync(p('../Quartiers/cache/Y-'+i+'.bin')).subarray(64)));
  if(!data.texture?.anchored || data.status!=='review')continue;
  const rec=records.find(r=>r.target.buildingId===t.building && r.target.views.every(v=>t.views.includes(v.id)));
  assert(rec);
  const rgba=await req('sharp')(Buffer.from(rec.png,'base64')).ensureAlpha().raw().toBuffer();
  assert(rgba.equals(Buffer.from(data.texture.pixels)));
  const {target,block,east,north,tag}=rec,w=target.wall;
  assert.deepEqual(t.views,data.viewIds);
  assert(!block.architecture&&!block.detail);
  const site={east,north,r:180,blocks:[block]};
  const obs=observeWall(target,data);
  if(!obs)continue;
  const timed=performance.now();
  const baseline=photoSurveys(site,[obs],[]).rows;
  const input=photoSurveys(site,[obs],[],true).rows;
  const positions=Float32Array.from(block.envelope.flatMap(([x,y,z])=>[x,y,z===0?0:2+z*ft]));
  const g=new T.BufferGeometry().setAttribute('position',new T.BufferAttribute(positions.slice(),3));
  g.computeVertexNormals();
  const transform=new T.Matrix4().set(1/ft,0,0,0,0,0,1/ft,block.base-2/ft,0,-1/ft,0,0,0,0,0,1);
  g.applyMatrix4(transform);
  const group=new T.Group();
  const rebuild=facadeLayer([block],[g],[{positions,props:{},transform}],east,north,1/ft,0,ft,group);
  const before=rebuild(baseline,false);
  const result=rebuild(estimatedFacades(site,structuredClone(input)),false);
  const proof=result.blocks[0].architecture;
  assert(proof?.sources.length>=2);
  assert.equal(result.infill,null);
  assert(!proof.elements.some(e=>e.confidence==='manual'));
  const all=proof.elements.filter(f=>isOpening(f.kind));
  assert(all.every(f=>f.status==='photograph'||f.imageContour||f.rise));
  assert.equal(result.surveyed,all.length);
  const elapsed=Math.round(performance.now()-timed);
  const manifest={sourceOrigin:[0,0,0],sourceDocumentId:'local-only',sharedCoordinates:{origin:[0,0,0],xAxis:[1,0,0]}};
  const snap=snapshotSite({...site,...result,a:1/ft,b:0,alt:0,group,
    terrain:new T.Mesh(new T.PlaneGeometry(360,360,4,4).rotateX(-Math.PI/2),new T.MeshLambertMaterial())},
    manifest,{id:crypto.randomUUID(),revision:1},180,[],true,'L93',[],false,undefined,true);
  const exchange=buildExchange(snap),b=exchange.buildings[0],solids=b.facadeSolids;
  assert(solids?.length);
  assert.equal(b.facadeEvidence.elements.filter(f=>isOpening(f.kind)).length,all.length);
  const out=siteIfc(exchange,snap,true);
  assert.equal(out.split(',$,.T.,(').length-1,solids.length);
  fs.writeFileSync(p(tag+'.ifc'),out);
  const parts=new Map();
  function append(color,points){
    if(!parts.has(color))parts.set(color,[]);
    const a=parts.get(color);
    for(const [x,y,z] of points){
      const u=x*ft-(w.east-east),v=y*ft-(w.north-north);
      a.push(+(u*w.ux+v*w.uy).toFixed(5),+((z-block.base)*ft).toFixed(5),+(u*w.uy-v*w.ux).toFixed(5));
    }
  }
  append('dccfba',b.envelope);
  for(const s of solids)append(finish[s.kind],solidFaces(s).flat());
  // Check real recess depth along a line away from the joinery against the
  // exported masonry alone, before adding any glass or frame solids.
  const mesh=new T.Mesh(new T.BufferGeometry().setAttribute('position',
    new T.Float32BufferAttribute(parts.get('dccfba'),3)),new T.MeshBasicMaterial({side:T.DoubleSide}));
  let recessed=0;
  for(const o of all){
    const hits=new T.Raycaster(new T.Vector3(o.cx,o.cy,1),new T.Vector3(0,0,-1)).intersectObject(mesh,false);
    if(hits.length&&hits[0].point.z<-.035&&Math.abs(hits[0].point.z+o.depth)<.025)recessed++;
  }
  const tally={};
  for(const f of proof.elements)tally[f.kind]=(tally[f.kind]||0)+1;
  const stats={tag,id:block.id,before:before.surveyed,after:all.length,additional:all.filter(f=>f.imageContour).length,
    recessed,parts:solids.length,elements:tally,fromCacheMs:elapsed,coverage:data.texture.coverage,sources:proof.sources};
  console.log(tag,JSON.stringify({...stats,sources:undefined}));
  assert.equal(recessed,all.length);
  measures.push(stats);
  const focus=proof.elements.find(f=>f.kind==='garde-corps')??proof.elements.find(f=>f.kind==='volet')??all[0];
  const y0=Math.min(...all.map(o=>o.cy-o.height*.5)),y1=Math.max(...all.map(o=>o.cy+o.height*.5));
  const span=Math.max((y1-y0)*1.12,w.width*.86);
  const shots=[
    {label:'Élévation',target:[0,w.height*.5,0],span:w.height,ratio:w.width/w.height,dir:[0,0,1]},
    {label:'Relief',target:[0,(y0+y1)/2,0],span,ratio:Math.max(.78,w.width/span*1.14),dir:[-.27,.16,1]},
    {label:'Détail',target:[focus.cx,focus.cy,0],span:4.7,ratio:1.55,dir:[-.44,.17,1]},
  ];
  const model={tab:tag,name:all.length+' ouvertures',stats,shots,section:focus.cx,parts:[...parts],
    wall:w,boxes:all.map(({cx,cy,width,height,status})=>({cx,cy,width,height,status})),file:tag+'.ifc',
    photo:'data:image/png;base64,'+rec.png};
  if(!process.argv.includes('--check')){
    for(const [k,s] of shots.entries()){
      const dest=p(tag+'-'+k+'.png');
      // Avoid computing 6k-tall portrait previews on the CPU.
      await render(model,{...s,renderWidth:Math.min(1600,Math.round(1900*s.ratio)),outputWidth:Math.min(1190,Math.round(1480*s.ratio))},dest);
      s.image='data:image/png;base64,'+fs.readFileSync(dest).toString('base64');
    }
    models.push(model);
  }
}
assert(measures.length>=2);
fs.writeFileSync(p('Mesures.json'),JSON.stringify(measures,null,2));
if(models.length){
  models.sort((a,b)=>b.stats.after-a.stats.after);
  const bundle=req('esbuild').buildSync({stdin:{contents:fs.readFileSync(p('comparer.js'),'utf8'),resolveDir:process.cwd()},bundle:true,format:'iife',platform:'browser',minify:true,write:false});
  const html=fs.readFileSync(p('comparer.in.html'),'utf8').replace('__MODELS__',()=>JSON.stringify(models).replaceAll('<','\\u003c')).replace('__SCRIPT__',()=>bundle.outputFiles[0].text.replaceAll('</script','<\\/script'));
  fs.writeFileSync(p('Facades.html'),html);
}
