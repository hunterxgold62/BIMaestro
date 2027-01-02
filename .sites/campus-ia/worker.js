const {districtTargets,surroundings}=require('../bimaestro-site-local/lib/site-street.ts');
const {camera,render}=require('../bimaestro-site-local/lib/site-panorama-projection.ts');
const {scan}=require('./core.cjs');
const {changes}=require('./mesh-update.cjs');
const model=require('./objects.cjs')(require('./model.json'));
const deps={camera,render,surroundings,
  ...require('../bimaestro-site-local/lib/site-panorama-match.ts'),
  ...require('../bimaestro-site-local/lib/site-panorama-edges.ts'),
  ...require('../bimaestro-site-local/lib/site-panorama-bays.ts'),
  ...require('../bimaestro-site-local/lib/site-panorama-fusion.ts')};
const emit=msg=>self.postMessage(msg);
const buffer=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0));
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
function renderData(input,row){
  const res=changes(input,row.confirmed);
  if(!res.accepted.length)return;
  const keys=new Set(res.remove),walls=[],roof=[],ft=.3048;
  for(const b of input.buildings){
    for(let i=0;i<b.envelope.length;i+=3){
      const t=b.envelope.slice(i,i+3);
      const points=t.flatMap(([x,y,z])=>[-ft*x,ft*z,ft*y]);
      if(keys.delete(Float32Array.from(points).join(',')))continue;
      (t.every(p=>p[2]>b.loops[0][0][2]+.01)?roof:walls).push(...points);
    }
  }
  if(keys.size)throw Error('Modèle du test incompatible.');
  const w=row.wall,[e,n]=input.shared.origin;
  return {parts:[['cbc2b1',walls],['6b757d',roof],...res.add],count:res.accepted.length,
    target:[-(w.east-e*ft),row.base+w.height*.53,w.north-n*ft],
    dir:[-w.uy+w.ux*.36,.16,-w.ux+w.uy*.36],span:w.height*1.28};
}
async function control(k,f){
 if(k==='paris'){
   const bmp=await createImageBitmap(new Blob([buffer(f.image)],{type:'image/png'}));
   const W=bmp.width,H=bmp.height,ctx=new OffscreenCanvas(W,H).getContext('2d',{willReadFrequently:true});
   ctx.drawImage(bmp,0,0);bmp.close();
   const rgba=ctx.getImageData(0,0,W,H).data,rgb=new Uint8Array(W*H*3);
   for(let i=0,j=0;i<rgba.length;i+=4){rgb[j++]=rgba[i];rgb[j++]=rgba[i+1];rgb[j++]=rgba[i+2]}
   const boxes=model.recognise(rgb,W,H,f.width,H*f.width/W).map(b=>[b.x,b.y,b.x+b.w,b.y+b.h]);
   return emit({step:'test',boxes,W,H});
 }
 const {target,surface,shots}=f;
 for(const key of ['heights','ground'])surface[key]=new Float32Array(buffer(surface[key]).buffer);
 target.views.forEach((v,i)=>files.set(v.url,new Blob([buffer(shots[i])],{type:'image/jpeg'})));
 const rows=await scan({...deps,surroundings:()=>surface},{},[{...target,alternate:undefined}],c=>{
   if(!files.has(c.url))throw Error('Archive absente');
   return readView(c);
 });
 if(!rows[0].views.every(v=>v.state!=='download'&&v.state!=='processing'))throw Error('Impossible de décoder les vues de contrôle.');
 const {width:w,height:h}=target.wall,W=Math.round(w*Math.min(48,1200/w,1150/h)),H=Math.round(h*Math.min(48,1200/w,1150/h));
 const boxes=rows[0].confirmed.map(o=>[W*(.5+(o.cx-o.width*.5)/w),H*(1-(o.cy+o.height*.5)/h),W*(.5+(o.cx+o.width*.5)/w),H*(1-(o.cy-o.height*.5)/h)]);
 emit({step:'test',boxes,W,H,row:rows[0],model:renderData(f.geometry,rows[0])});
}
async function campus(input){
 const {site:raw,geometry,radius}=input,site=region(raw);
 const scope={buildingIds:site.ids,radius,courtyard:true,long:true};
 const {queue,photos,failed}=await districtTargets(site,new AbortController().signal,
  (done,total)=>emit({step:'search',done,total}),scope);
 emit({step:'plan',photos,failed,total:queue.length});
 const limit=radius===100?48:240;
 const rows=await scan(deps,site,queue,readView,emit,limit);
 const result=changes(geometry,rows.flatMap(r=>r.confirmed));
 const {origin:[E,N],xAxis:[c,s]}=geometry.shared;
 const focus=result.accepted.map(o=>{
   const w=o.wall,dx=c*w.ux+s*w.uy,dy=c*w.uy-s*w.ux;
   const x=w.east-E*.3048,y=w.north-N*.3048;
   return {target:[-(c*x+s*y+dx*o.cx),geometry.zOrigin*.3048+o.base+o.cy,c*y-s*x+dy*o.cx],
           dir:[-dy,.1,-dx],span:Math.min(17,Math.max(7,w.height*.72)),clip:11};
 });
 emit({step:'done',result,focus});
}
self.onmessage=async e=>{
 const {task,data}=e.data;
 try{
   if(task==='campus')await campus(data);
   else await control(task,data);
 }catch(e){emit({step:'error',message:String(e.message||e).slice(0,220)})}
};
