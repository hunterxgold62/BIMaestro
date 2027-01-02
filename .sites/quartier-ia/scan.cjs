'use strict';
const model=require('../campus-ia/objects.cjs')(require('../campus-ia/model.json'));
const round=n=>+n.toFixed(3);
function analyse({camera,render}, wall, photo, surface,c=camera(wall,photo,surface,true)){
  if(!c)return {state:'orientation',items:[]};
  const p=Math.min(34,1240/wall.width,1170/wall.height);
  const W=Math.round(wall.width*p),H=Math.round(wall.height*p);
  if(p<13||W<50||H<50)return {state:'resolution',items:[]};
  const rgb=render(c.pic,c.frame,W,H,c.d*p,c.c*p-W/2,H-c.z*p,false);
  const items=model.recognise(rgb,W,H,wall.width,wall.height).filter(o=>
     o.cy-o.height/2>.34 && o.cy+o.height/2<wall.height-.09 &&
     Math.abs(o.cx)+o.width/2<wall.width/2-.14 &&
     Math.abs(o.cx+c.c)<c.d*1.65 && o.width*photo.width/(Math.PI*2*c.d)>14
  ).map(({cx,cy,width,height,score})=>({cx:round(cx),cy:round(cy),width:round(width),height:round(height),score:round(score)}));
  return {state:c.anchored?'aligned':'unanchored',items};
}
function conflict(a,b){return Math.abs(a.cx-b.cx)<(a.width+b.width)/2+.14&&Math.abs(a.cy-b.cy)<(a.height+b.height)/2+.14}
function confirm(target,views){
  const {buildingId,base,wall}=target, proposals=[];
  const anchored=views.filter(v=>v.state==='aligned');
  for(const [i,left] of anchored.entries()) for(const right of anchored.slice(i+1)){
    if(left.id===right.id||Math.hypot(left.east-right.east,left.north-right.north)<1.25)continue;
    for(const a of left.items)for(const b of right.items){
      const dx=Math.abs(a.cx-b.cx),dy=Math.abs(a.cy-b.cy);
      if(dx>.24||dy>.26||Math.abs(a.width-b.width)>.29||Math.abs(a.height-b.height)>.35||Math.min(a.score,b.score)<.75) continue;
      const avg=k=>round((a[k]+b[k])/2);
      proposals.push({buildingId,base,wall,cx:avg('cx'),cy:avg('cy'),width:avg('width'),height:avg('height'),score:avg('score'),sources:[left.id,right.id],delta:round(Math.hypot(dx,dy))});
    }
  }
  const picked=[];
  for(const b of proposals.sort((a,b)=>b.score-a.score||a.delta-b.delta)){
    if(!picked.some(a=>conflict(a,b)))picked.push(b);
  }
  return picked;
}
// Reproject the *individual* detections using the independently measured
// two-camera correction. Never use a wall grid to generate new openings.
// Re-identify a repeated opening in the same pair of rectified photographs.
// Axes propose a search region, never a detection. Reject blank, hidden or
// shifted locations unless the contrast patch matches on BOTH cameras.
function repeat(wall,rgb,W,H,rows,visible){
 const accepted=[],{width:w,height:h}=wall;
 if(rows.length<4)return accepted;
 const median=nums=>nums.slice().sort((a,b)=>a-b)[Math.floor(nums.length/2)];
 const columns=[];
 for(const a of rows){
   const col=rows.filter(q=>Math.abs(q.cx-a.cx)<.32);
   if(col.length<2)continue;
   const x=median(col.map(o=>o.cx));
   if(!columns.some(c=>Math.abs(c-x)<.4))columns.push(x);
 }
 function patch(frame,o){
    const values=[];let total=0,square=0;
    for(let i=0;i<22;i++)for(let j=0;j<14;j++){
      const u=o.cx+(j-6.5)*o.width/10,v=o.cy+(10.5-i)*o.height/18;
      const x=Math.floor((u/w+.5)*W),y=Math.floor((1-v/h)*H);
      if(x<1||x>=W-1||y<1||y>=H-1)return;
      const k=(y*W+x)*3;
      let lum=0;
      for(const d of [0,-W*3,W*3,-3,3])lum+=frame[k+d]+frame[k+d+1]*2+frame[k+d+2];
      lum/=20;total+=lum;square+=lum*lum;values.push(lum);
    }
    const m=total/values.length,sd=Math.sqrt(Math.max(0,square/values.length-m*m));
    if(sd<9)return;
    return values.map(v=>(v-m)/sd);
 }
 const ncc=(a,b)=>a&&b?a.reduce((s,x,i)=>s+x*b[i],0)/a.length:-1;
 for(const a of rows){
   const peers=rows.filter(o=>Math.abs(o.cy-a.cy)<.32&&Math.abs(o.width-a.width)<.41&&Math.abs(o.height-a.height)<.5);
   if(peers.length<2||peers[0]!==a)continue;
   const axes=columns.slice(),xs=peers.map(o=>o.cx).sort((a,b)=>a-b);
   if(xs.length>=3){
     const dist=xs.slice(1).map((v,i)=>v-xs[i]),step=median(dist);
     if(step>1.3&&step<5.2&&dist.every(d=>Math.abs(d-step)<.33))axes.push(xs[0]-step,xs.at(-1)+step);
   }
   for(const cx of axes){
     const q={cx,cy:median(peers.map(t=>t.cy)),width:median(peers.map(t=>t.width)),height:median(peers.map(t=>t.height))};
     if(Math.abs(cx)+q.width/2>w/2-.23||[...rows,...accepted].some(o=>conflict(q,o))||!visible(q))continue;
     let best;
     for(const seed of peers){
       const ref=rgb.map(im=>patch(im,seed));
       for(let i=-3;i<=3;i++)for(let j=-2;j<=2;j++){
         const o={...q,cx:round(cx+i*.06),cy:round(q.cy+j*.06)};
         const scores=rgb.map((im,k)=>ncc(ref[k],patch(im,o)));
         const strength=Math.min(...scores);
         if(!best||strength>best.strength)best={seed,o,strength,scores};
       }
     }
     if(!best||best.strength<.54||!visible(best.o))continue;
     const {seed,o,scores}=best;
     if(Math.abs(o.cx)+o.width/2>w/2-.2||[...rows,...accepted].some(t=>conflict(t,o)))continue;
     const {buildingId,base,sources}=seed;
     accepted.push({...o,buildingId,base,wall,sources,correlations:scores.map(round),score:round(best.strength),method:'template-pair'});
   }
 }
 return accepted;
}
function checkPair(deps,target,views,poses,surface){
  const [a,b]=poses,{wall,base,buildingId}=target;
  const {width:w,height:h}=wall;
  function skip(reason){return {reason,confirmed:[]}}
  if(!a?.anchored||!b?.anchored)return skip('anchor');
  if(views[0].id===views[1].id||Math.hypot(views[0].east-views[1].east,views[0].north-views[1].north)<1.25)return skip('baseline');
  const fit=deps.match(a,b,{w:Math.min(36,w),h:Math.min(28,h)},true);
  if(!fit||fit.median>.145||fit.p90>.29)return skip('alignment');
  const pitch=Math.min(48,1200/w,1150/h),W=Math.round(w*pitch),H=Math.round(h*pitch);
  const rgb=fit.views.map(c=>deps.render(c.pic,c.frame,W,H,c.d*pitch,c.c*pitch-W/2,H-c.z*pitch,false));
  const mask=deps.fusePanoramas(wall,fit.views,rgb,W,H,pitch,surface);
  if(!mask?.anchored)return skip('coverage');
  const visible=o=>deps.supportedOpening(mask,wall,o);
  const aligned=views.map((v,i)=>{
    const from=poses[i],to=fit.views[i],s=to.d/from.d;
    const items=v.items.map(q=>({...q,cx:(q.cx+from.c)*s-to.c,cy:(q.cy-from.z)*s+to.z,width:q.width*s,height:q.height*s})).filter(visible);
    return {...v,items};
  });
  const sides=deps.openings({w,h},rgb,W,H).filter(visible);
  const edges=[...sides,...deps.localBays(wall,rgb,mask,sides).filter(visible)];
  const confirmed=[];
  // A proposal can cover a lintel only. Use full observed window edges
  // if both images support them and at least one classifier agrees.
  for(const edge of edges){
    const {cx,cy,width,height}=edge;
    if(height<.65||height>3.5||width<.55||width>2.3||height/width<.76)continue;
    const scores=aligned.map(v=>Math.max(0,...v.items.filter(q=>{
      const dx=Math.abs(q.cx-cx),dy=Math.abs(q.cy-cy);
      return dx<Math.min(.32,width*.3)&&Math.abs(q.width-width)<.43&&
        ((dy<.32&&Math.abs(q.height-height)<.55)||
         (q.height>.3*height&&q.height<height&&Math.abs(q.cy+q.height/2-cy-height/2)<.23));
    }).map(q=>q.score)));
    if(Math.max(...scores)<.80||(!Math.min(...scores)&&edge.confidence!=='strong'))continue;
    if(!confirmed.some(o=>conflict(o,edge)))confirmed.push({buildingId,base,wall,cx,cy,width,height,
      score:round(Math.max(...scores)),scores,sources:views.map(v=>v.id),method:'edges+AI'});
  }
  const both=confirm(target,aligned).filter(o=>visible(o)&&o.height>=.72&&o.height/o.width>=.89&&o.score>=.865);
  for(const o of both){
    if(edges.some(e=>conflict(o,e))||confirmed.some(e=>conflict(o,e)))continue;
    if(!both.some(e=>e!==o&&Math.abs(e.cy-o.cy)<.26&&Math.abs(e.cx-o.cx)>1.05&&
        Math.abs(e.width-o.width)<.28&&Math.abs(e.height-o.height)<.3))continue;
    if(o.height<1.28&&[...edges,...both].some(e=>Math.abs(e.cx-o.cx)<.37&&e.height>1.55*o.height))continue;
    confirmed.push({...o,method:'AI+AI'});
  }
  // Keep the original measured contours when the ML model overlooks
  // a complete opening that agrees with at least two recognized peers.
  const seeds=confirmed.slice();
  for(const e of edges){
    if(confirmed.some(o=>conflict(o,e)))continue;
    const peers=seeds.filter(o=>Math.abs(o.width-e.width)<.33&&Math.abs(o.height-e.height)<.5&&
     (Math.abs(o.cx-e.cx)<.32||Math.abs(o.cy-e.cy)<.32));
    if(peers.length<2||!peers.some(o=>Math.abs(o.cy-e.cy)<.32))continue;
    const {cx,cy,width,height}=e;
    confirmed.push({buildingId,base,wall,cx,cy,width,height,score:.73,method:'edges-pair',sources:views.map(v=>v.id)});
  }
  confirmed.push(...repeat(wall,rgb,W,H,confirmed,visible));
  const {portals,curved}=require('./aperture.cjs').corroborate(deps,target,views,rgb,mask,confirmed);
  confirmed.push(...portals);
  return {reason:'ok',curved,portals:portals.length,coverage:round(mask.coverage),matches:fit.matches,error:round(fit.median),geometric:edges.length,confirmed};
}
async function scan(deps,site,queue,load,onProgress=()=>{},limit=120){
  const rows=[];let count=0;
  for(const t of queue){
    if(count>=limit)break;
    const surface=deps.surroundings(site,t);
    const views=[],pairs=[],confirmed=[];
    for(const set of [t,t.alternate].filter(Boolean)){
     const poses=[],batch=[];
     for(const c of set.views){
      if(count>=limit)break;
      count++;
      let result,photo,pose;
      try{photo=await load(c)}catch{result={state:'download',items:[]}}
      if(photo)try{pose=deps.camera(t.wall,photo,surface,true);result=analyse(deps,t.wall,photo,surface,pose)}catch{result={state:'processing',items:[]}}
      if(!result)throw Error('Image non décodée');
      const {id,author,license,date,updated,instance,east,north}=c;
      views.push({id,author,license,date,updated,instance,east,north,...result});
      poses.push(pose);batch.push(views.at(-1));
      onProgress({step:'view',count,wall:rows.length+1,total:queue.length,state:result.state,n:result.items.length});
     }
     if(batch.length===2){
       const {confirmed:agreed,...info}=checkPair(deps,t,batch,poses,surface);
       pairs.push(info);
       for(const item of agreed)if(!confirmed.some(o=>conflict(o,item)))confirmed.push(item);
     }
    }
    const row={buildingId:t.buildingId,base:t.base,wall:t.wall,views,pairs,confirmed};
    rows.push(row);
    onProgress({step:'wall',row});
  }
  return rows;
}
module.exports={checkPair,analyse,confirm,scan};
