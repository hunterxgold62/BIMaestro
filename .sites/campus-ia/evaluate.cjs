'use strict';
const fs=require('node:fs'),path=require('node:path');
const req=require('node:module').createRequire(path.resolve('package.json')),sharp=req('sharp');
const model=require('./objects.cjs')(require('./model.json'));
const j=req('jiti').createJiti(path.resolve('test-detector.cjs'),{fsCache:false});
const {maskView}=j('./lib/site-mask.ts');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
async function main(){
 const entries=read('node_modules/.checks/samples.json').map(({tag,png,target})=>({tag,photo:Buffer.from(png,'base64'),wall:target.wall}));
 if(process.argv[2])entries.push({tag:'porche',photo:process.argv[2],wall:read(path.resolve('../campus-monovue/site.json')).shell.facadeEvidence.estimatedAccess.wall});
 let report={};
 for(const {photo,tag,wall} of entries){
  const {data:rgb,info:{width:W,height:H}}=await sharp(photo).removeAlpha().toColourspace('srgb').raw().toBuffer({resolveWithObject:true});
  const m=wall.width,n=tag==='porche'?H*m/W:wall.height;
  const start=performance.now();
  const detected=model.recognise?model.recognise(rgb,W,H,m,n):model.detect(rgb,W,H,m,n,.76);
  const old=maskView({width:m,height:n},rgb,W,H)?.boxes??[];
  const result={wall,detected,ms:Math.round(performance.now()-start),old};
  report[tag]=result;
  console.log(tag,old.length,detected.length,result.ms+'ms');
  if(tag==='porche')console.log(detected.map(b=>[b.x,b.y,b.w,b.h,+b.score.toFixed(2)]));
 }
 // Load manual labels only after all images have been processed.
 const reference=read(path.resolve('../../Site-architecture/pointages.json')).Y_1;
 const truth=reference.points.filter(t=>t[0]==='fenêtre').map(([,l,t,r,b])=>({x:l,y:t,w:r-l,h:b-t}));
 const {wall,old,detected}=report.Y_1;
 const [W,H]=reference.dimensions;
 const original=old.map(o=>({x:W*(.5+(o.cx-o.width*.5)/wall.width),y:H*(1-(o.cy+o.height*.5)/wall.height),w:o.width*W/wall.width,h:o.height*H/wall.height}));
 function score(list){
   const work=list.filter(b=>b.y+b.h*.5>=Math.min(...truth.map(q=>q.y))&&b.y+b.h*.5<=Math.max(...truth.map(q=>q.y+q.h)));
   const options=[];
   for(const a of work)for(const b of truth){
     const x=Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x),y=Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y),area=x*y;
     if(x<=0||y<=0)continue;
     const iou=area/(a.w*a.h+b.w*b.h-area);
     if(iou>=.5)options.push({a,b,iou});
   }
   const used=new Set(),matched=new Set();
   for(const p of options.sort((a,b)=>b.iou-a.iou)){
     if(matched.has(p.a)||used.has(p.b))continue;
     matched.add(p.a);used.add(p.b);
   }
   return {references:truth.length,detected:work.length,true:matched.size,notMatched:work.length-matched.size};
 }
 report.metrics={mask:score(original),objects:score(detected)};
 console.log(report.metrics);
 fs.writeFileSync(path.join(__dirname,'evaluation.json'),JSON.stringify(report,null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1});
