import type { PanoramaWall } from './site-panorama-projection';

export type Access = {
  wall: PanoramaWall;
  cx: number;
  width: number;
  height: number;
  distance: number;
  ground: number;
  front: number;
  back: number;
  low: number;
};
type Block = {id:string; rings:number[][][]; height:number; base:number; lidarKind?:string};
type Echo = {u:number; depth:number; z:number};
const {abs, min, max, hypot, floor} = Math;
const foot = 0.3048;

// Coordinates are local projected metres. Class 2 and class 6 elevations
// share an absolute datum. A Revit block's base is relative to the project.
function index(points:Float32Array) {
  const size=8;
  const bins=new Map<string,number[]>();
  for(let i=0;i+2<points.length;i+=3) {
    if(!Number.isFinite(points[i]+points[i+1]+points[i+2]))continue;
    const key=floor(points[i]/size)+','+floor(points[i+1]/size);
    const bin=bins.get(key);
    if(bin)bin.push(i);
    else bins.set(key,[i]);
  }
  return (a:number[],b:number[],ux:number,uy:number)=>{
    const rows:Echo[]=[];
    const x=(a[0]+b[0])/2,y=(a[1]+b[1])/2;
    const half=hypot(a[0]-x,a[1]-y);
    for(let i=floor((min(a[0],b[0])-2)/size);i<=floor((max(a[0],b[0])+2)/size);i++)
      for(let j=floor((min(a[1],b[1])-2)/size);j<=floor((max(a[1],b[1])+2)/size);j++)
        for(const k of bins.get(i+','+j)??[]){
          const dx=points[k]-x,dy=points[k+1]-y;
          const depth=ux*dy-uy*dx, u=ux*dx+uy*dy;
          if(abs(u)<half&&abs(depth)<=1.8)rows.push({u,depth,z:points[k+2]});
        }
    return rows;
  };
}

function median(values:number[]){
  values.sort((a,b)=>a-b);
  return values[values.length>>1]??NaN;
}

// Rare oblique ground returns can enter an undercroft at both ends.
// Split by projected station rather than by point density (flight strips).
function runs(ground:Echo[]) {
  const groups:Echo[][]=[];
  for(const p of ground.filter(e=>e.depth>=.39&&e.depth<=1.6).sort((a,b)=>a.u-b.u)){
    const row=groups[groups.length-1];
    if(!row||p.u-row[row.length-1].u>1.55)groups.push([p]);
    else row.push(p);
  }
  return groups.filter(row=>row.length>=4&&row[row.length-1].u-row[0].u>=1.55);
}

// Require actual ground at the approach and a suspended horizontal band
// above the same gap. A hole in the cloud is never evidence by itself.
function endEvidence(soil:Echo[],wall:Echo[],left:number,right:number) {
  const inside=(p:Echo)=>p.u>=left&&p.u<=right;
  const outside=soil.filter(p=>inside(p)&&p.depth<-.18);
  if(outside.length<5)return;
  const floorZ=median(outside.map(p=>p.z));
  const entering=soil.filter(p=>inside(p)&&p.depth>=.39&&abs(p.z-floorZ)<.35);
  if(entering.length<4||!entering.some(p=>p.depth>.58)||
     new Set(entering.map(p=>floor((p.u-left)*2))).size<3)return;
  const high=wall.filter(p=>inside(p)&&abs(p.depth)<.35&&p.z>=floorZ+2.25&&p.z<=floorZ+6.35);
  high.sort((a,b)=>a.z-b.z);
  let lip:Echo|undefined;
  for(let i=0;i<high.length;){
    let lo=Infinity,hi=-Infinity,j=i;
    for(;j<high.length&&high[j].z<=high[i].z+.22;j++){
      lo=min(lo,high[j].u);
      hi=max(hi,high[j].u);
    }
    if(j-i>=3&&hi-lo>(right-left)*.3){lip=high[i];break}
    i++;
    // Starting another bracket at exactly the same elevation adds no support.
    while(i<j&&high[i].z===high[i-1].z)i++;
  }
  if(!lip)return;
  const low=wall.filter(p=>abs(p.depth)<.45&&p.z>floorZ+.4&&p.z<lip.z-.32);
  if(low.some(inside))return;
  return {floorZ,lip:lip.z,count:entering.length,flank:low.length};
}

// An access is inferred, never a surveyed tunnel or proof of walkability.
// Limit inference to short, free-standing cross sections with two parallel
// exposed walls. A single unambiguous span is returned per block.
export function detectAccess(blocks:Block[],east:number,north:number,ground:Float32Array,roofs:Float32Array):Map<string,Access>{
  const found=new Map<string,Access>();
  if(!ground.length||!roofs.length||!Number.isFinite(east+north))return found;
  const soil=index(ground),surface=index(roofs);
  for(const block of blocks){
    if(block.lidarKind||block.rings.length!==1||!Number.isFinite(block.height+block.base)||block.height*foot<3)continue;
    const r=block.rings[0].slice();
    if(r.length===5&&hypot(r[0][0]-r[4][0],r[0][1]-r[4][1])<.001)r.pop();
    if(r.length!==4||!r.every(([x,y])=>Number.isFinite(x+y)&&max(abs(x),abs(y))<10000))continue;
    if(r.reduce((s,[x,y],i)=>s+x*r[(i+1)%4][1]-y*r[(i+1)%4][0],0)<0)r.reverse();
    const candidates:Access[]=[];
    for(let k=0;k<2;k++){
      const a=r[k],b=r[k+1],c=r[k+2],d=r[(k+3)%4];
      const width=hypot(b[0]-a[0],b[1]-a[1]),rear=hypot(c[0]-d[0],c[1]-d[1]);
      if(width<6||width>65||abs(width-rear)>.5)continue;
      const ux=(b[0]-a[0])/width,uy=(b[1]-a[1])/width;
      const vx=(d[0]-c[0])/rear,vy=(d[1]-c[1])/rear;
      if(ux*vx+uy*vy>-.9995)continue;
      const dx=(c[0]+d[0]-a[0]-b[0])/2,dy=(c[1]+d[1]-a[1]-b[1])/2;
      const distance=dy*ux-dx*uy, shift=dx*ux+dy*uy;
      if(distance<2.8||distance>min(width,30)||abs(shift)>.5)continue;
      const front=soil(a,b,ux,uy),frontRuns=runs(front);
      if(!frontRuns.length)continue;
      const back=soil(c,d,vx,vy);
      for(const row of back)row.u=shift-row.u;
      const rearRuns=runs(back);
      if(!rearRuns.length)continue;
      const frontWall=surface(a,b,ux,uy),backWall=surface(c,d,vx,vy);
      for(const row of backWall)row.u=shift-row.u;
      for(const f of frontRuns)for(const h of rearRuns){
        const left=max(-width/2+.5,shift-rear/2+.5,max(f[0].u,h[0].u)-.2);
        const right=min(width/2-.5,shift+rear/2-.5,min(f[f.length-1].u,h[h.length-1].u)+.2);
        const span=right-left;
        if(span<1.8||span>min(8,width*.68))continue;
        const entry=endEvidence(front,frontWall,left,right),exit=endEvidence(back,backWall,left,right);
        if(!entry||!exit||entry.flank+exit.flank<2||abs(entry.lip-exit.lip)>.37||abs(entry.floorZ-exit.floorZ)>.55)continue;
        const height=min(entry.lip,exit.lip)-max(entry.floorZ,exit.floorZ)-.15;
        if(height<2||height>6||height>block.height*foot-.6)continue;
        candidates.push({wall:{east:east+(a[0]+b[0])/2,north:north+(a[1]+b[1])/2,
          ux,uy,width,height:block.height*foot},cx:(left+right)/2,width:span,height,distance,
          ground:max(entry.floorZ,exit.floorZ),front:entry.count,back:exit.count,low:0});
      }
    }
    if(candidates.length===1)found.set(block.id,candidates[0]);
  }
  return found;
}
