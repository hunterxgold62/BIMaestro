'use strict';
const fs=require('node:fs'),path=require('node:path');
const local=f=>path.join(__dirname,f);
const {site,summary}=require('node:v8').deserialize(fs.readFileSync(local('scene.bin')));
const data=JSON.parse(fs.readFileSync(local('../../Site-architecture/Halle-automatique.bimaestro-site.json'),'utf8'));
const ft=.3048,[c,s]=data.sharedCoordinates.xAxis,[X,Y,Z]=summary.center;
const file=fs.readFileSync(process.argv[2]);
const xyz=new Float32Array(file.buffer,file.byteOffset,file.length/4);
for(let i=0;i<xyz.length;i+=3){
 xyz[i]+=652967.956-site.east;
 xyz[i+1]+=6859507.867-site.north;
}
const {hosts}=require('./plan.cjs').split(site);
const id=summary.campusIds[1],b=site.blocks.find(v=>v.id===id);
const ref=data.registration.alt+b.base*ft;
const rear=[];
const unique=new Set();
for(const [key,{wall:w}] of hosts){
 if(!key.startsWith(id+':')||unique.has(w.east)||w.width<20)continue;
 const x=w.east-site.east,y=w.north-site.north;
 const z=Z-s*x+c*y;
 if(z>-40)continue;
 unique.add(w.east);
 const spatialX=X-(c*x+s*y);
 const hits=[],all=[];
 const nx=Math.ceil((w.width-1)*2),ny=Math.max(0,Math.ceil((w.height-2)*2)),cells=new Set();
 for(let i=0;i<xyz.length;i+=3){
   const u=xyz[i]-x,v=xyz[i+1]-y,d=u*w.uy-v*w.ux,h=xyz[i+2]-ref;
   if(Math.abs(d)>.45||h<0||h>15)continue;
   const a=u*w.ux+v*w.uy+w.width/2;
   if(a<0||a>w.width)continue;
   all.push([a,h]);
   if(a<.5||a>w.width-.5||h<1||h>=w.height-1)continue;
   cells.add(Math.floor((a-.5)*2)+nx*Math.floor(2*(h-1)));
   hits.push([a,h]);
 }
 const row={id,width:w.width,height:w.height,x:spatialX,z,wall:w,samples:hits.length,cells:cells.size,total:nx*ny,coverage:cells.size/(nx*ny),all};
 rear.push(row);
 console.log(JSON.stringify({...row,all:all.length}));
}
if(rear.length!==2)throw Error('Façades arrière à réexaminer');
fs.writeFileSync(local('rear.json'),JSON.stringify(rear));
