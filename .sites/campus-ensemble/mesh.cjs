'use strict';
const fs=require('node:fs'),path=require('node:path');
const {gunzipSync}=require('node:zlib');
const {baseline,photo,trial,T,solidFaces,finish,base,siteIfc,log}=require('./fit.cjs');
const file=n=>path.join(__dirname,n);
const ft=.3048,up=([x,y,z])=>[-ft*x,ft*z,ft*y];
const byMode={base:baseline,photo,essai:trial};
const views=[
 {label:'Les ailes du boulevard',target:[56,7,34],dir:[-.29,.38,1],span:116},
 {label:'Entrée principale',target:[55.5,10.7,85],dir:[-.29,.26,1],span:32},
 {label:'Aile et pavillon',target:[13.6,7.9,85.5],dir:[-.55,.16,1],span:22},
 {label:'Cour intérieure',target:[7.3,9.25,30.6],dir:[.24,.23,1],span:21.5,clip:27},
 {label:'Entrée de cour',target:[-23.7,4.0,9.3],dir:[-1,.095,.15],span:11.85},
 {label:'Ateliers et Halle',target:[55,5,-12],dir:[.35,.69,-1],span:105},
 {label:'Ensemble du campus',target:[54.5,5,18.3],dir:[-.35,1.56,1],span:182}
];
const v8=fs.readFileSync(file('../../Site-architecture/Site-250m/Site-v8-Paris-100m.html'),'utf8');
const item=JSON.parse(v8.match(/const data=(\{"\/local\/model\.json".*?\});\s*<\/script>/)[1])['/local/model.json'];
const model=JSON.parse(gunzipSync(Buffer.from(item[1],'base64')));
const [X,Y,Z]=model.sourceOrigin;
const source=Buffer.from(model.positions,'base64'),raw=new Float32Array(source.buffer,source.byteOffset,source.length/4);
const halle=[];
for(let i=0;i<raw.length;i+=9){
 const tri=[];
 for(let j=i;j<i+9;j+=3)tri.push(...up([X+raw[j],Y-raw[j+2],Z+raw[j+1]]));
 // Use a lightweight exterior proxy from the original mesh in the navigation layers.
 const x=tri[3]-tri[0],y=tri[4]-tri[1],z=tri[5]-tri[2],u=tri[6]-tri[0],v=tri[7]-tri[1],w=tri[8]-tri[2];
 if(Math.hypot(y*w-z*v,z*u-x*w,x*v-y*u)>.025)halle.push(...tri);
}
// Sparse holes below the roofs are filled only for displaying the terrain.
const {ground,quant}=require('./survey.cjs');
const low=-32,bot=-58,nx=88,ny=78,step=2;
const control=[];
for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
 const x=low+step*i,z=bot+step*j;
 let y;
 for(const r of [1.32,3.8,9.5,23,48]){
   const h=ground(-x-r,z-r,-x+r,z+r).filter(([a,b])=>(a+x)**2+(b-z)**2<r*r).map(p=>p[2]);
   if(h.length>2){y=quant(h);break}
 }
 control.push([x,y??0,z]);
}
const pos=(i,j)=>j*(nx+1)+i;
const terrain=[];
for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
 const a=control[pos(i,j)],b=control[pos(i+1,j)],d=control[pos(i,j+1)],c=control[pos(i+1,j+1)];
 terrain.push(...a,...c,...b,...a,...d,...c);
}
const rim=[];
function edge(i,j){
 const a=control[i],b=control[j],c=[b[0],-2.95,b[2]],d=[a[0],-2.95,a[2]];
 rim.push(...a,...b,...c,...c,...d,...a);
}
for(let i=0;i<nx;i++){edge(pos(i,ny),pos(i+1,ny));edge(pos(i+1,0),pos(i,0))}
for(let j=0;j<ny;j++){edge(pos(0,j),pos(0,j+1));edge(pos(nx,j+1),pos(nx,j))}
function plinth(b){
 const result=[];
 for(const loop of b.loops)for(let k=0;k<loop.length;k++){
  const a=up(loop[k]),b=up(loop[(k+1)%loop.length]),c=[b[0],-2.85,b[2]],d=[a[0],-2.85,a[2]];
  result.push(...a,...b,...c,...c,...d,...a);
 }
 return result;
}

function layer(blocks,mode){
 const colors=new Map();
 function add(color,t){
  if(!colors.has(color))colors.set(color,[]);
  const list=colors.get(color);
  for(const p of t)list.push(...up(p));
 }
 for(const [idx,b] of blocks.entries()){
   const light=mode==='base'||(mode==='photo'&&idx!==0&&idx!==blocks.length-1);
   const coords=b.envelope;
   for(let i=0;i<coords.length;i+=3){
     const t=coords.slice(i,i+3);
     const [a,c,d]=t;
     const normal=new T.Vector3().subVectors(new T.Vector3(...c),new T.Vector3(...a)).cross(new T.Vector3(...d).sub(new T.Vector3(...a))).normalize();
     const high=Math.min(...t.map(p=>p[2]))>b.loops[0][0][2]+3.6/ft;
     const roof=high&&Math.abs(normal.z)>.19;
     const outward=Math.abs(normal.z)<.15;
     let color=roof?(idx===0?'7a7773':'747e82'):'cbc2b1';
     if(!light&&idx===0){
       const visible=mode==='essai'||b.envelopeFinishes?.[i/3]==='1';
       if(visible&&outward)color='cfb994';
       if(roof&&(mode==='essai'||b.envelopeFinishes?.[i/3]==='2'))color='96614a';
     }
     if(mode==='essai'&&idx>0&&idx<4&&outward)color='b69e85';
     add(color,t);
   }
   if(!light)for(const s of b.facadeSolids??[]){
     const color=s.color||({glass:'354d57',rail:'333d42',stone:'d9c6a9',frame:'cfc3ae',trim:'e1d1b3',sill:'ddccae'})[s.kind]||finish[s.kind];
     add(color,solidFaces(s).flat());
   }
 }
 colors.set('e6e5df',halle);
 colors.set('c7c4b8',terrain);colors.set('b3ac9d',rim);
 colors.set('938572',blocks.slice(1,4).flatMap(plinth));
 return [...colors.entries()];
}
const count=log.reduce((a,b)=>a+b.estimated,0),n=log.filter(a=>a.estimated).length;
const stats={base:'Volumes du campus et maquette de la Halle · Porche estimé au LiDAR',
 photo:'6 baies sur la photo fournie + 39 ouvertures du relevé antérieur du boulevard, dont 5 estimées. Sélection et calage assistés.',
 essai:'Simulation · '+count+' ouvertures proposées sur '+n+' pans sans photo, en plus des 45 du mode Photos. Positions et formes à vérifier.'};
const layers=Object.fromEntries(Object.entries(byMode).map(([m,b])=>[m,layer(b,m)]));
for(const [mode,groups] of Object.entries(layers)){
 console.log(mode,groups.reduce((n,[k,v])=>n+v.length/9,0),'triangles');
 for(const [k,v] of groups)fs.writeFileSync(file('mesh-'+mode+'-'+k+'.bin'),Buffer.from(Float32Array.from(v).buffer));
}
fs.writeFileSync(file('shots.json'),JSON.stringify({views,stats,layers:Object.fromEntries(Object.entries(layers).map(([m,g])=>[m,g.map(x=>x[0])]))},null,2));
async function build(){
 const html=await require('./view.cjs')({layers,views,stats});
 fs.writeFileSync(file('Campus.html'),html);
 console.log('HTML',html.length);
}
build().catch(e=>{console.error(e);process.exitCode=1});
