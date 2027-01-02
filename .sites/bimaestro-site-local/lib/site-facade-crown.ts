import type { Feature } from './site-architecture';

// Coordinates in the surveyed facade frame (horizontal, elevation, outward).
// Fit a sampled upper silhouette only when both sides and the crest are
// observed. It does not imply that there is an opening beneath the arc.
export function observedCrown(
  samples: Iterable<number[]>, width:number, baseline:number, n=15,
): { feature:Feature; counts:number[]; support:number } | undefined {
  if(!(width>2 && width<50 && Number.isFinite(baseline)))return;
  if(!(n===13||n===15))return;
  const mid=(n-1)/2;
  const rows:number[][][]=Array.from({length:n},()=>[]);
  for(const [u,z,d] of samples){
    if(!(Math.abs(u)<width/2 && z>baseline && z<baseline+width && d>=-.65 && d<=1.2))continue;
    rows[Math.floor((u/width+.5)*n)]?.push([z,d]);
  }
  if(rows.some(r=>r.length<4))return;
  const quantile=(a:number[],p:number)=>a.sort((a,b)=>a-b)[Math.floor((a.length-1)*p)];
  const top=rows.map(r=>quantile(r.map(([z])=>z),.9));
  const peak=Math.max(...top),height=peak-baseline;
  if(Math.abs(top.indexOf(peak)-mid)>2 || Math.min(...top)<baseline+.27 ||
      height<1 || height>width*.65 || Math.max(top[0],top[n-1])>peak-.6)return;
  for(let i=1;i<n;i++){
    const dz=top[i]-top[i-1];
    if(Math.abs(dz)>width*.16 || (i<mid&&dz<-.12) || (i>mid+1&&dz>.12))return;
  }
  const upper=rows.flatMap((r,i)=>r.filter(([z])=>z>=top[i]-.3));
  // A projection from scattered aerial points remains an estimate.
  const projection=quantile(upper.map(([,d])=>d),.5);
  if(!(projection>.04 && projection<=1.2))return;
  const feature:Feature={
    kind:'fronton',cx:0,cy:baseline+height/2,width:width*(n-1)/n,height,projection,
    crest:top.map(z=>(z-baseline)/height),confidence:'review',
  };
  return {feature,counts:rows.map(r=>r.length),support:upper.length};
}
