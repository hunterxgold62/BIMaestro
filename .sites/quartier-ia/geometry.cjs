'use strict';
// Re-use the exact door, measured walls and reference frame of the local
// campus. Include the whole footprint at a crossing of the 250 m boundary:
// clipping an exterior wall would invalidate the openings and the closed shell.
const path = require('node:path');
const fs = require('node:fs/promises');
const local = require('node:module').createRequire(path.join(__dirname,'../bimaestro-site-local/package.json'));
const cdt = local('cdt2d');
const jiti = local('jiti').createJiti(path.resolve(__dirname,'../bimaestro-site-local/district.cjs'),{fsCache:false});
const {solidFaces} = jiti('./lib/site-facade-solids.ts');
const {buildInput} = require('../campus-ia/mesh-input.cjs');
const siteData = require('../campus-ia/site-data.cjs');
const ft=.3048, toView=([x,y,z])=>[-x*ft,z*ft,y*ft];
const round=n=>Math.round(n*1e4)/1e4;
const area2=ring=>ring.reduce((s,[x,y],i)=>s+x*ring[(i+1)%ring.length][1]-y*ring[(i+1)%ring.length][0],0);
function intersects(rings, radius){
  let inside=false;
  for(const ring of rings){
    for(let i=0;i<ring.length;i++){
      const [x,y]=ring[i],[u,v]=ring[(i+1)%ring.length],dx=u-x,dy=v-y;
      if((y>0)!==(v>0) && x-y*dx/dy>0)inside=!inside;
      const t=Math.max(0,Math.min(1,-(x*dx+y*dy)/(dx*dx+dy*dy||1)));
      if(Math.hypot(x+t*dx,y+t*dy)<=radius)return true;
    }
  }
  return inside;
}
// The archive carries some footprints without a measured roof mesh.
// Triangulate the caps with constrained edges, respecting courtyard rings.
// Units here are internal feet in all three axes.
function extrude(b){
  const faces=[],points=[],edges=[];
  for(const [index,ring] of b.loops.entries()){
    const loop=(area2(ring)>0)===(index===0)?ring:ring.slice().reverse();
    const start=points.length;
    points.push(...loop);
    for(let i=0;i<loop.length;i++)edges.push([start+i,start+(i+1)%loop.length]);
  }
  const top=points.map(([x,y,z])=>[x,y,z+b.height]);
  for(const [i,j] of edges) faces.push(points[i],points[j],top[j],points[i],top[j],top[i]);
  for(const tri of cdt(points.map(([x,y])=>[x,y]),edges,{exterior:false})){
    if(area2(tri.map(i=>points[i]))<0)tri.reverse();
    const [i,j,k]=tri;
    faces.push(top[i],top[j],top[k],points[k],points[j],points[i]);
  }
  return faces;
}

// The archive's simplified footprints sometimes concatenate neighbouring
// panels differing by centimetres. Use the actual boundary of the triangulated
// floor when available. This changes neither the roof nor a single mesh vertex.
function ringAtFloor(b){
  const z=b.loops[0][0][2],vertices=new Map(),edges=new Map();
  for(let i=0;i<b.envelope.length;i+=3){
    const tri=b.envelope.slice(i,i+3);
    if(!tri.every(p=>p[2]===z))continue;
    for(let k=0;k<3;k++){
      const a=tri[k],u=tri[(k+1)%3];
      vertices.set(a.join(),a);
      if(!edges.delete(a.join()+'/'+u.join()))edges.set(u.join()+'/'+a.join(),[u.join(),a.join()]);
    }
  }
  const next=new Map(edges.values());
  if(next.size!==edges.size)return b.loops;
  const rings=[];
  while(next.size){
    const start=next.keys().next().value,ring=[];
    let k=start;
    do{
      if(!next.has(k))return b.loops;
      ring.push(vertices.get(k));
      const prev=k;k=next.get(k);next.delete(prev);
    }while(k!==start);
    if(ring.length<3)return b.loops;
    rings.push(ring);
  }
  rings.sort((a,b)=>Math.abs(area2(b))-Math.abs(area2(a)));
  if(rings.length!==b.loops.length||rings.some((r,i)=>(i===0?1:-1)*area2(r)<=0))return b.loops;
  return rings;
}
function closed(points){
  const directed=new Set();
  for(let i=0;i<points.length;i+=3)for(let k=0;k<3;k++){
    const a=points[i+k],b=points[i+(k+1)%3];
    if(!a.every(Number.isFinite)||a.length!==3||a.join()===b.join())return false;
    const edge=a.join()+'/'+b.join();
    if(directed.has(edge))return false;
    directed.add(edge);
  }
  for(const key of directed){
    const [a,b]=key.split('/');
    if(!directed.has(b+'/'+a))return false;
  }
  return directed.size>0;
}
function roof(a,b,c,base){
  if(Math.min(a[2],b[2],c[2])<=base+.25/ft)return false;
  const [x,y,z]=b.map((v,i)=>v-a[i]),[u,v,w]=c.map((value,i)=>value-a[i]);
  const nz=x*v-y*u;
  return Math.abs(nz)>.19*Math.hypot(nz,y*w-z*v,z*u-x*w);
}
async function buildDistrict(){
  const [site,geometry,data]=await Promise.all([
    siteData(),buildInput(),
    fs.readFile(path.join(__dirname,'../../Site-architecture/Halle-automatique.bimaestro-site.json'),'utf8').then(JSON.parse)
  ]);
  if(site.r!==250||data.radius!==250||data.buildings.length!==site.blocks.length)throw Error('Archives discordantes');
  const campus=new Set(site.ids);
  const blocks=new Map(site.blocks.map(b=>[b.id,b]));
  const [X,Y,Z]=data.registration.sourceOrigin,[c,s]=geometry.shared.xAxis;
  const colors=new Map();
  function append(hex,tri){
    if(!colors.has(hex))colors.set(hex,[]);
    const a=colors.get(hex);
    for(const point of tri)a.push(...toView(point));
  }
  const stats={radius:site.r,center:toView([X,Y,Z]),campusIds:[...campus],archive:site.blocks.length,
    neighbours:0,neighbourRoofs:0,neighbourExtrusions:0,neighbourCourtyards:0,
    neighbourReliefBuildings:0,neighbourReliefs:{},neighbourProfiles:0,neighbourShellTriangles:0};
  for(const b of data.buildings){
    const block=blocks.get(b.id);
    if(!block)throw Error('Emprise absente '+b.id);
    if(campus.has(b.id)||!intersects(block.rings,site.r))continue;
    const envelope=b.envelope?.length ? b.envelope : extrude(b);
    if(!closed(envelope))throw Error('Coque ouverte '+b.id);
    const loops=b.envelope?.length ? ringAtFloor(b) : b.loops;
    const project=([x,y])=>[round(ft*(c*(x-X)-s*(y-Y))),round(ft*(s*(x-X)+c*(y-Y)))];
    block.rings=loops.map(r=>r.map(project));
    geometry.buildings.push({id:b.id,loops,envelope,locked:[]});
    site.ids.push(b.id);
    const floor=b.loops[0][0][2],eaves=new Map();
    for(const [x,y,z] of envelope){
      if(z<=floor+.001)continue;
      const v=[round(ft*(c*(x-X)-s*(y-Y))),round(ft*(s*(x-X)+c*(y-Y))),round(z-floor)];
      eaves.set(v.join(),v);
    }
    block.envelope=[...eaves.values()];
    for(let i=0;i<envelope.length;i+=3){
      const [a,u,v]=envelope.slice(i,i+3);
      append(roof(a,u,v,floor)?'747e82':'cbc2b1',[a,u,v]);
    }
    if(b.facadeSolids?.length){
      stats.neighbourReliefBuildings++;
      for(const element of b.facadeEvidence.elements){
        const k=element.kind;
        stats.neighbourReliefs[k]=(stats.neighbourReliefs[k]||0)+1;
      }
      for(const solid of b.facadeSolids){
        stats.neighbourProfiles++;
        for(const tri of solidFaces(solid))append(solid.kind==='stone'?'d9c6a9':'e1d1b3',tri);
      }
    }
    stats.neighbours++;
    stats.neighbourCourtyards+=b.loops.length-1;
    if(b.envelope?.length)stats.neighbourRoofs++;
    else stats.neighbourExtrusions++;
    stats.neighbourShellTriangles+=envelope.length/3;
  }
  stats.volumeCount=site.ids.length;
  stats.occludersOnly=site.blocks.length-site.ids.length;
  stats.neighbourTriangles=[...colors.values()].reduce((s,a)=>s+a.length/9,0);
  if(new Set(site.ids).size!==site.ids.length||geometry.buildings.some((b,i)=>site.ids[i]!==b.id))throw Error('Identifiants discordants');
  return {site,geometry,parts:[...colors],stats};
}
module.exports={buildDistrict};
if(require.main===module)buildDistrict().then(({stats})=>console.log(JSON.stringify(stats))).catch(e=>{console.error(e);process.exitCode=1});
