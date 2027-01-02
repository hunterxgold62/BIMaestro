'use strict';
const fs=require('node:fs'),path=require('node:path');
const local=require('node:module').createRequire(path.join(__dirname,'../bimaestro-site-local/package.json'));
const cdt=local('cdt2d'),clean=local('clean-pslg');
const ft=.3048;
const point=([x,y,z])=>[-ft*x,ft*z,ft*y];
const file=f=>path.join(__dirname,f);
function makeGround(data,grid){
 const [X,Y,Z]=data.registration.sourceOrigin,[c,s]=data.sharedCoordinates.xAxis;
 const d=([x,y])=>Math.hypot(x-X,y-Y)*ft;
 const R=250;
 const height=(x,y)=>{
   const u=Math.min(grid.size-1.0001,Math.max(0,grid.r+ft*((x-X)*c-(y-Y)*s)-.5));
   const v=Math.min(grid.size-1.0001,Math.max(0,grid.r-ft*((x-X)*s+(y-Y)*c)-.5));
   const a=Math.floor(u),b=Math.floor(v),i=a+grid.size*b,xx=u-a,yy=v-b,g=grid.ground;
   if(![g[i],g[i+1],g[i+grid.size],g[i+grid.size+1]].every(Number.isFinite))throw Error('MNT local incomplet');
   return Z+((1-yy)*((1-xx)*g[i]+xx*g[i+1])+yy*((1-xx)*g[i+grid.size]+xx*g[i+grid.size+1]))/ft;
 };
 const boundary=Array.from({length:512},(_,i)=>[X+R/ft*Math.cos(i*Math.PI/256),Y+R/ft*Math.sin(i*Math.PI/256)]);
 const zones=[];
 function zone(name,color,loops){
   const xy=loops.flat();
   const x=xy.map(v=>v[0]),y=xy.map(v=>v[1]);
   const xmin=Math.min(...x),xmax=Math.max(...x),ymin=Math.min(...y),ymax=Math.max(...y);
   const contains=(x,y)=>{
     if(x<xmin||x>xmax||y<ymin||y>ymax)return false;
     let inside=false;
     for(const line of loops){
       let [u,v]=line.at(-1);
       for(const [a,b] of line){
         if((b>y)!==(v>y)&&x<(u-a)*(y-b)/(v-b)+a)inside=!inside;
         u=a;v=b;
       }
     }
     return inside;
   };
   zones.push({name,color,loops,contains,faces:[]});
 }
 for(const t of data.roads)zone('Voirie','9da19f',t);
 const palette=['a5b88a','78926e','d3c9b6','c8c4ba','c1af8e','b0b589','94a087'];
 for(const a of data.landscaping)zone('Occupation du sol '+a.surface,a.parkingId?'919995':palette[a.surface-1],a.loops);
 zone('Terrain','e2ded1',[boundary,...data.terrain.loops.slice(1)]);
 const main=zones.at(-1),loc=new Map(),vertices=[],edges=[];
 function add([x,y]){
   const k=x.toFixed(5)+' '+y.toFixed(5);
   if(!loc.has(k))loc.set(k,vertices.push([x,y])-1);
   return loc.get(k);
 }
 for(const {loops} of zones)for(const l of loops){
   let last=add(l.at(-1));
   for(const v of l){const id=add(v);if(id!==last)edges.push([last,id]);last=id}
 }
 for(const v of data.terrain.points)if(d(v)<R)add(v);
 // Extra samples prevent large triangles over roads or broad, sloping parcels.
 for(let i=1;i<=18000;i++){
   const x=X+R/ft*((i*.7548776662466927%1)*2-1),y=Y+R/ft*((i*.5698402909980532%1)*2-1);
   if(d([x,y])<R)add([x,y]);
 }
 clean(vertices,edges);
 let area=0,used=0;
 for(let pass=0;pass<=2;pass++){
   const points=vertices.map(([x,y])=>[x,y,height(x,y)]),extra=[];
   for(const tri of cdt(vertices,edges)){
     const face=tri.map(i=>points[i]),[a,b,c]=face;
     const x=(a[0]+b[0]+c[0])/3,y=(a[1]+b[1]+c[1])/3;
     if(!main.contains(x,y))continue;
     const surface=Math.abs((b[0]-a[0])*(c[1]-a[1])-(c[0]-a[0])*(b[1]-a[1]))*ft*ft/2;
     if(pass<2){
       if(surface>1&&Math.abs(ft*(height(x,y)-(a[2]+b[2]+c[2])/3))>.055)extra.push([x,y]);
       continue;
     }
     if(surface<1e-8)continue;
     area+=surface;used++;
     zones.find(r=>r.contains(x,y)).faces.push(face);
   }
   for(const v of extra)add(v);
 }
 const layers=new Map();
 function push(color,tri){
  if(!layers.has(color))layers.set(color,[]);
  layers.get(color).push(...tri.flatMap(point));
 }
 for(const z of zones)for(const face of z.faces)push(z.color,face);
 const low=Math.min(...boundary.map(([x,y])=>height(x,y)))-2.5/ft;
 boundary.forEach(([x,y],i)=>{
    const [u,v]=boundary[(i+1)%boundary.length];
    const a=[x,y,height(x,y)],b=[u,v,height(u,v)];
    push('b6af9d',[a,b,[u,v,low]]);push('b6af9d',[a,[u,v,low],[x,y,low]]);
 });
 const trees=data.trees.filter(t=>d(t.base)<=R);
 const wood=['74966c','88a277','698c6c','789765','86a175','96aa7b'];
 for(const [i,t] of trees.entries()){
   const [x,y,z]=t.base,r=t.radius,h=t.height;
   function profile(sections,color,n){
    const stack=sections.map(([w,v],j)=>Array.from({length:n},(_,k)=>{
     const angle=2*Math.PI*k/n+i*5.7+(j%2)*.22;
     const radius=r*w*(1+.07*Math.sin(i*31+k*11+j));
     return [x+radius*Math.cos(angle),y+radius*Math.sin(angle),z+v*h];
    }));
    for(let j=1;j<stack.length;j++)for(let k=0;k<n;k++){
      const a=stack[j-1],b=stack[j],l=(k+1)%n;
      if(sections[j-1][0])push(color,[a[k],a[l],b[l]]);
      if(sections[j][0])push(color,[a[k],b[l],b[k]]);
    }
   }
   profile([[.075,-.035],[.058,.44]],'715e48',6);
   profile([[0,.23],[.76,.32],[.99,.53],[.85,.74],[.52,.9],[0,1]],wood[(i*5)%wood.length],8);
 }
 const coords=layers.values();
 for(const arr of coords)if(!arr.every(Number.isFinite))throw Error('Coordonnée invalide');
 const stats={trees:trees.length,groundTriangles:used,area:Math.round(area),heightField:grid.size,center:point([X,Y,Z])};
 if(area<190000||area>196352)throw Error('Emprise inattendue '+area);
 return {stats,trees,parts:[...layers],zones:zones.filter(t=>t.faces.length).map(({color,name,faces})=>({color,name,faces}))};
}
async function generate(){
 const t=performance.now();
 const data=JSON.parse(fs.readFileSync(file('../../Site-architecture/Halle-automatique.bimaestro-site.json'),'utf8'));
 const {grid}=await require('../campus-ia/site-data.cjs')();
 const result=makeGround(data,grid);
 fs.writeFileSync(file('terrain.bin'),require('node:v8').serialize(result));
 console.log(result.stats,Math.round(performance.now()-t),'ms');
}
module.exports={makeGround};
if(require.main===module)generate().catch(e=>{console.error(e);process.exitCode=1});
