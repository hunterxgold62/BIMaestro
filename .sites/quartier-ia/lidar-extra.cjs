'use strict';
// Consume the class-6 returns only after lidar250.cjs has audited the source.
// Point clouds prove an elevation peak, not the ornamental profile or depth.
const path=require('node:path');
const local=require('node:module').createRequire(path.join(__dirname,'../bimaestro-site-local/package.json'));
const j=local('jiti').createJiti(path.join(__dirname,'../bimaestro-site-local/package.json'),{fsCache:false});
const {revitSolids,solidFaces}=j('./lib/site-facade-solids.ts');
const raw=require('./lidar250.json');
const ref=require('../../Site-architecture/Halle-automatique.bimaestro-site.json');
function extraParts(){
 const ft=.3048,[X,Y,Z]=ref.registration.sourceOrigin,[c,s]=ref.sharedCoordinates.xAxis;
 const rev=(x,y,z)=>[X+(x*c+y*s)/ft,Y+(-x*s+y*c)/ft,Z+z].map(v=>Math.round(v*1e5)/1e5);
 const view=([x,y,z])=>[-ft*x,ft*z,ft*y];
 const byBuilding=new Map(),parts=new Map(),stats={buildings:0,moulures:0,corniches:0,depthMeasured:0,triangles:0,echoes:0};
 for(const {buildingId:id,wall:w,element:e} of raw.extra){
   if(raw.campus.includes(id)||!['moulure','corniche'].includes(e.kind)||e.support<25||
      !(e.projection<=.35&&e.projection>=.09)||e.width<2||Math.hypot(w.east-raw.east,w.north-raw.north)>250)continue;
   const b=ref.buildings.find(o=>o.id===id);
   if(!b||!b.envelope?.length)continue;
   // Do not add a relief to a side hidden by an adjacent volume.
   function interior([x,y],loop){
     let inside=false;
     for(let i=0,k=loop.length-1;i<loop.length;k=i++){
       const [u,v]=loop[i],[a,t]=loop[k];
       if((v>y)!==(t>y)&&x<(a-u)*(y-v)/(t-v)+u)inside=!inside;
     }
     return inside;
   }
   const z=b.loops[0][0][2]+e.cy/ft;
   const isHidden=[-.4,-.2,0,.2,.4].some(f=>{
     const u=e.cx+f*e.width;
     const at=rev(w.east-raw.east+u*w.ux+.5*w.uy,w.north-raw.north+u*w.uy-.5*w.ux,0);
     return ref.buildings.some(n=>n.id!==id&&n.loops[0][0][2]+n.height>z&&interior(at,n.loops[0])&&
       !n.loops.slice(1).some(l=>interior(at,l)));
   });
   if(isHidden)continue;
   const row=byBuilding.get(id)??{elements:[],solids:[]};
   const next={...e,hostWall:w};
   const solids=revitSolids({wall:w,elements:[next]},raw.east,raw.north,b.loops[0][0][2]-Z,rev);
   if(!solids.length)continue;
   for(const solid of solids){
      const color=solid.kind==='stone'?'d9c6a9':'e1d1b3';
      if(!parts.has(color))parts.set(color,[]);
      for(const tri of solidFaces(solid)){
         const coords=tri.flatMap(view);
         if(coords.length!==9||!coords.every(Number.isFinite))throw Error('Profil LiDAR non fini');
         parts.get(color).push(...coords);stats.triangles++;
      }
      row.solids.push({...solid,feature:row.elements.length});
   }
   row.elements.push(next);byBuilding.set(id,row);
   stats[e.kind==='corniche'?'corniches':'moulures']++;stats.echoes+=e.support;
   if(e.depthStatus==='lidar')stats.depthMeasured++;
 }
 stats.buildings=byBuilding.size;
 return {parts:[...parts.entries()],byBuilding,stats};
}
module.exports={extraParts};
if(require.main===module)console.log(JSON.stringify(extraParts().stats));
