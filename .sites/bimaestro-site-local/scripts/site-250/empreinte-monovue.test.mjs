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
it.runIf(compact&&process.env.SITE_MONOVUE==='1')('extrait le support local et le relief du campus',async()=>{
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

  const snap=snapshotSite({...r,...observed},pkg.manifest,{id:crypto.randomUUID(),revision:1},100,[],true,'L93',[],false,undefined,true);
  const exchange=buildExchange(snap);
  const wing=observed.blocks.find(b=>b.architecture?.estimatedAccess);
  const shell=exchange.buildings.find(b=>b.id===wing.id);
  if(!shell?.envelope)throw Error('Missing host');
  const terrain=r.terrain.geometry;
  const seg=terrain.parameters.widthSegments, stride=Math.max(1,Math.floor(seg/108));
  const coords=[],[X,Y,Z]=pkg.manifest.sourceOrigin;
  r.terrain.updateWorldMatrix(true,false);
  for(let i=0;i<=seg;i+=stride)for(let j=0;j<=seg;j+=stride){
    const v=new T.Vector3().fromBufferAttribute(terrain.attributes.position,i*(seg+1)+j).applyMatrix4(r.terrain.matrixWorld);
    coords.push([X+v.x,Y-v.z,Z+v.y].map(t=>+t.toFixed(4)));
  }
  const data9={ground:{n:Math.sqrt(coords.length),coords},time,volumes:r.volumes,roofs:r.roofs,walls:r.autoScan.walls,cloudPoints:r.cloudPoints,passages:r.autoScan.accesses,observed:features.length,shell,context:exchange.buildings};
  fs.writeFileSync(path.resolve('../campus-monovue/site.json'),JSON.stringify(data9));
  if(process.env.SITE_MONOVUE_VERIFY==='1'){
    // Run the adapters from the actual standalone HTML against Site's real
    // scene graph, including both photo and V8 camera controls.
    const {runInNewContext}=await import('node:vm');
    const page=fs.readFileSync(path.resolve('../campus-monovue/Site-Paris.html'),'utf8');
    const js=page.slice(page.indexOf('const mv9Receive='),page.indexOf('function onSite({ result, error, phase }, host, frame)'));
    const controls={},get=id=>controls[id]??={hidden:true,dataset:{},setAttribute(key,v){this[key]=v}};
    const receive=runInNewContext(js+'\nmv9Receive',{...T,document:{getElementById:get},performance,setTimeout:()=>null});
    const camera=new T.PerspectiveCamera(54,1.7,.1,2500);
    const frame=(eye,target)=>{camera.position.copy(eye);camera.lookAt(target);camera.updateMatrixWorld(true)};
    async function testLayer(scene,proof=false){
      r.group.updateMatrixWorld(true);
      const n=scene.neighbors;
      expect(n.userData.mv9).toBeTruthy();
      receive({...r,...scene},'complete',{camera},frame);
      r.group.updateMatrixWorld(true);
      const group=n.children.find(c=>c.name.includes('monovue'));
      expect(group,get('progress9').textContent).toBeTruthy();
      get('front9').onclick();
      expect(get('mv9').hidden).toBe(false);
      const [old,now,boxes]=group.children;
      expect(boxes.count).toBeGreaterThan(100);
      expect(now.visible&&boxes.visible&&!old.visible).toBe(true);
      const study=JSON.parse(fs.readFileSync(path.resolve('../campus-monovue/controle.json'),'utf8'));
      const hits=[];
      for(const win of study.cuts){
        const pane=group.localToWorld(new T.Vector3(win.x+win.w*.27,win.y+win.h*.51,-win.recess-.009));
        const projection=pane.clone().project(camera);
        expect(Math.max(Math.abs(projection.x),Math.abs(projection.y))).toBeLessThan(1);
        const dir=pane.clone().sub(camera.position).normalize();
        const ray=new T.Raycaster(camera.position,dir);
        const hit=ray.intersectObjects([n,r.terrain,...model.children],true).find(h=>h.object.visible);
        hits.push([projection.toArray().slice(0,2).map(d=>+d.toFixed(2)),hit?.object===boxes,hit?.instanceId]);
      }
      console.log('Rayons caméra',JSON.stringify(hits));
      expect(hits.every(x=>x[1])).toBe(true);
      const shoot=async title=>{
        if(!proof||process.env.SITE_MONOVUE_RENDER!=='1')return;
        const {renderControl:renderTest}=await import('./rendu-monovue.mjs');
        await renderTest(r,scene,model,study.access,path.resolve('../campus-monovue'),title);
      };
      await shoot('Campus-apres');
      get('base9').onclick();await shoot('Campus-avant');expect(old.visible&&!now.visible&&!boxes.visible).toBe(true);
      get('photo9').onclick();expect(!old.visible&&now.visible&&boxes.visible).toBe(true);
      get('grille9').onclick();expect(group.children[2].count).toBeLessThan(boxes.count);
      get('grille9').onclick();expect(group.children[2].count).toBe(boxes.count);
      get('porch9').onclick();expect(r.trees.visible).toBe(false);
      get('zone9').onclick();
      get('initial9').onclick();expect(group.children.length).toBe(3);
    }
    await testLayer(observed,true);
    await testLayer(run(true,false));
  }
});
