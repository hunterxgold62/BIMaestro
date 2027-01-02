'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {photo,trial,base,siteIfc,log}=require('./fit.cjs');
const file=f=>path.join(__dirname,f);
const report={};
for(const [mode,src] of Object.entries({Photos:photo,Hypotheses:trial})){
 const buildings=src.map(b=>{
   const copy={...b};
   const elements=[...(b.facadeEvidence?.elements??[])];
   if(b.estimated?.length){
     b.estimated.forEach((f,i)=>{elements[1000+i]={kind:'Baie par analogie'}});
     for(const g of b.facadeSolids)if(g.feature>=10000)elements[g.feature]={kind:'Bandeau par analogie'};
   }
   if(b.openSkin)elements[20000]={kind:'Entree cour photo'};
   copy.facadeEvidence={elements};
   return copy;
 });
 const text=siteIfc({...base,buildings,trees:[]},{manifest:{sourceOrigin:base.registration.sourceOrigin}},true);
 assert(!/NaN|undefined|Infinity/.test(text));assert(text.includes('IFC4'));
 const ids=new Set([...text.matchAll(/^#(\d+)=/gm)].map(t=>t[1]));
 for(const [,i] of text.matchAll(/#(\d+)/g))assert(ids.has(i));
 const points=new Map();
 for(const [,id,xyz] of text.matchAll(/^#(\d+)=IFCCARTESIANPOINTLIST3D\(\((.*)\)\);/gm)){
   points.set(id,xyz.split('),(').length);
 }
 let faces=0,sets=0;
 for(const [,key,indices] of text.matchAll(/IFCTRIANGULATEDFACESET\(#(\d+),\$,.\w.,\((.*?)\),\$\)/g)){
   const size=points.get(key);assert(size>2);
   for(const t of indices.matchAll(/\((\d+),(\d+),(\d+)\)/g)){
     const index=t.slice(1).map(Number);
     assert(index.every(k=>k>=1&&k<=size)&&new Set(index).size===3);
     faces++;
   }
   sets++;
 }
 assert(sets>=buildings.length&&faces>30000);
 const proxies=(text.match(/IFCBUILDINGELEMENTPROXY\(/g)||[]).length;
 assert(proxies>=buildings.length);
 report[mode]={proxies,faces,sets,bytes:Buffer.byteLength(text)};
 fs.writeFileSync(file('Campus-'+mode+'.ifc'),text);
 console.log(mode,report[mode]);
}
assert(report.Hypotheses.faces>report.Photos.faces);
const summary={photoSurvey:39,estimatedInPhotoSurvey:5,automatedGates:1,photoWindows:6,
 facades:log.length,extraFacades:log.filter(a=>a.estimated).length,extraOpenings:log.reduce((n,a)=>n+a.estimated,0),
 extraCurved:log.reduce((n,a)=>n+(a.arched||0),0),supportedPeriodic:log.filter(t=>t.timing?.score).length,
 items:trial.map((b,i)=>({id:b.id,estimated:b.estimated?.length??0,solids:b.facadeSolids?.length??0})),ifc:report};
fs.writeFileSync(file('bilan.json'),JSON.stringify(summary,null,2));
