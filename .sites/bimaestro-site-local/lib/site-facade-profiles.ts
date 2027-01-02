import type {Proof} from './site-architecture';
import {archCurve} from './site-facade-passage';
import type {Solid} from './site-facade-solids';

type Element=Proof['elements'][number];
type XY=[number,number];
const {min,max}=Math;
const clearance=.003;

// Keep the footprint of the observed slab, including its front edge and top.
// The bevel and the inset soffit are estimated sections of that same solid.
export function balconyProfile(f:Element,feature:number):Solid|undefined{
  const {cx,cy,width:w,height:h}=f,d=f.depth??f.projection;
  if(!(d&&d>=.08&&d<=2.5&&h>=.06&&w>.2))return;
  const chamfer=min(.018,h*.14,d*.1);
  const lip=min(.045,d*.17),step=min(.04,h*.28);
  const section:XY[]=[[0,0],[0,d-lip],[step,d-lip],[step,d-chamfer],
    [step+chamfer,d],[h-chamfer,d],[h,d-chamfer],[h,0]];
  return {kind:'balcony',feature,loop:section.map(([y,z])=>[cx-w/2,cy-h/2+y,z]),delta:[w,0,0]};
}

// In the local wall frame +z points outdoors. All sections stay inside the
// measured outline. Do not generate any sill, trim, grid or railing here:
// each of these needs its own observation and its own feature index.
export function openingProfile(f:Element,feature:number):Solid[]|undefined{
  const {cx,cy,width:w,height:h,rise=0}=f,d=f.depth??.14;
  if(![cx,cy,w,h,d,rise].every(Number.isFinite)||w<.3||h<.4||d<.1||d>.36||
    rise<0||rise>w/2+1e-6||h-rise<.25||(rise>0&&rise<.025))return;
  const left=cx-w/2,right=cx+w/2,base=cy-h/2,top=cy+h/2,spring=top-rise;
  const door=f.kind==='porte';
  const pane=door?'door':'glass',frame=door?'door':'frame';
  const back=-d+.01,glazing=.01,front=-.015;
  // The simplified viewer shell can have a 72 mm shoulder at -72 mm.
  // Carry only the inner leg of the frame back to the pane past this step.
  const stop=min(.072,w*.09,h*.09,rise?rise*.36:1);
  const trim=stop+min(.017,stop*.38);
  const a=left+trim,b=right-trim,y0=base+trim,y1=rise?spring:top-trim;
  const solids:Solid[]=[];
  function face(kind:Solid['kind'],points:XY[],z:number,thickness:number){
    solids.push({kind,feature,loop:points.map(([x,y])=>[x,y,z]),delta:[0,0,thickness]});
  }
  const bevel=min(.01,stop*.38);
  const section:XY[]=[[0,-.071],[0,front-bevel],[bevel,front],[stop,front],
    [trim,front-.016],[trim,back],[stop,back],[stop,-.071]];
  for(const [x,sign] of [[left,1],[right,-1]]){
    solids.push({kind:frame,feature,loop:section.map(([u,z])=>[x+sign*u,base,z]),delta:[0,spring-base,0]});
  }
  for(const [y,sign] of rise?[[base,1]]:[[base,1],[top,-1]]){
    solids.push({kind:frame,feature,loop:section.map(([u,z])=>[a,y+sign*u,z]),delta:[b-a,0,0]});
  }
  face(pane,[[a,y0],[b,y0],[b,y1],[a,y1]],back,glazing);
  // Use exactly the same chords as cutOpenings. Split the ring into four
  // simple profiles, each below the Revit importer's 32 point limit.
  const inner=rise?archCurve(cx,w-2*trim,top-trim,rise-trim):[];
  if(rise){
    const outer=archCurve(cx,w,top,rise);
    for(let i=0;i<16;i+=4)
      face(frame,[...inner.slice(i,i+5),...outer.slice(i,i+5).reverse()],back,front-back);
    for(const i of [0,8])
      face(pane,[[cx,spring],...inner.slice(i,i+9).reverse()],back,glazing);
  }

  // Preserve the measured centres. Parallel bars closer than a bar width
  // would overlap, so take only distinct members. Transoms are split at
  // every upright and terminate just inside the curved head.
  const half=min(.021,trim*.32);
  function centres(values:number[],origin:number,size:number,lo:number,hi:number){
    const keep:number[]=[];
    for(const v of values.slice().sort((x,y)=>x-y)){
      const x=origin+size*v;
      if(x-half<lo+clearance||x+half>hi-clearance||!Number.isFinite(x))continue;
      if(keep.length&&x-keep[keep.length-1]<2*half+clearance)continue;
      keep.push(x);
    }
    return keep;
  }
  const xs=centres(f.divisions?.vertical??[],left,w,a,b);
  const ys=centres(f.divisions?.horizontal??[],base,h,y0,top-trim);
  function height(x:number){
    for(let i=1;i<inner.length;i++){
      const [x0,z0]=inner[i-1],[x1,z1]=inner[i];
      if(x<=x1)return z0+(x-x0)*(z1-z0)/(x1-x0);
    }
    return y1;
  }
  const z=back+glazing;
  const barDepth=min(.064,front-z-.01);
  for(const x of xs){
    const l=x-half,r=x+half;
    const arc=inner.filter(([u])=>u>l+clearance&&u<r-clearance).reverse();
    face(frame,[[l,y0],[r,y0],[r,height(r)],...arc,[l,height(l)]],z,barDepth);
  }
  for(const y of ys){
    let l=a,r=b;
    if(y+half>spring){
      for(let i=1;i<=8;i++){
        const [u,v]=inner[i-1],[s,t]=inner[i];
        if(t<y+half)continue;
        l=u+(s-u)*(y+half-v)/(t-v);
        r=2*cx-l;
        break;
      }
    }
    for(const x of [...xs,r+half]){
      const end=min(x-half,r);
      if(end>l+clearance)
        face(frame,[[l,y-half],[end,y-half],[end,y+half],[l,y+half]],z,barDepth*.8);
      l=max(l,x+half);
    }
  }
  return solids;
}

export function documentedOpening(proof:Proof,f:Element){
  return f.status==='photograph'||f.status==='map'||f.imageContour||
    (proof.anchored&&f.kind==='porte'&&f.status==='estimated'&&!!f.rise);
}
