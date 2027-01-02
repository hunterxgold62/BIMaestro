'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {ft,base,manual,survey,large,row,greek,workshop,door,walls,quant,norm}=require('./survey.cjs');
const req=require('node:module').createRequire(path.resolve('package.json'));
const j=req('jiti').createJiti(path.resolve('local-campus.cjs'),{fsCache:false});
const {cutOpenings}=j('./lib/site-facade-cut-openings.ts');
const {joinery}=j('./lib/site-facade-joinery.ts');
const {relief}=j('./lib/site-facade-relief.ts');
const {solidFaces,finish}=j('./lib/site-facade-solids.ts');
const {siteIfc}=j('./lib/site-ifc.ts');
const T=req('three');
const clamp=(v,l,h)=>Math.max(l,Math.min(v,h));

const selection=JSON.parse(fs.readFileSync(path.join(__dirname,'selection.json'),'utf8'));
const monodata=selection.records.find(r=>r.index===selection.selected)?.result;
if(!monodata?.ok||monodata.id!==door.id)throw Error('Aucun cliché de porche compatible. Construction annulée pour éviter de réutiliser un ancien résultat.');
const porch=require('../campus-monovue/model.cjs').model({shell:door},monodata.analysis);
const {origin:[e,n,h],axis:[ux,uy]}=porch;
function place([x,y,z]){return [e+(x*ux+z*uy)/ft,n+(x*uy-z*ux)/ft,h+y/ft]}
function boxSolid(b){
 const {x,y,z,w,h,d,color,type}=b;
 const start=place([x,y,z]),end=place([x,y,z+d]);
 return {feature:20000,kind:/Vitrage/.test(type)?'glass':/portail|Barreau/.test(type)?'rail':/Brique/.test(type)?'stone':'sill',color:color.slice(1),loop:[start,place([x+w,y,z]),place([x+w,y+h,z]),place([x,y+h,z])],delta:end.map((a,k)=>a-start[k])};
}
const gate={...door,envelope:porch.triangles.flatMap(t=>t.points.map(place)),facadeSolids:porch.boxes.map(boxSolid),openSkin:true};
// An outbuilding in BD TOPO is available as an extrusion only. Preserve its extent.
function envelope(b){
 if(b.envelope)return b;
 const loop=b.loops[0],faces=[],area=loop.reduce((s,[x,y],i)=>s+x*loop[(i+1)%loop.length][1]-y*loop[(i+1)%loop.length][0],0);
 const l=area>0?loop:loop.slice().reverse(),top=l.map(([x,y,z])=>[x,y,z+b.height]);
 for(let i=0;i<l.length;i++){
   const k=(i+1)%l.length;
   faces.push(l[i],l[k],top[k],l[i],top[k],top[i]);
 }
 for(let i=1;i<l.length-1;i++)faces.push(l[0],l[i+1],l[i],top[0],top[i],top[i+1]);
 return {...b,envelope:faces};
}
function inside(x,y,loop){
 let hit=false;
 for(let i=0,j=loop.length-1;i<loop.length;j=i++){
   const [u,v]=loop[i],[a,b]=loop[j];
   if(v>y!==b>y&&x<(a-u)*(y-v)/(b-v)+u)hit=!hit;
 }
 return hit;
}
const obstacles=[...row,door].map(b=>({id:b.id,rings:b.loops.map(l=>l.map(norm))}));
const otherSide=(b,x,y)=>obstacles.some(o=>o.id!==b.id&&inside(x,y,o.rings[0])&&!o.rings.slice(1).some(l=>inside(x,y,l)));
// Test a number of bays using phase agreement between alternating height slices.
// A dominant spacing does not prove a window at any particular location.
function period(w,expected){
 const cycles=Math.round(w.W/expected),bin=[[],[]],min=expected*.79,max=expected*1.22;
 for(const [x,depth,z] of w.pts)if(Math.abs(depth)<.47)bin[Math.floor((z-w.land)*4)%2].push(x);
 const fallback={count:Math.max(1,cycles),basis:'gabarit',support:w.pts.length};
 if(Math.min(...bin.map(a=>a.length))<25||cycles<5)return fallback;
 const choices=[];
 for(let c=Math.ceil(w.W/max);c<=Math.floor(w.W/min);c++){
   const phases=bin.map(list=>{
     const angle=x=>2*Math.PI*x*c/w.W;
     const a=list.reduce((s,x)=>s+Math.cos(angle(x)),0),b=list.reduce((s,x)=>s+Math.sin(angle(x)),0);
     return {strength:(a*a+b*b)/list.length,phase:Math.atan2(b,a)};
   });
   const agreement=Math.cos(phases[0].phase-phases[1].phase);
   const score=agreement*Math.min(...phases.map(t=>t.strength));
   if(agreement>.68&&score>3.1)choices.push({count:c,basis:'rythme compatible LiDAR',score,support:w.pts.length});
 }
 return choices.sort((a,b)=>b.score-a.score)[0]??fallback;
}
const first=survey.rows[0],pitch=quant(first.grid.slice(1).map((u,i)=>u-first.grid[i]));
const porchPitch=quant(monodata.cuts.filter(c=>c.level==='haute').slice(1).map((c,i)=>c.x-monodata.cuts[i].x));
function estimate(b,w){
 const structure=b.id===greek.id;
 const top=w.height,land=Math.max(0,w.land),available=top-land;
 const side=Array.from({length:11},(_,i)=>(i-5)*w.W/11);
 const covered=t=>[.22,.55,1.05].some(d=>otherSide(b,w.ox+w.dx*t+w.dy*d,w.oy+w.dy*t-w.dx*d));
 const skip=reason=>({reason,holes:[]});
 if(w.photo.length)return skip('étude photographique antérieure');
 if(w.W<5.8||available<3.2)return skip('pan court ou hauteur insuffisante');
 if(side.filter(covered).length>=4)return skip('mur partagé ou occulté');
 if(!structure&&w.pts.length<9&&w.W<14)return skip('annexe sans indice exploitable');
 if(w.court&&w.W<8)return skip('retour de cour étroit');
 const tower=structure&&top>14.7&&w.W<14.5;
 const photoPavilion=survey.rows.slice(-2);
 const timing=period(w,tower?w.W/3:structure?pitch:porchPitch*1.28);
 let count=tower?3:timing.count;
 if(!structure&&w.W<9.5)count=Math.min(2,count);
 const spacing=w.W/count;
 if(spacing<2.1)return skip('entraxe trop faible');
 const levels=[];
 if(tower){
   for(const stage of photoPavilion){
     const y=stage.bottom;
     levels.push([y,stage.top-y,stage.width,stage.rise]);
   }
 }else if(structure){
   // Match the horizontal registers of the observed central pavilion only where
   // the true eave leaves sufficient room. Never stretch an opening to fill a wall.
   for(const stage of survey.rows.slice(0,3)){
     const y=Math.max(land+.73,stage.bottom);
     const height=Math.min(top-.72-y,stage.top-stage.bottom);
     if(height>=1.48)levels.push([y,height,stage.width,stage.rise]);
   }
 }else{
   const win=monodata.cuts.filter(a=>a.level==='haute');
   const hh=quant(win.map(o=>o.h)),ww=quant(win.map(o=>o.w));
   const y=top-hh-.75;
   if(y>4.7)levels.push([Math.max(.92,land+1.02),Math.min(1.84,hh*1.15),ww*1.07,0]);
   levels.push([y,hh,ww,0]);
 }
 const holes=[];
 for(const [bottom,height,width,rise] of levels){
   const B=Math.min(width,spacing*.52);
   if(bottom+height>top-.5||bottom<land+.42)continue;
   for(let i=0;i<count;i++){
     const cx=(i+.5)*spacing-w.W/2;
     if([cx-B/2-.23,cx,cx+B/2+.23].some(covered))continue;
     holes.push({wall:w.w,cx,cy:bottom+height*.5,width:B,height,rise:Math.min(rise,B*.43),depth:structure?.195:.155,role:'window'});
   }
 }
 return {timing,holes,levels,reason:holes.length?'hypothèse de trame':'hauteur ou voisin incompatible'};
}
// Each operation uses the normal Site guard rails, on a fresh copy of the
// input shell. Combine disjoint planar replacements, then audit the merged shell.
const key=t=>t.join('/');
function faces(coords){
 const m=new Map();
 for(let i=0;i<coords.length;i+=3){const t=coords.slice(i,i+3);m.set(key(t),t)}
 return m;
}
function audit(name,v){
 const edges=new Set(),pts=new Set();
 assert(v.length%3===0);
 for(let i=0;i<v.length;i+=3){
  for(let n=0;n<3;n++){
    const a=v[i+n],b=v[i+(n+1)%3];assert(a.every(Number.isFinite));
    const k=a+'/'+b;assert(!edges.has(k),name+': arête répétée');edges.add(k);pts.add(String(a));
  }
 }
 for(const v of edges){const [a,b]=v.split('/');assert(edges.has(b+'/'+a),name+' : coque ouverte')}
 return pts.size-edges.size/2+v.length/3;
}
function toSolid(w,s){
 const p=([u,v,d])=>[(w.ox+w.dx*u+w.dy*d)/ft,(w.oy+w.dy*u-w.dx*d)/ft,(w.z+v)/ft];
 const start=p(s.loop[0]),end=p(s.loop[0].map((x,i)=>x+s.delta[i]));
 return {...s,loop:s.loop.map(p),delta:end.map((x,i)=>x-start[i])};
}
const log=[];
function projected(b,panels){
 const named=b.id===large.id,src=envelope(named?large:b);
 const original=faces(src.envelope),merged=new Map(original),solids=[...(src.facadeSolids??[])];
 const ch=audit(src.id,src.envelope);
 const all=[];

 for(const w of panels){
   const {reason,holes,timing}=estimate(src,w);
   const info={pan:w.id,centre:[w.ox,w.oy],width:w.W,height:w.height,land:w.land,returns:w.pts.length,photo:w.photo.length,estimated:0,reason,timing};
   log.push(info);if(!holes.length)continue;
   const cuts=cutOpenings(src,base.sharedCoordinates,holes);
   if(cuts.rejected.length)info.rejected=cuts.rejected;
   if(!cuts.accepted.length){info.reason='découpe refusée';continue}
   const updated=faces(cuts.envelope),remove=[...original.keys()].filter(k=>!updated.has(k));
   if(remove.some(k=>!merged.has(k))){info.reason='pans jointifs à vérifier';continue}
   for(const k of remove)merged.delete(k);
   for(const [k,t] of updated)if(!original.has(k))merged.set(k,t);
   const accepted=cuts.accepted.map(i=>holes[i]);
   info.estimated=accepted.length;
   info.arched=accepted.filter(o=>o.rise>0).length;
   const course=relief(-1),left=-w.W*.5+.03;
   const ed=w.height;
   course.course(left,w.W-.06,ed-.46,.36,named?.31:.21);
   for(const cy of [...new Set(accepted.map(o=>o.cy))]){
     const same=accepted.filter(o=>o.cy===cy),low=cy-same[0].height/2;
     if(low>.5)course.course(left,w.W-.06,low-.29,.155,named?.13:.10);
   }
   if(named){
     if(!w.court){
       const lowest=accepted.filter(o=>o.cy<7.5);
       const start=Math.max(.35,w.land+.12),stop=Math.min(7.7,ed-.70);
       if(stop>start+.6&&lowest.length){
          course.plinth(w.W,start,stop,lowest,.41);
          course.box('stone',left,start-.35,w.W-.06,.34,0,.10);
       }
     }
     const n=Math.floor(w.W/.44);
     for(let k=0;k<n;k++)course.box('sill',-w.W/2+(k+.3)*w.W/n,ed-.61,.145,.15,.02,.165);
   }
   solids.push(...course.solids.map(s=>({...toSolid(w,s),feature:10000+log.length})));
   for(const o of accepted){
     const pieces=joinery(o,1000+all.length);
     assert(pieces.some(s=>s.kind==='glass'));
     solids.push(...pieces.map(s=>toSolid(w,s)));
     all.push({...o,pan:w.id,status:'estimated'});
   }
 }
 const coords=Array.from(merged.values()).flat();
 assert.equal(audit(src.id,coords),ch);
 const shell={...src,envelope:coords,facadeSolids:solids,estimated:all};
 delete shell.envelopeFinishes;
 return shell;
}
const baseline=[...row.map(envelope),door];
const photo=[...row.map(b=>b===greek?large:envelope(b)),gate];
const trial=[...row.map((b,i)=>projected(b,walls[i])),gate];
for(const b of trial)console.log(b.id,b.envelope?.length,b.estimated?.length,b.facadeSolids?.length);
console.log('Pans',log.length,'proposés',log.filter(t=>t.estimated>0).length,'refus',log.filter(t=>t.rejected).map(t=>[t.pan,t.rejected[0].reason]).slice(0,6));
console.log('Périodes',log.filter(t=>t.timing?.score).map(t=>[t.pan,t.timing.count,t.timing.score]));
fs.writeFileSync(path.join(__dirname,'facades.json'),JSON.stringify(log,null,2));
module.exports={baseline,photo,trial,T,solidFaces,finish,base,siteIfc,log};
