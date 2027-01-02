'use strict';
// Browser module bundled with esbuild. No files or network required.
const {cutOpenings}=require('../bimaestro-site-local/lib/site-facade-cut-openings.ts');
const {joinery}=require('../bimaestro-site-local/lib/site-facade-joinery.ts');
const {solidFaces,finish}=require('../bimaestro-site-local/lib/site-facade-solids.ts');
const ft=.3048;
const colours={glass:'354d57',rail:'333d42',stone:'d9c6a9',frame:'cfc3ae',trim:'e1d1b3',sill:'ddccae'};
const up=([x,y,z])=>[-ft*x,ft*z,ft*y];
const faceKey=t=>Float32Array.from(t).join(',');

// Recover the exact wall from the building outline. The camera planner
// rounds endpoints to 0.1 mm. A different face or reversed axis is unsafe.
function frameFor(b,shared,wall) {
  const {origin:[e,n],xAxis:[c,s]}=shared;
  for(const [index,l] of b.loops.entries()){
    const area=l.reduce((a,[x,y],i)=>a+x*l[(i+1)%l.length][1]-y*l[(i+1)%l.length][0],0);
    const sign=(index===0?1:-1)*Math.sign(area);
    for(let i=0;i<l.length;i++){
      const [x,y,z]=l[i],[u,v]=l[(i+1)%l.length];
      const width=ft*Math.hypot(u-x,v-y);
      if (Math.abs(width-wall.width)>.001 || width<.001) continue;
      const ox=ft*(x+u)/2,oy=ft*(y+v)/2;
      const dx=ft*(u-x)*sign/width,dy=ft*(v-y)*sign/width;
      const east=e*ft+c*ox-s*oy,north=n*ft+s*ox+c*oy;
      const ux=c*dx-s*dy,uy=s*dx+c*dy;
      if (Math.hypot(east-wall.east,north-wall.north)>.001 ||
          Math.hypot(ux-wall.ux,uy-wall.uy)>.0001) continue;
      if (b.locked.some(w=>Math.hypot(east-w.east,north-w.north)<.15)) return;
      return {wall:{east,north,width,ux,uy,height:wall.height},
        place:([a,h,d])=>[-(ox+dx*a+dy*d),ft*z+h,oy+dy*a-dx*d]};
    }
  }
}

function triangles(envelope){
  const result=new Map();
  for(let i=0;i<envelope.length;i+=3){
    const t=envelope.slice(i,i+3).flatMap(up);
    const k=faceKey(t);
    if(result.has(k))throw Error('Triangle de coque ambigu');
    result.set(k,t);
  }
  return result;
}

function changes(input,confirmed,exported){
  const remove=[],add=new Map(),accepted=[];
  const append=(key,t)=>{
    if(!add.has(key))add.set(key,[]);
    const a=add.get(key);
    for(const x of t) a.push(x);
  };
  if(!confirmed.length) return {remove,add:[],accepted};
  for(const b of input.buildings){
    if(b.protected)continue;
    const floor=(b.loops[0][0][2]-input.zOrigin)*ft;
    const candidates=[];
    for(const o of confirmed){
      const w=o?.wall,portal=o?.role==='portal';
      if(o?.buildingId!==b.id || !w ||
         ![o.base,o.cx,o.cy,o.width,o.height,o.score,w.east,w.north,w.ux,w.uy,w.width,w.height].every(Number.isFinite) ||
         Math.abs(o.base-floor)>.01 || o.width<.4 || o.width>(portal?6.6:2.5) || o.height<.5 || o.height>(portal?8:3.5) ||
         (portal?Math.abs(o.cy-o.height/2)>.002:o.cy-o.height/2<.15) || o.cy+o.height/2>w.height-.14 || Math.abs(o.cx)+o.width/2>w.width/2-.2) continue;
      const frame=frameFor(b,input.shared,w);
      if(!frame)continue;
      // Only position and size come from the photographs. No guessed arches.
      candidates.push({source:o,place:frame.place,opening:{wall:frame.wall,cx:o.cx,cy:o.cy,
        width:o.width,height:o.height,role:portal?'portal':'window',rise:o.rise||0,depth:portal ? .29 : .17}});
    }
    if(!candidates.length)continue;
    candidates.sort((a,b)=>b.source.score-a.source.score);
    // Site re-triangulates the wall and checks the closed solid after each pan.
    const result=cutOpenings(b,input.shared,candidates.map(t=>t.opening));
    if(!result.accepted.length)continue;
    if(exported){
      const host={id:b.id,loops:b.loops,envelope:result.envelope,facadeEvidence:{elements:[]},facadeSolids:[]};
      for(const i of result.accepted){
        const {place,opening,source}=candidates[i];
        const point=v=>{const [x,y,z]=place(v);return [-x/ft,z/ft,y/ft]};
        host.facadeEvidence.elements[i]={kind:source.role==='portal'?'Portail probable - issue inconnue':opening.rise?'Baie cintree':'Baie observee'};
        for(const solid of joinery(opening,i)){
          const loop=solid.loop.map(point),end=point(solid.loop[0].map((x,k)=>x+solid.delta[k]));
          host.facadeSolids.push({...solid,loop,delta:end.map((x,k)=>x-loop[0][k])});
        }
      }
      exported.push(host);
    }
    const before=triangles(b.envelope),after=triangles(result.envelope);
    for(const k of before.keys())if(!after.has(k))remove.push(k);
    for(const [k,xyz] of after)if(!before.has(k))append('cbc2b1',xyz);
    for(const i of result.accepted){
      const {place,opening,source}=candidates[i];
      for(const solid of joinery(opening,i)){
        const key=colours[solid.kind]??finish[solid.kind];
        for(const tri of solidFaces(solid))append(key,tri.flatMap(place));
      }
      accepted.push(source);
    }
  }
  return {remove,add:[...add.entries()],accepted};
}
module.exports={changes};
