// Optional offline field test. Set SITE_PANORAMAX_ARCHIVE to the original
// work directory containing pilot12, pilot14, urban7, cannes10 and street8.
// No target lists, precomputed detections or corrected images are consumed.
import {it, expect, vi} from 'vitest';
import {readFile,readdir,stat,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import sharp from 'sharp';
import {fromArrayBuffer} from 'geotiff';
import {sampler} from '../../lib/site-lidar';
import {districtTargets,targets,surroundings,cameras} from '../../lib/site-street';
import {streetBatch,streetBudgets} from '../../lib/site-street-batch';
import {streetProgress,scanStreet,progressSummary,selectedWalls} from '../../lib/site-street-progress';
import {detectPanorama} from '../../lib/site-panorama-detect';
import {observeWall,compactObservation,photoSurveys} from '../../lib/site-facade-photo-auto';
import {estimatedFacades} from '../../lib/site-facade-estimate';
import {streetGround} from '../../lib/site-facade-threshold';

const root=process.env.SITE_PANORAMAX_ARCHIVE;
const json=async (...parts)=>JSON.parse(await readFile(join(root,...parts),'utf8'));
async function cameraFiles(){
  const files=new Map();
  for(const folder of ['pilot12','pilot14']){
    const dir=join(root,folder);
    for(const name of await readdir(dir)){
      if(!/^[a-f0-9-]{36}\.jpg$/i.test(name))continue;
      const path=join(dir,name);
      if((await stat(path)).size<=20*1024*1024)files.set(name.slice(0,-4),path);
    }
  }
  return files;
}
async function district(k,files){
  const south=k.startsWith('K');
  const folder=south?'cannes10':'urban7';
  const ref=await json(folder,k+'-reference.json');
  const {east,north,r,blocks}=await json('pilot12',k+'-model.json');
  expect(Math.hypot(east-ref.x,north-ref.y)).toBeLessThan(.01);
  const imagery=await json(south?folder:'street8',k+'.json');
  const photos=imagery.features.filter(f=>files.has(f.id));
  const raster=async name=>{
    const b=await readFile(join(root,folder,k+'-'+name+'.tif'));
    const img=await (await fromArrayBuffer(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength))).getImage();
    return sampler(await img.readRasters({interleave:true}),img.getWidth(),r,img.getGDALNoData());
  };
  const [ground,aboveAt]=await Promise.all(['mnt','mnh'].map(raster));
  const site={east,north,r,blocks,aboveAt,groundAt:(x,y)=>((ground(x,y)??NaN)-ref.alt)/.3048};
  return {site,photos,name:ref.site.name};
}
async function decode(camera,files){
  const {data,info}=await sharp(files.get(camera.id)).resize({width:4096}).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  if(Math.abs(info.width-2*info.height)>4)throw Error('Non-spherical image');
  return {...camera,width:info.width,height:info.height,pixels:new Uint8ClampedArray(data.buffer,data.byteOffset,data.byteLength)};
}
function stats(site,obs){
  const {rows}=photoSurveys(site,obs,[],true);
  const proofs=rows.map(r=>r.architecture.proof);
  const features=proofs.flatMap(p=>p.elements);
  const bays=features.filter(f=>['fenêtre','porte','vitrine'].includes(f.kind));
  return {segmented:bays.filter(f=>f.segmented).length,localPairs:bays.filter(f=>f.localPair).length,mono:bays.filter(f=>f.monoDepth!=null).length,buildings:rows.length,walls:proofs.reduce((n,p)=>n+(p.photoWalls?.length??1),0),
    passages:proofs.filter(p=>p.exitEvidence).length,
    matched:bays.filter(f=>f.status==='photograph').length,
    contours:bays.filter(f=>f.imageContour).length,arches:features.filter(f=>f.kind==='archivolte').length,
    railings:features.filter(f=>f.kind==='garde-corps').length};
}
for(const k of ['Y','I','T','K','K2']){
  it.skipIf(!root)('independent 6 and 240 pair replays on original Panoramax images, '+k,async()=>{
    const files=await cameraFiles();
    const {site,photos,name}=await district(k,files);
    // Reproduce the catalogue query on the subset of locally available captures.
    // The test is conditional on this cache and cannot measure town-wide coverage.
    vi.stubGlobal('fetch',async url=>{
      const u=new URL(url);
      if(u.origin!=='https://api.panoramax.xyz'||u.pathname!=='/api/search')throw Error('Network disabled');
      const [w,s,e,n]=u.searchParams.get('bbox').split(',').map(Number);
      return Response.json({features:photos.filter(f=>{
        const [x,y]=f.geometry.coordinates;
        return x>=w&&x<=e&&y>=s&&y<=n;
      })});
    });
    try {
      const results=[];
      for(const budget of [6,240]){
        const start=performance.now(),long=budget===240,limits=streetBudgets[budget];
        const radius=Math.min(limits.radius,site.r),cancelled=new AbortController().signal;
        const deadline=AbortSignal.timeout(limits.duration);
        const {queue,failed,photos:eligible}=await districtTargets(site,cancelled,()=>{},{radius,courtyard:true,long});
        expect(failed).toBe(0);
        const failures=[],reasons={},checks=[],pairs=[];
        const batch=await streetBatch(site,queue,[],budget,cancelled,deadline,async (t,signal)=>{
          const ids=t.views.map(c=>c.id);
          pairs.push(ids);
          try{
            const views=await Promise.all(t.views.map(v=>decode(v,files)));
            const data=detectPanorama(t.wall,views,surroundings(site,t),true,true,long);
            signal.throwIfAborted();
            const row=observeWall(t,data);
            if(!row){reasons[data.message]=(reasons[data.message]||0)+1;return;}
            if(!long)return row;
            const compact=compactObservation(row);
            expect(compact.data.texture).not.toHaveProperty('pixels');
            expect(compact.data).not.toHaveProperty('preview');
            for(const multi of [true,false]){
              const asRows=obs=>photoSurveys(site,[obs],[],multi).rows.map(r=>r.architecture.proof);
              expect(asRows(compact)).toEqual(asRows(row));
            }
            return compact;
          }catch(e){failures.push([ids,String(e).slice(0,320)]);throw e}
        },obs=>checks.push(obs.length));
        const report={k,name,radius,budget,images:cameras(photos).length,eligible,
          queue:queue.length,attempted:batch.attempted,failed:batch.failed,retries:batch.retries,
          accepted:batch.observed.length,distinctPhotos:new Set(pairs.flat()).size,
          ...stats(site,batch.observed),seconds:+((performance.now()-start)/1000).toFixed(2),reasons,failures};
        console.log('Field replay',JSON.stringify(report));
        if (process.env.SITE_REPLAY_OUTPUT) {
          const {rows}=photoSurveys(site,batch.observed,[],true);
          const {east,north,r}=site;
          const blocks=site.blocks.filter(b=>rows.some(row=>row.buildingId===b.id));
          const fitted=estimatedFacades(site,structuredClone(rows),false);
          const grades={};
          for(const row of rows){
            const wall=row.architecture.proof.wall;
            const block=blocks.find(b=>b.id===row.buildingId);
            const points=Math.ceil(wall.width/.20);
            grades[row.buildingId]=Array.from({length:points+1},(_,i)=>{
              const x=wall.width*(i/points-.5);
              return [x,streetGround(site,block,wall,x)];
            });
          }
          // Retain geometric evidence only, never raw or rectified pixels.
          for (const row of rows) expect(row.architecture.texture).toBeUndefined();
          await writeFile(join(process.env.SITE_REPLAY_OUTPUT,k+'-'+budget+'.json'),
            JSON.stringify({east,north,r,blocks,rows,report,fitted,grades}));
        }
        expect(failures).toEqual([]);
        expect(batch.timedOut).toBe(false);
        expect(batch.attempted).toBeLessThanOrEqual(budget);
        expect(batch.attempted).toBe(Math.min(budget,queue.length+batch.retries));
        expect(checks).toEqual(batch.observed.map((_,i)=>i+1));
        if(long)for(const {target} of batch.observed)for(const view of target.views)
          expect(Math.hypot(view.east-site.east,view.north-site.north)).toBeLessThanOrEqual(radius);
        results.push(report);
      }
      if(k==='Y'){
        expect(results[1].attempted).toBeGreaterThan(results[0].attempted);
        expect(results[1].matched).toBeGreaterThan(0);
      }
    }finally{vi.unstubAllGlobals()}
  },480000);
}

for(const key of ['Y','T','K','K2','I'])it.skipIf(!root||!process.env.SITE_COMPACT)('compact session on archived multiview photos '+key,async()=>{
  const files=await cameraFiles();
  const {site,photos,name}=await district(key,files);
  vi.stubGlobal('fetch',async()=>Response.json({features:photos}));
  const cancel=new AbortController().signal;
  try{
    const catalogue=await districtTargets(site,cancel,()=>{},{radius:Math.min(100,site.r),courtyard:true,long:true,quick:true});
    const progress=streetProgress(site,catalogue,[]);
    const pairs=[];
    await scanStreet(site,progress,48,2,cancel,AbortSignal.timeout(180000),async(target,signal,slot,report)=>{
      const views=await Promise.all(target.views.map(v=>decode(v,files)));
      const data=detectPanorama(target.wall,views,surroundings(site,target),true,true,true,true);
      pairs.push([target.buildingId,Math.round(target.wall.width),Math.round(target.wall.height),data.reason??'accepted',data.matches,data.openings.length,data.contours?.filter(f=>f.segmented).length??0,data.localPair??false]);
      if(data.reason)report(data.reason);
      const obs=observeWall(target,data);
      if(obs)return compactObservation(obs);
    },()=>{});
    const result=stats(site,selectedWalls(progress));
    if (process.env.SITE_REPLAY_OUTPUT) {
      const {rows}=photoSurveys(site,selectedWalls(progress),[],true);
      const {east,north,r}=site;
      const blocks=site.blocks.filter(b=>rows.some(row=>row.buildingId===b.id));
      const fitted=estimatedFacades(site,structuredClone(rows),false);
      const grades={};
      for(const row of rows){
        const wall=row.architecture.proof.wall;
        const block=blocks.find(b=>b.id===row.buildingId);
        const points=Math.ceil(wall.width/.20);
        grades[row.buildingId]=Array.from({length:points+1},(_,i)=>{
          const x=wall.width*(i/points-.5);
          return [x,streetGround(site,block,wall,x)];
        });
      }
      // Retain geometric evidence only, never raw or rectified pixels.
      for (const row of rows) expect(row.architecture.texture).toBeUndefined();
      await writeFile(join(process.env.SITE_REPLAY_OUTPUT,key+'-48'+'.json'),
        JSON.stringify({east,north,r,blocks,rows,report:{...result,summary:progressSummary(progress)},fitted,grades}));
    }
    console.log('RESULT',JSON.stringify({name,key,summary:progressSummary(progress),result,pairs}));
    expect(progress.completed).toBeLessThanOrEqual(48);
    expect(progress.issues.processing).toBe(0);
    if(key==='Y')expect(result.matched).toBeGreaterThan(0);
  }finally{vi.unstubAllGlobals()}
},240000);

it.skipIf(!root||!process.env.SITE_LONG)('replays a real pair in the shipped worker and reuses both JPEGs',async()=>{
  const {emittedWorker}=await import('./emitted-worker.mjs');
  const files=await cameraFiles();
  const {site,photos}=await district('Y',files);
  const worker=await emittedWorker('../../Site-architecture/Site-250m/'+
    (process.env.SITE_COMPACT?'Site-v8-Paris-100m.html':'Site-v5-Crepy.html'),files);
  vi.stubGlobal('fetch',async()=>Response.json({features:photos}));
  try{
    const {queue}=await districtTargets(site,new AbortController().signal,()=>{},{radius:site.r,courtyard:true,long:true});
    expect(queue.length).toBeGreaterThan(0);
    for(const target of queue){
      const surface=surroundings(site,target);
      const result=await worker.observe(target,surface);
      if(!result)continue;
      const rows=photoSurveys(site,[result],[],true).rows;
      if(!rows.length)continue;
      const before=worker.reads();
      expect(before).toBeGreaterThanOrEqual(2);
      const repeat=await worker.observe(target,surface);
      expect(worker.reads()).toBe(before);
      expect(repeat).toEqual(result);
      const views=await Promise.all(target.views.map(v=>decode(v,files)));
      const original=observeWall(target,detectPanorama(target.wall,views,surface,true,true,true,process.env.SITE_COMPACT==='1'));
      expect(rows).toEqual(photoSurveys(site,[original],[],true).rows);
      return;
    }
    throw Error('Aucune paire utilisable dans le worker exporté');
  }finally{vi.unstubAllGlobals()}
},240000);

/** Offline algorithm check only. No import, derived assets or BIM output.
 * The local OSM-FR corpus is outside the IGN-only automatic import path. */
it.skipIf(!root||!process.env.SITE_COMPACT)('registration pilot on archived Paris panoramas',async()=>{
  const files=await cameraFiles();
  const {site,photos,name}=await district('T',files);
  const shots=cameras(photos).filter(f=>Math.hypot(f.east-site.east,f.north-site.north)<=site.r);
  const queue=targets(site,shots).slice(0,24);
  const pairs=[];
  for(const t of queue){
    const views=await Promise.all(t.views.map(v=>decode(v,files)));
    const data=detectPanorama(t.wall,views,surroundings(site,t),true,true,true,process.env.SITE_V6!=='1');
    pairs.push([Math.round(t.wall.width),Math.round(t.wall.height),data.reason??'accepted',data.matches,data.openings.length,data.openings.filter(o=>o.confidence==='strong').length,data.contours?.length??0,data.partial??false,data.contours?.filter(f=>f.segmented).length??0,data.localPair??false]);
  }
  expect(pairs.length).toBeGreaterThan(0);
  console.log('RESULT',JSON.stringify({name,photos:shots.length,pairs}));
},300000);
