'use strict';
const {readFile,readdir,stat,writeFile}=require('node:fs/promises');
const {join,resolve}=require('node:path');
const req=require('node:module').createRequire(resolve('package.json')), sharp=req('sharp');
const j=req('jiti').createJiti(resolve('verify-campus.cjs'),{fsCache:false});
const {sampler}=j('./lib/site-lidar.ts'), {camera,render}=j('./lib/site-panorama-projection.ts');
const {districtTargets,surroundings}=j('./lib/site-street.ts');
const deps={camera,render,surroundings,...j('./lib/site-panorama-match.ts'),...j('./lib/site-panorama-edges.ts'),...j('./lib/site-panorama-bays.ts'),...j('./lib/site-panorama-fusion.ts')};
const {scan}=require('./core.cjs');
const {target,shots,surface}=require('./control.json').lyon;
for(const k of ['heights','ground'])surface[k]=new Float32Array(Uint8Array.from(Buffer.from(surface[k],'base64')).buffer);
async function run(){
 const [q]=await scan({...deps,surroundings:()=>surface},{},[target],async c=>{
   const shot=Buffer.from(shots[target.views.indexOf(c)],'base64');
   const {data,info}=await sharp(shot).resize({width:4096}).ensureAlpha().raw().toBuffer({resolveWithObject:true});
   return {...c,width:info.width,height:info.height,pixels:new Uint8ClampedArray(data.buffer,data.byteOffset,data.byteLength)};
 });
 await writeFile(join(__dirname,'probe.json'),JSON.stringify(q,null,2));
 console.log(q.confirmed.map(o=>[o.method,o.cx,o.cy,o.correlations].join(' ')).join('\n'));
}
run().catch(e=>{console.error(e);process.exitCode=1});
