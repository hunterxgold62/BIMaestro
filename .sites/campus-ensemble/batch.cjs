// Batch test. No filename or coordinates are used to pick an image.
'use strict';
const fs=require('node:fs/promises'),p=require('node:path');
const sharp=require('node:module').createRequire(p.resolve('package.json'))('sharp');
const {analyse}=require('../campus-monovue/detector.cjs');
const {model}=require('../campus-monovue/model.cjs');
const site=require('../campus-monovue/site.json');
const {performance}=require('node:perf_hooks');
async function batch(input){
 const start=performance.now();
 const records=[],photos=[];
 for(const file of input){
   const s=await fs.stat(file);
   if(s.isDirectory())photos.push(...(await fs.readdir(file)).filter(x=>/\.(jpe?g|png|webp)$/i.test(x)).sort().map(f=>p.join(file,f)));
   else photos.push(file);
 }
 if(!photos.length)throw Error('Aucun cliché');
 const candidates=site.context.filter(b=>b.facadeEvidence?.estimatedAccess?.method==='lidar-paired-ground');
 for(const [index,file] of photos.entries()){
   const t=performance.now();
   const {data,info}=await sharp(file).removeAlpha().toColourspace('srgb').raw().toBuffer({resolveWithObject:true});
   const results=[];
   for(const shell of candidates){
     const detected=analyse(data,info.width,info.height,shell.facadeEvidence.estimatedAccess);
     if(!detected.ok){results.push({ok:false,reason:detected.reason});continue}
     const result=model({shell},detected);
     const support=Math.min(detected.s.n,detected.t.n);
     const strength=support/(1+Math.abs(detected.offset)*2);
     results.push({ok:true,id:shell.id,score:strength,cuts:result.cuts,gate:result.gate,analysis:detected});
   }
   const usable=results.filter(a=>a.ok);
   records.push({index,timeMs:Math.round(performance.now()-t),result:usable.length===1?usable[0]:{ok:false,reason:usable.length?'Plusieurs murs compatibles':results[0]?.reason||'Aucun porche dans le relevé'}});
 }
 const accepted=records.filter(r=>r.result.ok).sort((a,b)=>b.result.score-a.result.score);
 const timeMs=Math.round(performance.now()-start);
 const summary={inputs:photos.length,hosts:candidates.length,selected:accepted[0]?.index??null,timeMs,records};
 await fs.writeFile(p.join(__dirname,'selection.json'),JSON.stringify(summary,null,2));
 console.log('Sélection',summary.selected,'sur',summary.inputs,'en',timeMs,'ms');
 console.log(records.map(r=>[r.index,r.result.id,r.result.cuts?.length,r.result.reason]));
}
batch(process.argv.slice(2)).catch(e=>{console.error(e);process.exitCode=1});
