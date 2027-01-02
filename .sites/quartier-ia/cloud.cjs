'use strict';
const fs=require('node:fs'),path=require('node:path');
const local=f=>path.join(__dirname,f);
const {site,summary}=require('node:v8').deserialize(fs.readFileSync(local('scene.bin')));
const data=JSON.parse(fs.readFileSync(local('../../Site-architecture/Halle-automatique.bimaestro-site.json'),'utf8'));
const rear=JSON.parse(fs.readFileSync(local('rear.json')));
const ft=.3048,[c,s]=data.sharedCoordinates.xAxis,[X,Y,Z]=summary.center;
const file=fs.readFileSync(process.argv[2]);
const xyz=new Float32Array(file.buffer,file.byteOffset,file.length/4);
const ref=data.registration.alt+bBase(rear[0].id);
function bBase(id){return site.blocks.find(v=>v.id===id).base*ft}
const count=JSON.parse(fs.readFileSync(local('lidar250.json'))).summary.within;
const points=new Int16Array(3*count);
let from=0,to=points.length;
function inStrip(x,y,z){
  const h=z-ref;
  for(const {wall:w} of rear){
    const u=x-(w.east-site.east),v=y-(w.north-site.north);
    if(Math.abs(u*w.uy-v*w.ux)>.45||h<1||h>=w.height-1)continue;
    if(Math.abs(u*w.ux+v*w.uy)<=(w.width-1)/2)return true;
  }
  return false;
}
for(let k=0;k<xyz.length;k+=3){
 const x=Math.fround(xyz[k]+652967.956-site.east),y=Math.fround(xyz[k+1]+6859507.867-site.north),z=xyz[k+2];
 if(Math.hypot(x,y)>250)continue;
 const j=inStrip(x,y,z)?(to-=3):(from+=3)-3;
 const vec=[X-c*x-s*y,Y+z-data.registration.alt,Z-s*x+c*y];
 for(let i=0;i<3;i++){
   const cm=Math.round(vec[i]*100);
   if(!Number.isFinite(cm)||Math.abs(cm)>32767)throw Error('Hors repère');
   points[j+i]=cm;
 }
}
if(to!==from)throw Error('Incohérence de comptage');
const marks=count-to/3;
const packet={count,marks,gzip:require('node:zlib').gzipSync(Buffer.from(points.buffer),{level:6}).toString('base64')};
fs.writeFileSync(local('cloud.json'),JSON.stringify(packet));
console.log('Nuage',count,marks,packet.gzip.length);