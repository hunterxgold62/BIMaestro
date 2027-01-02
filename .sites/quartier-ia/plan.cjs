'use strict';
// Preserve the identity of the complete outline edge for subsequent cuts.
// A camera suitable at one end of a long wall need not see the opposite end.
function split(site){
 const ids=new Set(site.ids),hosts=new Map();
 const key=(id,e,n)=>[id,e.toFixed(5),n.toFixed(5)].join(':');
 const blocks=site.blocks.map(b=>{
   if(!ids.has(b.id))return b;
   const envelope=(b.envelope||[]).slice();
   const rings=b.rings.map((ring,index)=>{
    const sign=(index===0?1:-1)*Math.sign(ring.reduce((a,[x,y],i)=>a+x*ring[(i+1)%ring.length][1]-y*ring[(i+1)%ring.length][0],0));
    const segments=[];
    ring.forEach(([x,y],i)=>{
     const [a,d]=ring[(i+1)%ring.length],w=Math.hypot(a-x,d-y);
     if(w<.001)return;
     const n=w>17?Math.ceil(w/14):1;
     const ux=sign*(a-x)/w,uy=sign*(d-y)/w;
     const east=site.east+(x+a)/2,north=site.north+(y+d)/2;
     const endHeights=(b.envelope||[]).filter(([u,v,z])=>z>0&&Math.abs((u-x)*uy-(v-y)*ux)<.01&&Math.abs((u-(a+x)/2)*ux+(v-(y+d)/2)*uy)<=w*.5+.02).map(t=>t[2]);
     const height=endHeights.length?Math.min(...endHeights):b.height;
     for(let j=0;j<n;j++){
       const u=x+(a-x)*j/n,v=y+(d-y)*j/n;
       segments.push([u,v]);
       if(j>0)envelope.push([u,v,height]);
       const ex=site.east+u+(a-x)/(2*n),ny=site.north+v+(d-y)/(2*n);
       hosts.set(key(b.id,ex,ny),{wall:{east,north,width:w,ux,uy,height:height*.3048},offset:((j+.5)/n-.5)*w*sign});
     }
    });
    return segments;
   });
   return {...b,rings,envelope};
 });
 function original(row){
   const q=hosts.get(key(row.buildingId,row.wall.east,row.wall.north));
   if(!q)throw Error('Correspondance du pan perdue.');
   return {...row,host:q.wall,offset:q.offset,confirmed:row.confirmed.map(v=>({...v,cx:v.cx+q.offset,wall:q.wall}))};
 }
 // Expand the projection at internal joins so a portal that straddles the
 // plan boundary can have both jambs in the same pair of rectified images.
 function windowFor(t){
   const {buildingId:id,wall:w}=t;
   const q=hosts.get(key(id,w.east,w.north));
   if(!q)throw Error('Section inconnue.');
   const room=(q.wall.width-w.width)/2;
   if(room<.01)return t;
   const left=Math.min(3.8,Math.max(0,room+q.offset));
   const right=Math.min(3.8,Math.max(0,room-q.offset));
   const shift=(right-left)/2;
   const wall={...w,east:w.east+shift*w.ux,north:w.north+shift*w.uy,width:w.width+left+right};
   return {...t,wall,section:w,shift};
 }
 function restore(t,row){
   if(!t.section)return original(row);
   // Only the section containing the centre owns a detection. Use
   // half-open intervals to avoid counting the same seam twice.
   const half=t.section.width/2;
   const confirmed=row.confirmed.map(v=>({...v,cx:v.cx+t.shift}))
     .filter(v=>v.cx>=-half && v.cx<half);
   return original({...row,projection:t.wall,wall:t.section,confirmed});
 }
 return {site:{...site,blocks},original,hosts,windowFor,restore};
}
function ordered(queue,campus){
 // Closest rear workshop segments and both neighbouring street fronts first.
 const ids=new Set(campus),sq={};
 for(const t of queue){
   const k=t.buildingId;
   (sq[k]??=[]).push(t);
 }
 const order=[];
 for(const a of Object.values(sq)){
   a.sort((u,v)=>u.score-v.score);
   a.forEach((v,i)=>order.push({t:v,score:v.score+(ids.has(v.buildingId)?-35:Math.min(i*1.4,8))}));
 }
 return order.sort((a,b)=>a.score-b.score).map(p=>p.t);
}
module.exports={split,ordered};
