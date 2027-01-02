import forest from './site-mask-forest.json';
import {maskInput} from './site-mask-input';
import type {PanoramaWall,PanoramaView,Camera} from './site-panorama-projection';
import type {PanoramaTexture} from './site-panorama-fusion';
import type {Observation} from './site-panorama-edges';

type Size=Pick<PanoramaWall,'width'|'height'>;
type Box=Pick<Observation,'cx'|'cy'|'width'|'height'>;
export type Segment=Box&{segmented:true;pedestrian?:boolean;rise?:number;localPair?:boolean;monoDepth?:number;railEvidence?:boolean};
const {round,min,max,abs,hypot}=Math;
export const touches=(a:Box,b:Box)=>abs(a.cx-b.cx)<(a.width+b.width)*.5+.08&&abs(a.cy-b.cy)<(a.height+b.height)*.5+.08;

/** Per-pixel class votes at a fixed metric scale. The third class is a
 * guardrail, never a proof of a projecting balcony or traversable opening. */
export function maskView(wall:Size,image:Uint8Array,W:number,H:number){
  const w=round(wall.width*10),h=round(wall.height*10);
  if(!(w>=30&&h>=40&&w<=1000&&h<=700&&W>=w&&H>=h&&image.length===W*H*3))return;
  const input=maskInput(image,W,H,w,h);
  const n=w*h,raw=new Uint8Array(n),rails=new Uint8Array(n),labels=raw.slice();
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const v=input(x,y);
    let opening=0,rail=0;
    for(const tree of forest){
      let k=0;
      while(tree[k]!==-1)k=tree[k+(v[tree[k]]<tree[k+1]?2:3)];
      opening+=tree[k+1];rail+=tree[k+2];
    }
    const i=y*w+x;
    raw[i]=opening>=forest.length*128?1:0;
    rails[i]=rail>=forest.length*130?1:0;
  }
  for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
    const k=y*w+x;
    const hit=raw[k]+raw[k-1]+raw[k+1]+raw[k-w]+raw[k+w]+raw[k-w-1]+raw[k-w+1]+raw[k+w+1]+raw[k+w-1];
    labels[k]=hit>=5?1:0;
  }
  const boxes:Segment[]=[],todo=new Int32Array(n);
  for(let k=w+1;k<n-w-1;k++){
    if(labels[k]!==1)continue;
    let l=w,r=0,t=h,b=0,count=1;
    labels[k]=2;todo[0]=k;
    for(let i=0;i<count;i++){
      const a=todo[i],x=a%w,y=Math.floor(a/w);
      l=min(l,x);r=max(r,x);t=min(t,y);b=max(b,y);
      for(const q of [a-1,a+1,a-w,a+w])if(labels[q]===1){labels[q]=2;todo[count++]=q}
    }
    const dx=r-l+1,dy=b-t+1;
    if(l<2||t<2||r>=w-2||dx<6||dx>23||dy<10||dy>33||dy<dx*.91||dy>dx*3.1||count<dx*dy*.63)continue;
    const floor=h-1-b,door=floor<=3&&dy>=18&&dx>=8&&dx<=19&&dy>=1.35*dx;
    if(!door&&floor<11)continue;
    const box:Segment={cx:((l+r+1)*.5/w-.5)*wall.width,cy:(1-(t+b+1)*.5/h)*wall.height,
      width:dx/w*wall.width,height:dy/h*wall.height,segmented:true};
    if(door){box.pedestrian=true;box.height=(1-t/h)*wall.height;box.cy=box.height/2}
    boxes.push(box);
    if(boxes.length>=120)break;
  }
  return {boxes,rails,w,h};
}

type Mask=NonNullable<ReturnType<typeof maskView>>;
function consistent(a:Segment,b:Segment){
  return !!a.pedestrian===!!b.pedestrian&&abs(a.width-b.width)<=.24&&abs(a.height-b.height)<=.29;
}
function matchBoxes(a:Segment[],b:Segment[],dx=0,dy=0){
  const used=new Set<Segment>(),pairs:{a:Segment;b:Segment;error:number}[]=[];
  for(const x of a){
    let hit:Segment|undefined,error=.205;
    for(const y of b){
      if(used.has(y)||!consistent(x,y))continue;
      const e=hypot(y.cx-x.cx-dx,y.cy-x.cy-dy);
      if(e<error){hit=y;error=e}
    }
    if(hit){pairs.push({a:x,b:hit,error});used.add(hit)}
  }
  return pairs;
}
function family(a:Box,b:Box){
  return !touches(a,b)&&abs(a.width-b.width)<.33&&abs(a.height-b.height)<.42&&
    (abs(a.cx-b.cx)<.24||abs(a.cy-b.cy)<.26);
}
function insideMask(wall:Size,mosaic:PanoramaTexture,box:Box){
  let visible=0;
  for(let y=0;y<10;y++)for(let x=0;x<10;x++){
    const i=Math.floor((.5+(box.cx+(.1*x-.45)*box.width)/wall.width)*mosaic.width);
    const j=Math.floor((1-(box.cy+(.1*y-.45)*box.height)/wall.height)*mosaic.height);
    if(mosaic.pixels[4*(j*mosaic.width+i)+3]>=200)visible++;
  }
  return visible>=60;
}
function railBand(view:Mask,box:Segment,wall:Size){
  const {w,h,rails}=view;
  const cx=round(w*(.5+box.cx/wall.width)),base=round(h*(1-(box.cy-box.height/2)/wall.height));
  const half=round(box.width*w/(2*wall.width));
  let run=0;
  for(let y=max(0,base-10);y<min(h,base+3);y++){
    let support=0;
    for(let x=cx-half;x<cx+half;x++)support+=rails[y*w+x];
    run=support>=half*.8?run+1:0;
    if(run>=3)return true;
  }
  return false;
}
export function pairedMasks(wall:Size,rgb:Uint8Array[],mosaic:PanoramaTexture,known:Box[],local=false){
  const [a,b]=rgb.map(v=>maskView(wall,v,mosaic.width,mosaic.height));
  if(!a||!b||(!mosaic.anchored&&!local))return [];
  const observations=matchBoxes(a.boxes,b.boxes).map(({a,b})=>({
    ...a,cx:(a.cx+b.cx)/2,cy:(a.cy+b.cy)/2,width:(a.width+b.width)/2,height:(a.height+b.height)/2,
  })).filter(o=>insideMask(wall,mosaic,o));
  const peers=[...observations.filter(o=>!o.pedestrian),...known];
  if(!local)for(const o of observations)
    if(!o.pedestrian&&railBand(a,o,wall)&&railBand(b,o,wall))o.railEvidence=true;
  return observations.filter(o=>!known.some(p=>touches(o,p))&&
    (o.pedestrian?peers.filter(p=>abs(p.cx-o.cx)<.42).length>=2:peers.some(p=>family(o,p)))).slice(0,60);
}

// Independent local registration when the entire wall does not correlate.
// The same translation must account for at least three disjoint openings,
// spanning two axes. Reject a periodic pattern with an equally good offset.
export function alignMasks(left:Mask,right:Mask){
  const a=left.boxes.filter(o=>!o.pedestrian),b=right.boxes.filter(o=>!o.pedestrian);
  if(a.length<3||b.length<3)return;
  const hypotheses:{x:number;y:number;n:number;mean:number}[]=[];
  for(const p of a)for(const q of b){
    const x=q.cx-p.cx,y=q.cy-p.cy;
    if(abs(x)>1.35||abs(y)>.7||!consistent(p,q)||hypotheses.some(h=>hypot(x-h.x,y-h.y)<.1))continue;
    const pairs=matchBoxes(a,b,x,y);
    if(pairs.length<3||max(...pairs.map(m=>m.a.cx))-min(...pairs.map(m=>m.a.cx))<1.3||
       max(...pairs.map(m=>m.a.cy))-min(...pairs.map(m=>m.a.cy))<1.75)continue;
    const dx=pairs.reduce((s,m)=>s+m.b.cx-m.a.cx,0)/pairs.length;
    const dy=pairs.reduce((s,m)=>s+m.b.cy-m.a.cy,0)/pairs.length;
    const mean=pairs.reduce((s,m)=>s+hypot(m.b.cx-m.a.cx-dx,m.b.cy-m.a.cy-dy),0)/pairs.length;
    if(mean<=.13)hypotheses.push({x:dx,y:dy,n:pairs.length,mean});
  }
  hypotheses.sort((u,v)=>v.n-u.n||u.mean-v.mean);
  const best=hypotheses[0];
  if(!best||hypotheses.some(h=>h.n>=best.n-1&&hypot(h.x-best.x,h.y-best.y)>.28))return;
  return best;
}

// Apply only the horizontal GPS bias of a neighbouring anchored capture.
// Its vertical pose and camera orientation are never copied. This is only
// a seed for independent segmentation, not a second LiDAR observation.
export function biasSeed(w:PanoramaWall,a:Camera,b:Camera,u:PanoramaView,v:PanoramaView){
  if(!a.anchored||b.anchored||a.flipped!==b.flipped||!u.sequence||u.sequence!==v.sequence||
    hypot(u.east-v.east,u.north-v.north)>10)return;
  const x=u.east-v.east,y=u.north-v.north;
  const c=a.c+x*w.ux+y*w.uy,d=a.d+y*w.ux-x*w.uy;
  if(d<3||d>35||abs(c)>w.width/2+d||abs(d-b.d)>4||abs(c-b.c)>4)return;
  return {...b,c,d};
}
