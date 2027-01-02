// Recompute Site from the embedded IGN data only. No HTML execution or network.
import {it,expect,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createRequire} from 'node:module';
import {Box3} from 'three';

const canvas=createRequire(import.meta.url)(process.env.SITE_CANVAS_MODULE||'@napi-rs/canvas');
vi.stubGlobal('document',{createElement(name){
  if(name!=='canvas')throw Error('Unsupported DOM element '+name);
  return canvas.createCanvas(1,1);
}});
vi.stubGlobal('createImageBitmap',async(blob,options)=>{
  const image=await canvas.loadImage(Buffer.from(await blob.arrayBuffer()));
  const copy=canvas.createCanvas(image.width,image.height);
  const drawing=copy.getContext('2d');
  if(options?.imageOrientation==='flipY'){drawing.translate(0,image.height);drawing.scale(1,-1)}
  drawing.drawImage(image,0,0);
  copy.close=()=>{};
  return copy;
});
const html=readFileSync('../../Site-architecture/Site-250m/'+(process.env.SITE_LONG==='1'?'Site-v5-Crepy.html':'Crepy-Pasteur.html'),'utf8');
const archive=JSON.parse(html.match(/const data=(\{"\/local\/model\.json".*?\});\s*<\/script>/)[1]);
const data=name=>gunzipSync(Buffer.from(archive[name][1],'base64'));
const used=new Set();
vi.stubGlobal('fetch',async(name,init)=>{
  init?.signal?.throwIfAborted();
  used.add(name);
  if(!archive[name])throw Error('Resource unavailable offline: '+name);
  const stream=new Blob([Buffer.from(archive[name][1],'base64')]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream,{headers:{'content-type':archive[name][0]}});
});
vi.mock('../../lib/site-cache',async()=>import('./archive.js'));
const {progressiveSite}=await import('../../lib/site-context');
const {estimatedFacades}=await import('../../lib/site-facade-estimate');
const {mergedSurveys}=await import('../../lib/site-street-batch');
const {localPreview}=await import('../../lib/site-local-preview');

it('reconstructs Pasteur, keeps the nearest house and does not invent its windows',async()=>{
  const started=performance.now(),ms={};
  const meta=JSON.parse(data('/local/meta.json'));
  const {features}=JSON.parse(data('/local/buildings.json'));
  expect(meta.noCloud).toBe(true);
  expect(features).toHaveLength(49);
  expect(features.some(f=>f.envelope||f.facadeEvidence||f.facadeSolids)).toBe(false);
  vi.stubGlobal('location',{hostname:'127.0.0.1',search:'?archives-site=1'});
  vi.stubEnv('NODE_ENV','development');
  const {signal}=new AbortController();
  const pkg=await localPreview(signal);
  const model=pkg.preview.model();
  model.updateMatrixWorld(true);
  let r;
  await progressiveSite(pkg.manifest,'L93',meta.radius,new Box3().setFromObject(model),signal,true,model.children,
    (result,stage)=>{
      ms[stage]=Math.round(performance.now()-started);
      if(stage==='complete')r=result;
    });
  const run=()=>{
    const source=mergedSurveys(r.autoScan.rows,[]);
    const rows=estimatedFacades({east:r.east,north:r.north,r:r.r,groundAt:r.groundAt,accesses:r.autoScan.accesses,blocks:r.blocks.map(b=>({...b}))},structuredClone(source),false);
    return r.adjustFacades(rows,false,true);
  };
  const full=run();
  ms.facades=Math.round(performance.now()-started);
  if(process.env.SITE_RENDER==='normal'){
    const {renderControl}=await import('./render-control.mjs');
    await renderControl(r,full,model,null,'../../Site-architecture/Site-250m','Crepy-Pasteur',false,
      {target:[0,3,0],span:32,dir:[-.44,.86,1],ratio:1.75,renderWidth:1920,outputWidth:1120});
  }
  const blocks=full.blocks.map((b,i)=>{
    const range=full.infill?.ranges[i];
    const simple=range?range[1]-range[0]:0;
    const elements=b.architecture?.elements??[];
    const detailed=elements.filter(e=>['porte','fenêtre','vitrine'].includes(e.kind)).length;
    return {id:b.id,simple,detailed,reliefs:[...new Set(elements.map(e=>e.kind))],
      roofVertices:b.envelope?.length??0,levels:b.levels};
  });
  // This IGN footprint lies 32 cm from the geocoded point. Its ID is used
  // solely as an independent assertion, never as input to reconstruction.
  const nearest=blocks.find(b=>b.id.startsWith('BATIMENT0000000317733749-'));
  const detailed=blocks.reduce((sum,b)=>sum+b.detailed,0);
  const simple=blocks.reduce((sum,b)=>sum+b.simple,0);
  console.log('Crépy',JSON.stringify({ms,used:[...used],center:r.center,volumes:r.volumes,
    roofs:r.roofs,fitted:r.fitted,cloudPoints:r.cloudPoints,covered:blocks.filter(b=>b.simple+b.detailed>0).length,
    detailedBlocks:blocks.filter(b=>b.detailed).length,simple,detailed,nearest,issues:r.issues}));
  expect([...used].every(name=>name in archive)).toBe(true);
  expect([...used]).toEqual(expect.arrayContaining(['/local/ortho.jpg','/local/MNT.tif','/local/MNH.tif']));
  expect(r.r).toBe(75);
  expect(r.east).toBeCloseTo(meta.east,3);
  expect(r.north).toBeCloseTo(meta.north,3);
  expect(r.hdRadius).toBe(75);
  expect(r.hd&&r.above&&!!r.map).toBe(true);
  expect(r.center).toBeCloseTo(98.67,0);
  expect(r.cloudPoints).toBe(0);
  expect(r.volumes).toBe(features.length);
  expect(r.roofs).toBeGreaterThan(0);
  expect(r.autoScan.failed).toBe(false);
  expect(nearest).toBeDefined();
  expect(nearest.roofVertices).toBeGreaterThan(0);
  expect(nearest.levels).toBe(2);
  expect(nearest.detailed).toBe(0);
  expect(nearest.reliefs).toEqual([]);
  expect(full.neighbors.parent).toBe(r.group);
  expect(simple+detailed).toBe(0);
  expect(full.windows).toBeNull();
  expect(full.infill).toBeNull();
  const shell=full.neighbors.geometry.attributes.position.array.slice();
  // The explicit simulation must not wrap this house in openings either.
  const alternate=estimatedFacades({east:r.east,north:r.north,r:r.r,groundAt:r.groundAt,blocks:r.blocks.map(b=>({...b}))},[],true);
  const simulated=r.adjustFacades(alternate,false,true,true);
  const index=simulated.blocks.findIndex(b=>b.id===nearest.id);
  expect(index).toBeGreaterThanOrEqual(0);
  expect(simulated.blocks[index].architecture).toBeUndefined();
  expect(simulated.blocks[index].windowRange).toBeUndefined();
  expect(simulated.infill?.ranges[index]).toBeUndefined();
  const repeated=run();
  expect(repeated.windows).toBeNull();
  expect(repeated.infill).toBeNull();
  expect(repeated.neighbors.geometry.attributes.position.array).toEqual(shell);
});
