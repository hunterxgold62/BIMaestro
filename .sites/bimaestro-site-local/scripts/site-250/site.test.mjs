// Run from the Site workspace with vitest run --config scripts/site-250/vitest.config.mjs.
// Only the archived inputs are read from the portable viewer. No saved result,
// HTML execution, browser, network service, camera driver or Revit session.
import {it,expect,vi} from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import * as T from 'three';
import {renderControl} from './render-control.mjs';
import {streetView} from './manet.mjs';
import {writeControl} from './control-page.mjs';
// Offscreen raster operations for the orthophoto and vegetation masks.
const canvas=createRequire(import.meta.url)(process.env.SITE_CANVAS_MODULE||'@napi-rs/canvas');
vi.stubGlobal('document',{createElement(name){
  if(name!=='canvas')throw new Error('Unsupported DOM element '+name);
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
const folder=path.resolve('../../Site-architecture/Site-250m');
const compact=process.env.SITE_COMPACT==='1';
const binary=fs.readFileSync(path.join(folder,compact?'Site-v8-Paris-100m.html':process.env.SITE_LONG==='1'?'Site-v5-Paris.html':process.env.SITE_RENDER==='normal'?'Paris-normal.html':'Site-250m.html'),'utf8');
const inventory=JSON.parse(binary.match(/const data=(\{"\/local\/model\.json".*?\});\s*<\/script>/)[1]);
const data=name=>gunzipSync(Buffer.from(inventory[name][1],'base64'));
const used=new Set();
vi.stubGlobal('fetch',async(name,init)=>{
  init?.signal?.throwIfAborted();
  const entry=inventory[name];
  if(!entry)throw new Error('Resource unavailable offline: '+name);
  used.add(name);
  const stream=new Blob([Buffer.from(entry[1],'base64')]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream,{headers:{'content-type':entry[0]}});
});
vi.mock('../../lib/site-cache',async()=>import('./archive.js'));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const geo=await import('../../lib/site-context');
const {estimatedFacades}=await import('../../lib/site-facade-estimate');
const {mergedSurveys}=await import('../../lib/site-street-batch');
const {snapshotSite,buildExchange}=await import('../../lib/site-exchange');
const {localPreview}=await import('../../lib/site-local-preview');
const {fromArrayBuffer}=await import('geotiff');
const ft=.3048;
it('reconstructs the campus, opens the supported passage, restores the shell and repeats',async()=>{
  const t0=performance.now(),time={};
  const mark=key=>{time[key]=Math.round(performance.now()-t0)};
  const controller=new AbortController();
  const inputs=JSON.parse(data('/local/buildings.json'));
  expect(typeof fromArrayBuffer).toBe('function');
  expect(inputs.features.some(f=>f.envelope||f.facadeEvidence||f.facadeSolids)).toBe(false);
  vi.stubGlobal('location',{hostname:'127.0.0.1',search:'?archives-site=1'});
  vi.stubEnv('NODE_ENV','development');
  const pkg=await localPreview(controller.signal);
  const model=pkg.preview.model();model.updateMatrixWorld(true);
  const before=hash(model.children[0].geometry.attributes.position.array);
  const bounds=new T.Box3().setFromObject(model);
  mark('model');
  let r;
  await geo.progressiveSite(pkg.manifest,'L93',compact?100:250,bounds,controller.signal,true,model.children,
    (result,stage)=>{
      mark(stage);
      console.log(stage,time[stage],result.volumes,result.roofs,result.cloudPoints);
      if(stage==='complete')r=result;
    });
  if(compact){
    expect(r.cloudPoints).toBe(272796);
    expect(r.groundReturns).toBe(179778);
    expect(r.hdRadius).toBe(100);
  }else expect(r.cloudPoints).toBeGreaterThan(500000);
  expect([...used]).toContain('/local/MNT.tif');
  expect([...used]).toContain('/local/MNH.tif');
  expect(r.hd&&r.above&&!!r.map).toBe(true);
  expect(r.volumes).toBeGreaterThan(compact?20:250);
  expect(r.r).toBe(compact?100:250);
  expect(r.autoScan.failed).toBe(false);
  const run=(automatic=true,simulateLayout=true)=>{
    const source=mergedSurveys(r.autoScan.rows,[]);
    const rows=estimatedFacades({east:r.east,north:r.north,r:r.r,groundAt:r.groundAt,accesses:r.autoScan.accesses,blocks:r.blocks.map(b=>({...b}))},structuredClone(source),simulateLayout);
    const updated=r.adjustFacades(rows,false,automatic,simulateLayout);
    r.group.updateMatrixWorld(true);
    return updated;
  };
  const observed=run(true,false);
  mark('facades');
  expect(observed.infill).toBeNull();
  expect(observed.blocks.filter(b=>b.architecture?.estimatedAccess)).toHaveLength(1);
  const features=observed.blocks.flatMap(b=>b.architecture?.elements??[]);
  expect(features.filter(f=>['fenêtre','porte','vitrine'].includes(f.kind)&&f.status==='estimated'&&!f.imageContour)).toHaveLength(0);
  console.log('Mode normal',JSON.stringify({reliefs:features.length,ouvertures:observed.surveyed,
    passages:observed.blocks.filter(b=>b.architecture?.estimatedAccess).length}));
  if(compact){
    expect(hash(model.children[0].geometry.attributes.position.array)).toBe(before);
    expect(r.volumes).toBeLessThan(100);
    const restored=run(true,false);
    expect(restored.blocks.map(b=>b.architecture)).toEqual(observed.blocks.map(b=>b.architecture));
    console.log('Paris 100 m',JSON.stringify({time,volumes:r.volumes,roofs:r.roofs,wallCount:r.autoScan.walls}));
    return;
  }
  if(process.env.SITE_RENDER==='normal')
    await renderControl(r,observed,model,null,folder,'Paris-normal',false,{target:[0,7,0],span:93,dir:[-.44,.86,1],ratio:1.75,renderWidth:1920,outputWidth:1120});
  const full=run();mark('reliefs');
  const infill=full.infill;
  expect(infill.mesh.parent).toBe(full.neighbors);
  expect(infill.mesh.count).toBeGreaterThan(1000);
  expect(infill.mesh.count+(full.windows?.count??0)).toBeLessThanOrEqual(30000);
  const signature=hash(infill.mesh.instanceMatrix.array);
  const street=streetView(r);
  const {ux,uy}=street.wall, x0=street.wall.east-r.east, y0=street.wall.north-r.north;
  const frontage=[];
  const coverage={simple:infill.mesh.count,on:infill.ranges.filter(Boolean).length,
    shells:0,withOpenings:0,simpleOnly:0,mixed:0,byRadius:[],exported:0};
  for(let n=0;n<5;n++)coverage.byRadius.push({to:(n+1)*50,panels:0});
  const v=new T.Vector3(),m=new T.Matrix4();
  for(let i=0;i<infill.mesh.count;i++){
    infill.mesh.getMatrixAt(i,m);
    v.setFromMatrixPosition(m);
    const bucket=coverage.byRadius[Math.floor(Math.hypot(v.x,v.z)*ft/50)];
    if(bucket)bucket.panels++;
  }
  for(const [i,b] of full.blocks.entries()){
    if(b.lidarKind)continue;
    coverage.shells++;
    const extra=infill.ranges[i];
    const detailed=b.architecture?.elements.some(e=>['porte','fenêtre','vitrine'].includes(e.kind))||b.detail?.bays?.length;
    if(extra||detailed)coverage.withOpenings++;
    if(extra&&b.architecture)coverage.mixed++;
    if(extra&&!b.architecture)coverage.simpleOnly++;
    let count=0;
    for(let n=extra?.[0]??0;n<(extra?.[1]??0);n++){
      infill.mesh.getMatrixAt(n,m);
      v.setFromMatrixPosition(m);
      const x=(r.a*v.x+r.b*v.z)*ft*ft-x0,y=(r.b*v.x-r.a*v.z)*ft*ft-y0;
      if(Math.abs(x*uy-y*ux)<1.5 && Math.abs(x*ux+y*uy)<38)count++;
    }
    if(b.rings[0].some(([X,Y])=>Math.abs((X-x0)*uy-(Y-y0)*ux)<1.5&&Math.abs((X-x0)*ux+(Y-y0)*uy)<38))
      frontage.push({id:b.id,count,levels:b.levels,height:b.height*ft,reliefs:[...new Set(b.architecture?.elements.map(e=>e.kind))]});
    if(b.architecture?.estimatedAccess)expect(extra).toBeUndefined();
  }
  coverage.frontage=frontage;
  expect(frontage.length).toBeGreaterThanOrEqual(4);
  expect(frontage.every(row=>row.count>0)).toBe(true);
  coverage.inside250=coverage.byRadius.reduce((n,b)=>n+b.panels,0);
  coverage.outside250=coverage.simple-coverage.inside250;
  coverage.frontagePanels=frontage.reduce((n,b)=>n+b.count,0);
  console.log('Couverture',JSON.stringify(coverage));
  expect(coverage.byRadius[4].panels).toBeGreaterThan(0);
  const detailed=full.blocks.filter(b=>b.architecture);
  const openings=detailed.flatMap(b=>b.architecture.elements).filter(f=>['porte','fenêtre','vitrine'].includes(f.kind));
  const passages=detailed.filter(b=>b.architecture.estimatedAccess);
  console.log('reliefs',time.reliefs,detailed.length,openings.length,passages.map(b=>[b.id,b.architecture.estimatedAccess]));
  expect(full.neighbors?.parent).toBe(r.group);
  expect(passages).toHaveLength(1);
  const wing=passages[0],entry=wing.architecture.estimatedAccess;
  // Independent expected location for this fixture. The engine is never
  // given this identifier or any projected gate coordinates.
  expect(wing.id).toBe('BATIMENT0000000241909483-0-part-2');
  expect(wing.architecture.elements.some(f=>f.confidence==='manual')).toBe(false);
  expect(wing.architecture.sources.length).toBe(0);
  const w=entry.wall;
  expect(entry.status).toBe('estimated');
  const point=(u,d,h)=>{
    const x=w.east-r.east+u*w.ux-d*w.uy,y=w.north-r.north+u*w.uy+d*w.ux;
    return new T.Vector3(r.a*x+r.b*y,(entry.ground+h-r.alt)/ft,r.b*x-r.a*y);
  };
  function hits(layer,offset,height,reverse=false){
    const from=point(entry.cx+offset,-.6,height),to=point(entry.cx+offset,entry.distance+.6,height);
    const eye=reverse?to:from,aim=reverse?from:to;
    const ray=new T.Raycaster(eye,aim.clone().sub(eye).normalize(),0,eye.distanceTo(aim));
    return ray.intersectObjects([layer.neighbors,r.terrain,...model.children],true).map(hit=>hit.distance*ft);
  }
  const audit=layer=>{
    const tests=[];
    for(const fraction of [-.4,-.2,0,.2,.4])for(const h of [.65,1.65,entry.height-.4])for(const reverse of [false,true]){
      const intersections=hits(layer,entry.width*fraction,h,reverse);
      tests.push(intersections.length);
      if(intersections.length)console.log('Obstacle',fraction,h,reverse,intersections.slice(0,3));
    }
    const lintel=hits(layer,0,entry.height+.3);
    const side=[.45,1.1,1.7,2.1,3].flatMap(h=>[-1,1].map(s=>hits(layer,s*(entry.width/2+.24),h)));
    expect(tests.filter(n=>n>0)).toEqual([]);
    expect(lintel.length).toBeGreaterThan(0);
    expect(side.every(a=>a.length>0)).toBe(true);
    return {clear:tests.length,lintel:true,jambs:2,sideChecks:side.length};
  };
  const rays=audit(full);
  const digest=hash(full.neighbors.geometry.attributes.position.array);
  const snap=snapshotSite({...r,...full},pkg.manifest,{id:crypto.randomUUID(),revision:1},250,[],true,'L93',[],false,undefined,true);
  const exchange=buildExchange(snap);
  const without=snapshotSite({...r,...full},pkg.manifest,{id:crypto.randomUUID(),revision:1},250,[],true,'L93',[],false,undefined,true,undefined,true,false);
  expect(without.site.windows?.length??0).toBe((full.windows?.count??0)*16);
  expect(full.blocks.every((b,i)=>!infill.ranges[i]||!b.windowRange)).toBe(true);
  coverage.exported=exchange.buildings.reduce((n,b)=>n+(b.windows?.length??0),0);
  expect(coverage.exported).toBeGreaterThan(1000);
  expect(coverage.exported).toBeLessThanOrEqual(30000);
  const exported=exchange.buildings.find(b=>b.id===wing.id);
  expect(exported?.facadeEvidence?.estimatedAccess?.status).toBe('estimated');
  expect(exported.envelope?.length).toBe(wing.envelope.length);
  const [Ex,Ey,Ez]=pkg.manifest.sourceOrigin;
  const mesh=new T.BufferGeometry();
  mesh.setAttribute('position',new T.Float32BufferAttribute(exported.envelope.flatMap(([x,y,z])=>[x-Ex,z-Ez,Ey-y]),3));
  const exportedLayer={neighbors:new T.Mesh(mesh,new T.MeshBasicMaterial({side:T.DoubleSide}))};
  const exportedBase=(exported.loops[0][0][2]-Ez)*ft+r.alt;
  expect(exportedBase).toBeLessThanOrEqual(entry.ground+.001);
  expect(exportedBase+exported.height*ft).toBeCloseTo(r.alt+(wing.base+wing.height)*ft,4);
  const exportedRays=audit(exportedLayer);
  expect(exportedRays).toEqual(rays);
  if(process.env.SITE_RENDER==='1'){
    await renderControl(r,full,model,street,folder,'Manet-apres',true);
    infill.mesh.visible=false;
    try { await renderControl(r,full,model,street,folder,'Manet-avant',true); }
    finally { infill.mesh.visible=true; }
    await renderControl(r,full,model,entry,folder,'Porche-apres');
    const legacy=run(false);
    expect(hits(legacy,0,1.65).length).toBeGreaterThan(0);
    await renderControl(r,legacy,model,entry,folder,'Porche-avant');
  }
  const restored=r.adjustFacades([],true,true);
  r.group.updateMatrixWorld(true);
  const closed=hits(restored,0,1.65);
  expect(closed.length).toBeGreaterThan(0);
  expect(restored.blocks.some(b=>b.architecture?.estimatedAccess)).toBe(false);
  const repeated=run();
  expect(hash(repeated.infill.mesh.instanceMatrix.array)).toBe(signature);
  expect(hash(repeated.neighbors.geometry.attributes.position.array)).toBe(digest);
  expect(audit(repeated)).toEqual(rays);
  expect(audit(run(true,false))).toEqual(rays);
  expect(hash(model.children[0].geometry.attributes.position.array)).toBe(before);
  const info={mode:'local, sans navigateur ni Revit',timeMs:time,volumeCount:r.volumes,roofCount:r.roofs,roofPoints:r.cloudPoints,groundPoints:r.groundReturns,scan:r.autoScan.walls,
    detailed:detailed.length,openings:openings.length,curved:openings.filter(f=>f.rise).length,wing:wing.id,entry,rays,
    meshDigest:digest,coverage,restored:true,repeated:true,modelUnchanged:true,exportedRays,exportedVertices:exported.envelope.length,
    altitudeM:{recorded:r.alt+wing.base*ft,exported:exportedBase,threshold:entry.ground},inputs:[...used]};
  writeControl(process.env.SITE_RENDER==='normal'?null:folder,full.blocks,infill,info);
  expect(coverage.classification.detailed+coverage.classification.light).toBe(coverage.withOpenings);
  if(process.env.SITE_RENDER!=='normal')fs.writeFileSync(path.join(folder,'controle.json'),JSON.stringify(info,null,2));
  console.log('Reconstruction vérifiée',JSON.stringify(info));
});
