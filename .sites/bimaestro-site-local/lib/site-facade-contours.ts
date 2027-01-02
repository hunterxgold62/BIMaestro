import type { Bay } from './site-bays';

type Size = {width:number;height:number};
type Frame = Size & {pixels:Uint8ClampedArray};
type Rectangle = {l:number;r:number;t:number;b:number;score:number};
const median = (a:number[])=>a.slice().sort((x,y)=>x-y)[Math.floor(a.length/2)];

// Look for jambs in the columns independently proposed by the stereo
// matcher. Rows are NOT extrapolated: there must be a visible head, sill,
// contrast on both sides and another rectangle on the same elevation.
export function facadeContours(image:Frame, wall:Size, seeds:Bay[]):Bay[] {
  const {width:w,height:h,pixels}=image;
  const sx=w/wall.width, sy=h/wall.height;
  if(pixels.length!==w*h*4 || ![sx,sy].every(x=>x>=16&&x<=240) ||
     seeds.length<4 || seeds.length>150 || w*h>4e6) return [];
  const columns:Bay[][]=[];
  for(const a of seeds.slice().sort((p,q)=>p.cx-q.cx)){
    if(!(a.width>=.58 && a.width<=2.7 && a.height>=.85 && a.height<=4.2))continue;
    const near=columns.find(c=>Math.abs(a.cx-c[0].cx)<Math.min(.24,a.width*.22));
    if(near)near.push(a);else columns.push([a]);
  }
  // Invalid and occluded pixels have no vote, including at the boundary
  // of a mask. A missing pixel is never an architectural edge.
  const get=(x:number,y:number)=>{
    if(x<0||x>=w||y<0||y>=h)return NaN;
    const i=4*(y*w+x);
    return pixels[i+3]>=200?(pixels[i]+2*pixels[i+1]+pixels[i+2])/4:NaN;
  };
  const rectangles:Rectangle[]=[];
  const dx=Math.max(2,Math.round(.065*sx)),dy=Math.max(2,Math.round(.064*sy));
  for(const column of columns){
    if(column.length<2 || !column.some(a=>Math.abs(a.cy-column[0].cy)>1.05))continue;
    const width=median(column.map(a=>a.width))*sx;
    const x=Math.round(w*.5+median(column.map(a=>a.cx))*sx);
    const left=Math.round(x-width/2),right=Math.round(x+width/2);
    if(left<dx+2||right>=w-dx-2||width<14)continue;
    const sides=new Float32Array(h),edges=new Float32Array(h);
    const radius=Math.min(.18*width,.19*sx);
    // Fit each jamb locally, tolerating residual shifts between panoramas.
    function jamb(y:number,at:number,sign:number){
      let strength=0;
      for(let d=-Math.floor(radius);d<=radius;d++){
        const c=at+d, inside=get(c+sign*dx,y),outside=get(c-sign*dx,y);
        const rise=outside-inside;
        if(!Number.isFinite(rise))continue;
        const local=Math.abs(get(c+sign,y)-get(c-sign,y));
        if(!Number.isFinite(local))continue;
        strength=Math.max(strength,Math.min(1,(rise*.75+.25*local)/23)*(1-.24*Math.abs(d)/radius));
      }
      return strength;
    }
    const half=Math.floor(width*.38), sample=Math.max(1,Math.floor(width/44));
    for(let y=dy;y<h-dy;y++){
      const a=jamb(y,left,1),b=jamb(y,right,-1);
      sides[y]=Math.min(a,b)*.72+(a+b)*.14;
      let up=0,down=0,count=0;
      for(let c=x-half;c<=x+half;c+=sample){
        const e=get(c,y-dy)-get(c,y+dy);
        count++;
        if(!Number.isFinite(e))continue;
        if(e>0)up+=Math.min(e,42);else down+=Math.min(-e,42);
      }
      edges[y]=Math.max(up,down)/count;
    }
    const peaks:number[]=[];
    for(let y=dy;y<h-dy;y++){
      if(edges[y]<9)continue;
      const j=peaks[peaks.length-1];
      if(j==null || y-j>.15*sy)peaks.push(y);
      else if(edges[y]>edges[j])peaks[peaks.length-1]=y;
    }
    const sum=new Float32Array(h+1);
    for(let y=0;y<h;y++)sum[y+1]=sum[y]+sides[y];
    const average=(lo:number,hi:number)=>{
      lo=Math.max(0,lo);hi=Math.min(h,hi);
      return (sum[hi]-sum[lo])/Math.max(1,hi-lo);
    };
    const gap=Math.round(sy*.31);
    const proposals:Rectangle[]=[];
    for(const t of peaks)for(const b of peaks){
      const height=(b-t)/sy;
      if(height<1.04||height<.79*width/sx||t<.12*sy||b>h-.12*sy)continue;
      if(height>Math.min(3.35,2.45*width/sx))break;
      const cover=average(t,b);
      const exterior=(average(t-gap,t-dy)+average(b+dy,b+gap))/2;
      if(cover<.36||cover-exterior<.17)continue;
      const shoulder=Math.min(average(t,t+gap),average(b-gap,b));
      if(shoulder<.18)continue;
      const score=cover-.75*exterior+.33*shoulder+.008*(edges[t]+edges[b])+.08*height;
      proposals.push({l:left,r:right,t,b,score});
    }
    const accepted:Rectangle[]=[];
    for(const p of proposals.sort((a,b)=>b.score-a.score)){
      if(p.score<.81 || accepted.some(q=>q.b+.23*sy>p.t && q.t-.23*sy<p.b))continue;
      accepted.push(p);
    }
    rectangles.push(...accepted);
  }
  return rectangles.filter(a=>{
    const peers=rectangles.filter(b=>Math.abs(b.l-a.l)>.5*sx &&
      Math.abs(b.t-a.t)<.4*sy && Math.abs(b.b-a.b)<.37*sy);
    if(!peers.length)return false;
    // Outside the stereo matcher's rows, two isolated contours are often
    // caused by a cable crossing the building. Require a third opening.
    return peers.length>=2 || seeds.some(s=>Math.abs((h-(a.t+a.b)*.5)/sy-s.cy)<.48);
  }).map(({l,r,t,b})=>({
      cx:((l+r)*.5-w*.5)/sx,cy:(h-(t+b)*.5)/sy,width:(r-l)/sx,height:(b-t)/sy,
    }));
}

// A narrow dark leaf on the lowest visible row can reach substantially
// below adjacent windows. The image only supports a closed entrance
// candidate. It is never evidence for a passage into a courtyard.
export function possibleEntrance(image:Frame, wall:Size, bays:Bay[]):Bay|undefined {
  const {pixels,width:w,height:h}=image,sx=w/wall.width,sy=h/wall.height;
  if(pixels.length!==4*w*h || bays.length<5 || bays.length>150 ||
    ![sx,sy].every(x=>x>=22&&x<=240))return;
  const bottom=Math.min(...bays.map(a=>a.cy-a.height/2));
  const row=bays.filter(a=>a.cy-a.height/2-bottom<.32);
  if(row.length<2)return;
  const top=median(row.map(a=>a.cy+a.height/2));
  const t=Math.round(h-top*sy), low=Math.round(h-bottom*sy);
  if(t<h*.52 || low-t<1.38*sy || low>=h-.27*sy)return;
  const width=median(row.map(a=>a.width));
  const g=(x:number,y:number)=>{
    const i=4*(y*w+x);
    if(x<0||x>=w||y<0||y>=h||pixels[i+3]<200)return NaN;
    return (pixels[i]+2*pixels[i+1]+pixels[i+2])/4;
  };
  const groups=bays.filter(a=>a.cy>top && !row.some(b=>Math.abs(a.cx-b.cx)<width*.78));
  for(const a of groups){
    const matches=groups.filter(b=>Math.abs(b.cx-a.cx)<.22);
    if(matches.length<2)continue;
    const x=Math.round(w/2+median(matches.map(m=>m.cx))*sx);
    const span=Math.round(width*sx*.78);
    if(x<span+1||x+span+1>=w)continue;
    const left:number[]=[],right:number[]=[];
    let first=-1,last=-1,empty=0;
    for(let y=t-Math.round(.2*sy);y<Math.min(h,low+Math.round(1.2*sy));y++){
      const flank=Math.min(g(x-span,y),g(x+span,y)),threshold=Math.min(98,flank-31);
      let l=x,r=x;
      while(l>x-span && g(l,y)<threshold)l--;
      while(r<x+span && g(r,y)<threshold)r++;
        if(r-l>=.64*sx && r-l<=Math.min(1.75,width*1.14)*sx && Math.abs((r+l)/2-x)<Math.min(.38,width*.25)*sx){
        if(first<0)first=y;
        last=y;empty=0;left.push(l);right.push(r);
      }else if(first>=0 && ++empty>.16*sy)break;
    }
    if(first<0 || Math.abs(first-t)>.18*sy || last-low<.36*sy || last>=h-.12*sy ||
       (last-first)/sy<1.91 || (last-first)/sy>3.32 || left.length<.72*(last-first))continue;
    const l=median(left),r=median(right);
    if(left.filter((v,i)=>Math.abs(v-l)+Math.abs(right[i]-r)<.17*sx).length<.70*left.length)continue;
    // Both changes must be visible, not created by a mask or a black crop.
    const delta=Math.max(2,Math.round(.09*sy));
    let seen=0,total=0;
    for(let col=l+delta;col<r-delta;col++){
      total++;
      if(!(g(col,first-delta)-g(col,first+delta)>24))continue;
      const sill=g(col,last-delta);
      let support=0;
      for(let d=1;d<=delta*2;d++)if(g(col,last+d)-sill>15)support++;
      if(support>=Math.max(2,delta*.6))seen++;
    }
    if(!total||seen<total*.55)continue;
    return {cx:((l+r)*.5-w*.5)/sx,cy:(h-(first+last)/2)/sy,width:(r-l)/sx,height:(last-first)/sy};
  }
}
