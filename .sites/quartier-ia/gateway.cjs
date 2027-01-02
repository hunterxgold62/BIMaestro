'use strict';
// A matching dark recess can be a closed gate. Do not infer traversability,
// depth, gate hardware or a through-hole from intensity edges.
function gateways(wall,images,mask){
 const W=mask?.width,H=mask?.height,m=wall?.width,n=wall?.height;
 if(!Number.isInteger(W)||!Number.isInteger(H)||!Number.isFinite(m+n)||m<2.8||n<2.6||
   W/m<12||H/n<12||mask.pixels?.length!==4*W*H||images?.length!==2||
   images.some(im=>im?.length!==3*W*H)||images[0]===images[1])return [];
 const sx=W/m,sy=H/n,dx=Math.max(2,Math.round(sx*.11)),dy=Math.max(2,Math.round(sy*.11));
 const stop=H-Math.max(1,Math.round(.04*sy)),start=H-Math.round(2.1*sy);
 const gapX=Math.round(.025*sx),gapY=Math.round(.025*sy);
 function scan(rgb){
   const stride=W+1,valid=new Int32Array(stride*(H+1)),light=new Float64Array(valid.length);
   for(let j=0;j<H;j++){
     let count=0,sum=0;
     for(let i=0;i<W;i++){
       const k=j*W+i,q=(j+1)*stride+i+1;
       if(mask.pixels[4*k+3]){
         count++;sum+=(rgb[3*k]+2*rgb[3*k+1]+rgb[3*k+2])/4;
       }
       valid[q]=valid[q-stride]+count;light[q]=light[q-stride]+sum;
     }
   }
   function avg(x,y,r,b,coverage=.72){
     if(x<0||y<0||r>W||b>H||x>=r||y>=b)return NaN;
     const a=y*stride+x,u=y*stride+r,v=b*stride+x,z=b*stride+r;
     const count=valid[z]-valid[u]-valid[v]+valid[a];
     if(count<(r-x)*(b-y)*coverage)return NaN;
     return (light[z]-light[u]-light[v]+light[a])/count;
   }
   // Require the same signed contrast along each edge in separate bands.
   function edge(start,end,parts,value,minimum=20){
     let sum=0;
     for(let i=0;i<parts;i++){
       const a=Math.round(start+(end-start)*i/parts),b=Math.round(start+(end-start)*(i+1)/parts);
       const strength=value(a,b);
       if(!(strength>=minimum))return 0;
       sum+=strength;
     }
     return sum/parts;
   }
   const jamb=(x,sign,top)=>edge(top,stop,7,(a,b)=>sign*(
      avg(x-dx-gapX,a,x-gapX,b)-avg(x+gapX,a,x+dx+gapX,b)));
   function sides(sign){
     const picks=[];
     for(let x=Math.ceil(.25*sx);x<W-.25*sx;x++){
       const strength=jamb(x,sign,start);
       if(strength>=33)picks.push({x,strength});
     }
     const out=[];
     for(const a of picks.sort((a,b)=>b.strength-a.strength)){
       if(!out.some(b=>Math.abs(a.x-b)<.27*sx))out.push(a.x);
       if(out.length>=30)break;
     }
     return out;
   }
   const left=sides(1),right=sides(-1),found=[];
   for(const l of left)for(const r of right){
     const width=(r-l)/sx;
     if(width<2.2||width>6.6)continue;
     const x0=l+dx,x1=r-dx;
     let peak=0,top;
     for(let y=Math.max(Math.ceil(.24*sy),H-Math.round(5.8*sy));y<=H-2.25*sy;y++){
       const h=(H-y)/sy;
       if(width/h<.5||width/h>2.35)continue;
       const strength=edge(x0,x1,8,(a,b)=>avg(a,y-dy-gapY,b,y-gapY)-avg(a,y+gapY,b,y+gapY+dy));
       if(strength>peak&&strength>=34){peak=strength;top=y}
     }
     if(!peak||jamb(l,1,top+dy)<33||jamb(r,-1,top+dy)<33)continue;
     // Keep the entire dark region, rejecting pairs spanning two openings,
     // a shop sign over a wall, a raised sill or an intervening pier.
     const y0=top+dy,band=Math.max(2,Math.round(.16*sy));
     const external=(a,b)=>Math.min(avg(l-2*dx,a,l-gapX,b),avg(r+gapX,a,r+2*dx,b));
     function dark(a,b){
       const level=external(a,b);
       if(!Number.isFinite(level))return false;
       for(let i=0;i<6;i++){
         const x=Math.round(x0+(x1-x0)*i/6),u=Math.round(x0+(x1-x0)*(i+1)/6);
         if(!(level-avg(x,a,u,b,.77)>25))return false;
       }
       return true;
     }
     let ok=dark(stop-band,stop);
     for(let i=0;ok&&i<6;i++)ok=dark(Math.round(y0+(stop-y0)*i/6),Math.round(y0+(stop-y0)*(i+1)/6));
     if(!ok)continue;
     // A continuous vertical interruption usually indicates two openings.
     const baseline=external(y0,stop);
     for(let x=x0;x<x1&&ok;x+=dx){
       const col=avg(x,y0,Math.min(x1,x+dx),stop);
       if(!(baseline-col>14))ok=false;
     }
     if(ok)found.push({l:l/sx-m/2,r:r/sx-m/2,h:(H-top)/sy,peak});
   }
   return found;
 }
 const [a,b]=images.map(scan),result=[];
 for(const q of a.sort((u,v)=>v.peak-u.peak)){
   const t=b.find(f=>Math.abs(f.l-q.l)<.16&&Math.abs(f.r-q.r)<.16&&Math.abs(f.h-q.h)<.16);
   if(!t)continue;
   const width=(t.r+q.r-t.l-q.l)/2,height=(t.h+q.h)/2,cx=(t.l+t.r+q.l+q.r)/4;
   if(result.some(v=>Math.abs(cx-v.cx)<(width+v.width)/2))continue;
   result.push({cx,cy:height/2,height,width});
 }
 return result;
}
module.exports={gateways};
