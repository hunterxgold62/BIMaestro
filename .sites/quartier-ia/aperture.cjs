'use strict';
// A curved head must be independently fitted on both original photographs.
// Search from the ground and from measured window sills, never from row pitch.
function corroborate(deps,target,views,images,mask,known) {
 const {wall,buildingId,base}=target,{width:W,height:H}=mask;
 const sources=views.map(v=>v.id),visible=b=>deps.supportedOpening(mask,wall,b);
 const portals=[],curved=[];
 const overlap=(a,b)=>Math.abs(a.cx-b.cx)<(a.width+b.width)*.5+.08&&Math.abs(a.cy-b.cy)<(a.height+b.height)*.5+.08;
 function arches(bottom,left,right,top){
   const w=right-left,h=bottom-top;
   if(w<32||h<32)return [];
   const size={width:wall.width*w/W,height:wall.height*h/H};
   const both=images.map(rgb=>{
     const pixels=new Uint8ClampedArray(w*h*4);
     for(let j=top,n=0;j<bottom;j++)for(let i=left;i<right;i++){
       const k=j*W+i;
       pixels[n++]=rgb[k*3];pixels[n++]=rgb[k*3+1];pixels[n++]=rgb[k*3+2];
       pixels[n++]=mask.pixels[k*4+3]?255:0;
     }
     return deps.facadeArches({width:w,height:h,pixels},size);
   });
   const found=[];
   for(const a of both[0]){
     const b=both[1].find(o=>Math.abs(a.cx-o.cx)<.14&&Math.abs(a.rise-o.rise)<.15&&
       Math.abs(a.height-o.height)<.18&&Math.abs(a.width-o.width)<.2);
     if(!b)continue;
     const width=(a.width+b.width)/2,height=(a.height+b.height)/2;
     const cx=(a.cx+b.cx)/2+wall.width*((left+w/2)/W-.5);
     const cy=height/2+(H-bottom)*wall.height/H;
     const rise=Math.min(width/2,(a.rise+b.rise)/2);
     const item={cx,cy,width,height,rise,confirmedExit:false};
     if(Math.abs(cx)+width/2<wall.width/2-.14&&visible(item))found.push(item);
   }
   return found;
 }
 for(const v of arches(H,0,W,0)){
   if(v.width>6||v.height>8||known.some(o=>overlap(o,v)))continue;
   portals.push({...v,role:'portal',buildingId,wall,base,sources,method:'arch-pair',score:.86});
 }
 for(const o of known){
   if(o.height<1.6||o.width<.9)continue;
   const x0=Math.max(0,Math.floor(W*(.5+(o.cx-o.width*.5-.38)/wall.width)));
   const x1=Math.min(W,Math.ceil(W*(.5+(o.cx+o.width*.5+.38)/wall.width)));
   const y0=Math.max(0,Math.floor(H*(1-(o.cy+o.height*.5+.5)/wall.height)));
   const y1=Math.min(H,Math.round(H*(1-(o.cy-o.height*.5+.035)/wall.height)));
   const a=arches(y1,x0,x1,y0).find(a=>Math.abs(a.cx-o.cx)<.15&&Math.abs(a.width-o.width)<.23&&Math.abs(a.height-o.height)<.26);
   if(a){o.rise=Math.min(a.rise,o.width/2);o.crown='paired';curved.push(o)}
 }
 for(const d of require('./gateway.cjs').gateways(wall,images,mask)){
   if(!visible(d)||[...known,...portals].some(o=>overlap(o,d)))continue;
   portals.push({...d,buildingId,wall,base,sources,role:'portal',confirmedExit:false,method:'lintel-pair',score:.80});
 }
 const doors=deps.pairedMasks(wall,images,mask,known).filter(v=>v.pedestrian);
 for(const d of doors){
   if(!visible(d)||d.height<1.8||d.height>3.7||d.width<.72||d.width>2.1||
     [...known,...portals].some(o=>overlap(o,d)))continue;
   portals.push({buildingId,wall,base,cx:d.cx,cy:d.height/2,width:d.width,height:d.height,role:'portal',
     sources,confirmedExit:false,method:'door-pair',score:.76});
 }
 return {portals,curved:curved.length};
}
module.exports={corroborate};
