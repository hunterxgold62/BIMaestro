import {createRequire} from 'node:module';
import path from 'node:path';
import fs from 'node:fs/promises';
import {performance} from 'node:perf_hooks';
import {render} from '../../Site-architecture/rendu.mjs';
import {analyse} from './detector.cjs';
import {model,reference} from './model.cjs';
import toIfc from './ifc.cjs';
import assert from 'node:assert/strict';
const here=import.meta.dirname,file=n=>path.resolve(here,n);
const req=createRequire(file('../bimaestro-site-local/package.json')),sharp=req('sharp'),T=req('three');
const start=performance.now();
const site=JSON.parse(await fs.readFile(file('site.json'),'utf8'));
if(!process.argv[2])throw Error('Indiquer une photo de face comme premier argument');
const {data,info:{width,height}}=await sharp(process.argv[2]).removeAlpha().toColourspace('srgb').raw().toBuffer({resolveWithObject:true});
const access=site.shell.facadeEvidence.estimatedAccess;
const detection=analyse(data,width,height,access);
const elapsed=Math.round(performance.now()-start);
if(!detection.ok)throw Error(detection.reason);
const study=model(site,detection);
const {boxes,triangles,existing,W,H}=study;
console.log({elapsed,boxes:boxes.length,bays:study.cuts.length,gate:study.gate});
const ifc=toIfc(boxes,triangles);
await fs.writeFile(file('Entree.ifc'),ifc);
const summary={building:site.shell.id,site:site.time,elapsed,access,analysis:detection,cuts:study.cuts,gate:study.gate,count:boxes.length,courses:study.courses,
  pose:{originFeet:study.origin,axisXY:study.axis,up:'Z'},units:'m'};
await fs.writeFile(file('controle.json'),JSON.stringify(summary,null,2));
function mesh(tris,boxes){
  const palette=new Map();
  function add(color,xyz){
    if(!palette.has(color))palette.set(color,[]);
    const a=palette.get(color);for(const n of xyz)a.push(n);
  }
  for(const t of tris)add(t.color,t.points.flat());
  const cube=new T.BoxGeometry().toNonIndexed().attributes.position.array;
  for(const {color,x,y,z,w,h,d} of boxes){
    const points=[];
    for(let i=0;i<cube.length;i+=3)points.push(x+(cube[i]+.5)*w,y+(cube[i+1]+.5)*h,z+(cube[i+2]+.5)*d);
    add(color,points);
  }
  return {parts:[...palette.entries()].map(([k,v])=>[k.substring(1),v])};
}
const real=mesh(triangles,boxes),before=mesh(existing,[]);
const shot={target:[W*.5,H*.603,-1.8],span:10.5,dir:[.24,.17,1],ratio:1.98,renderWidth:2550,outputWidth:1540};
if(!process.argv.includes('--fast')){
  await render(real,shot,file('Apres.png'));
  await render(before,shot,file('Avant.png'));
  await render(real,{...shot,target:[study.gate.x||W/2,3.25,0],dir:[-.40,.10,1],ratio:1.55,span:7.3,renderWidth:2100,outputWidth:1400},file('Entree.png'));
}

await import('./pack.mjs');
