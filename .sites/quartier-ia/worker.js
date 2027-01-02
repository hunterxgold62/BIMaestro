const {districtTargets,surroundings}=require('../bimaestro-site-local/lib/site-street.ts');
const {split,ordered}=require('./plan.cjs');
const {siteIfc}=require('../bimaestro-site-local/lib/site-ifc.ts');
const {changes}=require('./cut.cjs');
const {scan}=require('./scan.cjs');
const deps={...require('../bimaestro-site-local/lib/site-panorama-projection.ts'),surroundings,
  ...require('../bimaestro-site-local/lib/site-panorama-match.ts'),
  ...require('../bimaestro-site-local/lib/site-panorama-edges.ts'),
  ...require('../bimaestro-site-local/lib/site-panorama-bays.ts'),
  ...require('../bimaestro-site-local/lib/site-panorama-fusion.ts'),
  ...require('../bimaestro-site-local/lib/site-mask.ts'),
  ...require('../bimaestro-site-local/lib/site-facade-arches.ts')};
const emit=msg=>self.postMessage(msg);
function region(site){
  const g=site.grid;
  function sample(a,x,y){
    const u=x+g.r-.5,v=g.r-y-.5,i=Math.floor(u),j=Math.floor(v);
    if(i<0||j<0||i+1>=g.size||j+1>=g.size)return;
    const k=j*g.size+i,s=u-i,t=v-j;
    const p=[a[k],a[k+1],a[k+g.size],a[k+g.size+1]];
    if(!p.every(Number.isFinite))return;
    return (p[0]*(1-s)+p[1]*s)*(1-t)+(p[2]*(1-s)+p[3]*s)*t;
  }
  return {...site,aboveAt:(x,y)=>sample(g.above,x,y),groundAt:(x,y)=>(sample(g.ground,x,y)??NaN)/.3048};
}
let pause=false,active=false,site,geometry,queue,windows,plan,next=0;
const observations=new Map(),output=new Map();
let readCount=0,consecutiveFailures=0;
function focus(o){
 const w=o.wall,[E,N]=geometry.shared.origin,[c,s]=geometry.shared.xAxis,dx=c*w.ux+s*w.uy,dy=c*w.uy-s*w.ux;
 const x=w.east-E*.3048,y=w.north-N*.3048;
 return {target:[-(c*x+s*y+dx*o.cx),geometry.zOrigin*.3048+o.base+o.cy,c*y-s*x+dy*o.cx],dir:[-dy,.1,-dx],span:Math.min(16,Math.max(7,w.height*.68)),clip:9};
}
function apply(row){
 const id=row.buildingId;
 if(!row.confirmed.length)return;
 const items=[...(observations.get(id)||[]),...row.confirmed];
 const block=geometry.buildings.find(b=>b.id===id);
 const delta=changes({...geometry,buildings:[block]},items);
 observations.set(id,items);
 if(!delta.accepted.length)return;
 output.set(id,delta);
 emit({step:'delta',id,delta,focus:delta.accepted.map(focus)});
}
function exportIFC(){
 const buildings=[];
 for(const [id,delta] of output){
   const src=geometry.buildings.find(b=>b.id===id);
   const more=changes({...geometry,buildings:[src]},delta.accepted,buildings);
   if(more.accepted.length!==delta.accepted.length)throw Error('Écart entre la maquette et l’IFC');
 }
 if(!buildings.length)throw Error('Aucun volume modifié.');
 const s=siteIfc({crs:'EPSG:2154',trees:[],sharedCoordinates:geometry.shared,buildings},{manifest:{sourceOrigin:geometry.sourceOrigin}},true);
 if(/NaN|undefined|Infinity/.test(s))throw Error('IFC invalide');
 emit({step:'ifc',text:s});
}
async function run(input){
 if(active)return;
 active=true;pause=false;
 try{
  if(input){
   site=region(input.site);geometry=input.geometry;
   const scope={buildingIds:site.ids,radius:250,courtyard:true,long:true};
   const splitSite=windows=split(site);
   const data=await districtTargets(splitSite.site,new AbortController().signal,(done,total)=>emit({step:'search',done,total}),scope);
   queue=ordered(data.queue,input.summary.campusIds);
   const rear=input.summary.rear||[];
   for(const t of queue){
     const {host}=windows.original({...t,confirmed:[]});
     t.rear=rear.findIndex(r=>r.id===t.buildingId&&Math.hypot(r.wall.east-host.east,r.wall.north-host.north)<.01);
   }
   const rank=t=>t.rear<0?2:t.views.length>=2?0:1;
   queue.sort((a,b)=>rank(a)-rank(b));
   const rearTotal=queue.filter(t=>t.rear>=0).length;
   const rearPairs=queue.filter(t=>t.rear>=0&&t.views.length>=2).length;
   plan={rearTotal,rearPairs,step:'plan',photos:data.photos,failed:data.failed,total:queue.length,buildings:new Set(queue.map(t=>t.buildingId)).size,projections:queue.reduce((n,t)=>n+t.views.length+(t.alternate?.views.length||0),0)};
   emit(plan);
  }
  while(!pause&&next<queue.length){
    const t=windows.windowFor(queue[next]);
    const [scanRow]=await scan(deps,site,[t],readView,v=>{
      if(v.step!=='view')return;
      consecutiveFailures=v.state==='download'?consecutiveFailures+1:0;
      emit({...v,wall:next+1,count:++readCount,total:queue.length});
    },4);
    const row=windows.restore(t,scanRow);
    row.rear=t.rear;
    for(const o of row.confirmed)o.rear=t.rear;
    try{apply(row)}catch(e){row.geometryError=String(e.message).slice(0,120)}
    next++;
    emit({step:'wall',row,done:next,total:queue.length});
    if(consecutiveFailures>=10){
     consecutiveFailures=0;pause=true;
     emit({step:'notice',message:'Échecs de téléchargement répétés. Vérifie la connexion avant la reprise.'});
    }
    await new Promise(resolve=>setTimeout(resolve,1));
  }
  emit({step:next<queue.length?'paused':'done',done:next,total:queue.length});
 }finally{active=false}
}
self.onmessage=async ({data})=>{
 try{
  if(data.task==='pause')pause=true;
  else if(data.task==='ifc')exportIFC();
  else if(data.task==='resume')await run();
  else if(data.task==='start')await run(data.input);
 }catch(e){emit({step:'error',action:data.task,message:String(e.message||e).slice(0,240)})}
};
