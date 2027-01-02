'use strict';
const fs=require('node:fs'),path=require('node:path');
const ft=.3048,read=n=>JSON.parse(fs.readFileSync(n,'utf8'));
const input=path.resolve(__dirname,'../../Site-architecture');
const base=read(path.join(input,'Halle-automatique.bimaestro-site.json')),manual=read(path.join(input,'Halle-photos.bimaestro-site.json')),survey=read(path.join(input,'Mesures-boulevard.json'));
const root=process.argv[2],bin=n=>{const b=fs.readFileSync(path.join(root,n+'.bin'));return new Float32Array(b.buffer,b.byteOffset,b.length/4)};
const {xAxis:[c,s],origin}=base.sharedCoordinates, {sourceOrigin:o,alt}=base.registration;
const [E,N]=origin.map(x=>x*ft);
const transform=([x,y,z])=>[(o[0]*ft+c*x+s*y),(o[1]*ft-s*x+c*y),z-alt+o[2]*ft];
function points(name){
 const buffer=bin(name),cells=new Map();
 for(let i=0;i<buffer.length;i+=3){
  const pt=transform(buffer.subarray(i,i+3)),[x,y]=pt;
  if(x<-142||x>31||y<-57||y>95)continue;
  const k=Math.floor(x/4)*1000+Math.floor(y/4);
  if(!cells.has(k))cells.set(k,[]);
  cells.get(k).push(pt);
 }
 return (a,b,u,v)=>{
   const ret=[];
   for(let i=Math.floor(a/4);i<=Math.floor(u/4);i++)for(let j=Math.floor(b/4);j<=Math.floor(v/4);j++){
     const hit=cells.get(1000*i+j);if(hit)ret.push(...hit);
   }
   return ret;
 };
}
const ground=points('ground'),roof=points('roofs');
const quant=(vals,f=.5)=>[...vals].sort((a,b)=>a-b)[Math.floor((vals.length-1)*f)];
const large=manual.buildings.find(b=>b.envelopeFinishes&&b.facadeEvidence?.courtCandidate);
const row=base.buildings.filter(b=>['BATIMENT0000000241909482-0','BATIMENT0000000241909483-0','BATIMENT0000000241909057-0','BATIMENT0000000356563440-0'].includes(b.id));
const greek=row.find(b=>b.id===large.id),workshop=row.find(b=>b!==greek&&b.loops[0].length>30);
const door=read(path.join(__dirname,'../campus-monovue/site.json')).shell;
const area=l=>l.reduce((s,[x,y],i)=>s+x*l[(i+1)%l.length][1]-y*l[(i+1)%l.length][0],0);
const wallKey=(w,v)=>Math.hypot(w.east-v.east,w.north-v.north);
const norm=p=>p.map(x=>x*ft);
function wallList(b){
 const walls=[];
 for(const [court,lp] of b.loops.entries()){
 const loop=(area(lp)>0)===!court?lp:lp.slice().reverse();
 for(let i=0;i<loop.length;i++){
   const [x,y,z]=norm(loop[i]),[u,v]=norm(loop[(i+1)%loop.length]);
   const W=Math.hypot(u-x,v-y);if(W<3.2)continue;
   const dx=(u-x)/W,dy=(v-y)/W,ox=(x+u)/2,oy=(y+v)/2;
   function local([a,b,h]){
     return [(a-ox)*dx+(b-oy)*dy,(a-ox)*dy-(b-oy)*dx,h-z];
   }
   const range=[Math.min(x,u)-3,Math.min(y,v)-3,Math.max(x,u)+3,Math.max(y,v)+3];
   const floor=ground(...range).map(local).filter(([a,d])=>Math.abs(a)<W/2&&d>.45&&d<2.8);
   const land=floor.length>10?quant(floor.map(p=>p[2])):0;
   const vertical=(b.envelope||[]).map(norm).map(local).filter(([a,d,h])=>Math.abs(a)<W/2+.006&&Math.abs(d)<.005&&h>2.9);
   const height=quant(vertical.map(p=>p[2]),.12)??b.height*ft;
   const pts=roof(...range).map(local).filter(([a,d,h])=>Math.abs(a)<W/2-.16&&Math.abs(d)<.55&&h>land+.45&&h<height-.65);
   const w={east:E+c*ox-s*oy,north:N+s*ox+c*oy,width:W,height,ux:c*dx-s*dy,uy:s*dx+c*dy};
   const photo=survey.openings.filter(o=>wallKey(o.wall,w)<.12);
   walls.push({id:b.id.slice(-6)+'/'+court+'/'+i,court,i,x,y,z,u,v,W,dx,dy,ox,oy,w,photo,pts,land,nGround:floor.length,height});
 }
 }
 return walls;
}
const walls=row.map(wallList);
if(require.main===module)for(let k=0;k<row.length;k++){
  console.log(row[k].id,'(m)  XY, largeur, arase, sol, nb points muraux, photos');
  for(const a of walls[k])console.log(a.id,...[a.ox,a.oy,a.W,a.height,a.land].map(n=>n.toFixed(1)),a.pts.length,a.photo.length);
}
module.exports={ground,ft,base,manual,survey,large,row,greek,workshop,door,walls,quant,norm,wallList};
