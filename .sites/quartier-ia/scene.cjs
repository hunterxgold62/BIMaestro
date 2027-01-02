'use strict';
const fs=require('node:fs'),path=require('node:path'),v8=require('node:v8');
const req=require('node:module').createRequire(path.join(__dirname,'../bimaestro-site-local/package.json'));
const file=f=>path.join(__dirname,f);
const read=f=>fs.readFileSync(file(f));
const shots=JSON.parse(read('../campus-ensemble/shots.json')),base=JSON.parse(read('../../Site-architecture/Halle-automatique.bimaestro-site.json'));
const {buildDistrict}=require('./geometry.cjs');
const {extraParts}=require('./lidar-extra.cjs');
function campus(m){
 return shots.layers[m].filter(k=>!['c7c4b8','b3ac9d'].includes(k)).map(k=>{
   const b=read('../campus-ensemble/mesh-'+m+'-'+k+'.bin');
   return [k,new Float32Array(b.buffer,b.byteOffset,b.byteLength/4)];
 });
}
const trees=['715e48','74966c','88a277','698c6c','789765','86a175','96aa7b'];
async function main(){
 const start=performance.now();
 const district=await buildDistrict(),{stats,site,geometry}=district;
 const terrain=v8.deserialize(read('terrain.bin'));
 const extra=extraParts();
 const [X,Y,Z]=stats.center,[c,s]=geometry.shared.xAxis;
 const ortho=Buffer.from(base.orthophoto.jpeg,'base64');
 const {data:rgb,info:{width:n}}=await req('sharp')(ortho).removeAlpha().raw().toBuffer({resolveWithObject:true});
 // Classify roof material colours from interior samples of the georeferenced orthophoto.
 // Recolour whole triangles only, preserving exact coordinates and occluded roof shapes.
 function roofs(groups){
  const out=[],byColor=new Map();
  for(const [color,a] of groups){
   if(!['747e82','7a7773','96614a'].includes(color)){out.push([color,a]);continue}
   for(let i=0;i<a.length;i+=9){
    const tones=[];
    for(const [u,v] of [[.33,.33],[.22,.55],[.55,.22],[.22,.22],[.17,.4],[.4,.17],[.4,.4]]){
     const x=a[i]*(1-u-v)+a[i+3]*u+a[i+6]*v-X,z=a[i+2]*(1-u-v)+a[i+5]*u+a[i+8]*v-Z;
     const px=Math.floor(n*(.5-(x*c+z*s)/500)),py=Math.floor(n*(.5+(x*s-z*c)/500));
     if(px<0||py<0||px>=n||py>=n)continue;
     const k=3*(py*n+px),r=rgb[k],g=rgb[k+1],b=rgb[k+2];
     if(g>r+6||r+g+b<200)continue;
     tones.push(r-g>18&&r-b>24?(r<161?0:1):r+g+b>520?4:r+g+b<365?2:3);
    }
    const tone=tones.sort()[Math.floor(tones.length/2)];
    const hex=tones.length<3?color:['a06d5c','b18169','747e82','959b9e','b0afab'][tone];
    if(!byColor.has(hex))byColor.set(hex,[]);
    const vals=byColor.get(hex);
    for(let k=i;k<i+9;k++)vals.push(a[k]);
   }
  }
  return [...out,...byColor];
 }
 const common=[...terrain.parts,...roofs(district.parts.filter(([k])=>['747e82','cbc2b1'].includes(k)))];
 const layers={
  base:[...common,...roofs(campus('base'))],
  photo:[...common,...roofs(campus('photo')),...district.parts.filter(([k])=>!['747e82','cbc2b1'].includes(k)),...extra.parts]
 };
 const views=[
  {label:'Quartier · 250 m',target:[X,1,Z],dir:[-.19,.94,-1],span:442},
  {label:'Ateliers · arrière',target:[47,6,-48],dir:[-.04,.24,-1],span:58,clip:17},
  {label:'Ateliers · accès et rue',target:[110,8,-48],dir:[.08,.14,-1],span:32,clip:13},
  {label:'Halle · rue Édouard-Manet',target:[-21,7,-18],dir:[-1,.16,-.07],span:44,clip:17},
  {...shots.views[4],clip:15},{...shots.views[1],clip:37},
  {...shots.views[6],label:'Campus · côté boulevard'},
  {label:'Plan du quartier',target:[X,0,Z],dir:[.00001,1,.00001],span:522}
 ];
 const summary={...stats,terrain:terrain.stats,additional:extra.stats,reliefTotal:stats.neighbourProfiles+extra.stats.corniches+extra.stats.moulures,
   elapsedMs:Math.round(performance.now()-start),triangles:Object.fromEntries(Object.entries(layers).map(([m,l])=>[m,l.reduce((s,[,v])=>s+v.length/9,0)]))};
 fs.writeFileSync(file('scene.bin'),v8.serialize({layers,site,geometry,views,summary,trees}));
 fs.writeFileSync(file('district.json'),JSON.stringify(summary,null,2));
 console.log(JSON.stringify(summary));
}
main().catch(e=>{console.error(e);process.exitCode=1});
