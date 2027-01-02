import { Vector2 } from 'three';
import { isOpening, isPassage, type Proof } from './site-architecture';
import type { Survey } from './site-bays';
import { hasFacade, neighbours } from './site-windows';
import { eaves } from './site-facade-auto';
import { facadeSolids } from './site-facade-solids';
import { consistentElevation } from './site-facade-consistency';
import { streetGround } from './site-facade-threshold';

type Block = Parameters<typeof hasFacade>[0] & {id:string;lidarKind?:string};
type Site = {east:number;north:number;r:number;blocks:Block[];groundAt?:(x:number,y:number)=>number;
  accesses?:ReadonlyMap<string,import('./site-facade-access').Access>};
type Wall = Proof['wall'];
type Element = Proof['elements'][number];
const foot=.3048;
const same=(a:Wall,b:Wall)=>Math.hypot(a.east-b.east,a.north-b.north)<.025&&a.ux*b.ux+a.uy*b.uy>.999;
const clamp=(v:number,a:number,b:number)=>Math.max(a,Math.min(v,b));
const median=(xs:number[])=>xs.sort((a,b)=>a-b)[Math.floor(xs.length/2)];
const centred=(a:Wall,b:Wall)=>(a.east-b.east)*b.ux+(a.north-b.north)*b.uy;
const offset=(a:Wall,b:Wall)=>(a.east-b.east)*b.uy-(a.north-b.north)*b.ux;
const intersects=(a:Element,b:Element,gap=.085)=>
  Math.abs(a.cx-b.cx)<(a.width+b.width)/2+gap&&Math.abs(a.cy-b.cy)<(a.height+b.height)/2+gap;

function elevations(site:Site,b:Block) {
  const ring=b.rings[0], eave=eaves(b);
  const area=ring.reduce((a,[x,y],i)=>{
    const [u,v]=ring[(i+1)%ring.length];return a+x*v-y*u;
  },0)/2;
  const walls:Wall[]=[];
  if(Math.abs(area)<28)return walls;
  const sign=Math.sign(area);
  for(let i=0;i<ring.length;i++){
    const a=ring[i],c=ring[(i+1)%ring.length];
    const x=(a[0]+c[0])/2,y=(a[1]+c[1])/2;
    const width=Math.hypot(c[0]-a[0],c[1]-a[1]);
    if(width<3||width>65||Math.hypot(x,y)>Math.min(site.r,250))continue;
    const height=b.envelope?.length?Math.min(eave(a),eave(c)):b.height*foot;
    if(!(height>=3&&height<=80))continue;
    walls.push({east:site.east+x,north:site.north+y,width,height,
      ux:(c[0]-a[0])*sign/width,uy:(c[1]-a[1])*sign/width});
  }
  return walls;
}

// Estimate missing reveal depths and decorative sections separately from
// observation confidence. A deep shelf can only suggest a balcony when it
// also coincides with the foot of an observed low opening or a guardrail.
function detailed(proof:Proof) {
  const items=proof.elements.map(f=>({...f}));
  const local=(f:Element)=>items.filter(g=>same(f.hostWall??proof.wall,g.hostWall??proof.wall));
  for(const f of items) {
    if(f.kind==='volet'&&f.rolling){
      // The repetitive slats often start below the actual head box. Extend
      // the guides to the head rather than leaving a floating metal sheet.
      const bay=local(f).find(e=>e.kind==='fenêtre'&&Math.abs(e.cx-f.cx)<.12&&intersects(e,f));
      if(bay){
        const missing=bay.cy+bay.height/2-f.cy-f.height/2;
        if(missing>0&&missing<Math.min(.70,bay.height*.30)){
          f.height+=missing;f.cy+=missing/2;
          f.status='estimated';
        }
      }
    }
    if(isOpening(f.kind)){
      f.depth??=.16;
      const trim=local(f).some(g=>['appui','encadrement','volet','archivolte'].includes(g.kind)&&intersects(f,g,.2));
      if(f.kind==='porte')f.finish='portal';
      else if(f.rise||(!trim&&!f.divisions))f.finish='casement';
    }
    if(f.kind==='fronton'&&f.crest)f.finish='pediment';
  }
  for(const slab of items.slice()){
    if(slab.kind!=='balcon'&&!(slab.kind==='moulure'&&slab.status==='lidar'&&(slab.depth??0)>=.46))continue;
    if(slab.width<1.6||slab.width>14||slab.cy<2.1)continue;
    const z=slab.cy+slab.height/2;
    const peers=local(slab).filter(f=>Math.abs(f.cx-slab.cx)<slab.width/2&&Math.abs(f.cy-f.height/2-z)<.33);
    const rail=peers.find(f=>f.kind==='garde-corps');
    const door=peers.some(f=>isOpening(f.kind)&&f.status==='photograph'&&f.height>=1.95);
    if(slab.kind!=='balcon'&&!rail&&!door)continue;
    const d=clamp(slab.depth??.82,.48,1.8);
    if(slab.kind!=='balcon'){
      // Retain the measured shelf as evidence, add only a deeper lip.
      if(d<.72)items.push({...slab,kind:'balcon',depth:.8,projection:.8,status:'estimated',depthStatus:'estimated',confidence:'review'});
    }
    if(rail){
      if(rail.depthStatus==='estimated')rail.depth=rail.projection=Math.max(.36,d-.06);
    }else if(z+1<(slab.hostWall??proof.wall).height){
      items.push({kind:'garde-corps',cx:slab.cx,cy:z+.5,height:1,width:slab.width-.1,
        hostWall:slab.hostWall,depth:Math.max(d,.8)-.06,balusters:Math.min(60,Math.floor(slab.width/.13)),
        confidence:'review',status:'estimated',depthStatus:'estimated'});
    }
  }
  return items;
}

function estimated(wall:Wall,kind:Element['kind'],cx:number,lo:number,hi:number,width:number,depth:number,finish?:Element['finish'],rise?:number):Element{
  return {kind,hostWall:wall,cx,cy:(lo+hi)/2,width,height:hi-lo,depth,finish,rise,
    confidence:'review',status:'estimated',depthStatus:'estimated',
    ...(kind==='porte'?{confirmedExit:false}:{})};
}

// Fill a single interior gap only when independently supported by a vertical
// alignment and regular spacing on both sides. Never extend a photographed
// row past its endpoints or convert a missing cell to a door.
function completeRow(w:Wall,items:Element[]){
  const observed=items.filter(f=>f.status==='photograph'&&f.kind==='fenêtre');
  const extra:Element[]=[];
  for(const f of observed){
    const peers=observed.filter(g=>Math.abs(g.cy-f.cy)<.17&&Math.abs(g.width-f.width)<.19&&Math.abs(g.height-f.height)<.25).sort((a,b)=>a.cx-b.cx);
    const i=peers.indexOf(f);
    if(i<1||i+2>=peers.length)continue;
    const next=peers[i+1],step=(next.cx-f.cx)/2,cx=f.cx+step;
    if(step<f.width+.55||step>5||Math.abs(f.cx-peers[i-1].cx-step)>.18||Math.abs(peers[i+2].cx-next.cx-step)>.18)continue;
    if(!observed.some(g=>Math.abs(g.cx-cx)<.18&&Math.abs(g.cy-f.cy)>f.height))continue;
    const rise=f.rise&&next.rise?(f.rise+next.rise)/2:undefined;
    const bay=estimated(w,'fenêtre',cx,f.cy-f.height/2,f.cy+f.height/2,f.width,.16,'casement',rise);
    if(!items.some(g=>intersects(bay,g)))extra.push(bay);
  }
  return extra;
}

function propose(site:Site,b:Block,w:Wall,visible:Element[],adjacent:ReturnType<typeof neighbours>,axis?:Wall) {
  const x=w.east-site.east,y=w.north-site.north;
  const ground=site.groundAt;
  const z=ground?median([-.35,0,.35].map(t=>foot*(ground(x+w.ux*w.width*t+w.uy,y+w.uy*w.width*t-w.ux)-b.base))):0;
  if(!Number.isFinite(z)||z>w.height-2.7)return [];
  const bottom=Math.max(0,z),h=w.height-bottom;
  const result:Element[]=[];
  const supported=(f:Element)=>{
    const lo=b.base+(f.cy-f.height/2)/foot,hi=b.base+(f.cy+f.height/2)/foot;
    const p=new Vector2(x+w.ux*f.cx,y+w.uy*f.cx);
    return !adjacent(b,p,w.ux,w.uy).some(a=>a.low<hi&&a.high>lo);
  };
  if(visible.some(f=>f.status==='photograph'||isOpening(f.kind)))
    return completeRow(w,visible).filter(supported);
  const center=axis&&same(w,axis);
  const classical=!!axis;
  const wideBand=visible.find(f=>f.kind==='moulure'&&f.width>w.width*.48&&f.cy>bottom+h*.30&&f.cy<bottom+h*.62);
  const split=wideBand?.cy??bottom+.44*h;
  const addBay=(f:Element)=>{
    // Let measured bands constrain the nearest lintel and sill. A crest
    // touching only a top floor must not invalidate an otherwise clear row.
    for(const band of visible){
      if(!['moulure','corniche'].includes(band.kind)||!intersects(f,band,.29))continue;
      const lo=f.cy-f.height/2,hi=f.cy+f.height/2;
      const a=band.cy>f.cy?lo:Math.max(lo,band.cy+band.height/2+.24);
      const b=band.cy>f.cy?Math.min(hi,band.cy-band.height/2-.29):hi;
      if(b-a<Math.max(1.05,f.height*.68))return;
      f.height=b-a;f.cy=(a+b)/2;
    }
    if(Math.abs(f.cx)+f.width/2+.24>w.width/2||f.cy+f.height/2>w.height-.25||
      !supported(f)||[...visible,...result].some(g=>intersects(f,g,.16)))return;
    result.push(f);
  };
  if(center&&w.width>=4&&w.width<=14&&h>=8){
    const span=Math.min(w.width*.53,(split-bottom)*.76,5.4);
    // Closed recess, never a tunnel. Both an observed curved pediment AND
    // alignment with an interior court are required for this hypothesis.
    addBay(estimated(w,'porte',0,bottom,split-.5,span,.32,'portal',span*.46));
    const top=w.height-.95,upper=top-split;
    const lintel=upper>6.2?split+upper*.61:top;
    const opening=estimated(w,'fenêtre',0,split+.39,lintel,Math.min(w.width*.68,5.7),.24,'french');
    if(upper>3.1&&upper<11)addBay(opening);
    if(result.includes(opening)){
      // Wide projected ledge measured below a recessed central bay on
      // the court axis. The balcony and all ironwork remain hypotheses.
      if(wideBand&&(wideBand.depth??0)>=.46&&wideBand.width>=opening.width*.9){
        const width=Math.min(w.width-.32,Math.max(wideBand.width,opening.width+.64));
        const depth=clamp((wideBand.depth??0)*1.5,.75,1.35);
        result.push(estimated(w,'balcon',0,split+.07,split+.39,width,depth,'ironwork'));
      }
      if(upper>6.2){
        const width=w.width*.19;
        for(const u of [-1,0,1])addBay(estimated(w,'fenêtre',u*w.width*.264,lintel+.7,top,width,.17,'casement'));
      }
    }
  }else{
    const levels=b.levels&&h/b.levels>=2.45&&h/b.levels<=4.8?b.levels:Math.max(1,Math.round(h/3.2));
    const projecting=classical&&offset(w,axis)>.45;
    const rows=classical&&h>=8?[[bottom,split],...(
      projecting||w.height-split<6.4?[[split,w.height]]:[[split,(split+w.height)/2],[(split+w.height)/2,w.height]]
    )]:Array.from({length:levels},(_,i)=>[bottom+i*h/levels,bottom+(i+1)*h/levels]);
    const cols=Math.max(1,Math.round(w.width/(classical?3.45:3.05)));
    if(cols*rows.length>90)return [];
    const step=w.width/cols;
    for(const [lo,hi] of rows){
      const size=hi-lo;
      if(size<2.42||size>9)continue;
      const tall=classical&&size>5;
      const width=clamp(step*(projecting&&lo>bottom?.49:.4),.84,1.88);
      const height=classical?clamp(size*(tall?.48:.55),1.25,3.55):clamp(size*.45,1.1,1.55);
      const sill=lo+(size-height)*.53;
      for(let i=0;i<cols;i++){
        const u=(i-(cols-1)/2)*step;
        addBay(estimated(w,'fenêtre',u,sill,sill+height,width,.16,classical?'casement':undefined,tall?width*.47:undefined));
      }
    }
  }
  if(!result.length)return [];
  if(classical&&h>8){
    result.push(estimated(w,'soubassement',0,bottom,split-.25,w.width,.068,'ashlar'));
    if(!wideBand)result.push(estimated(w,'moulure',0,split-.1,split+.1,w.width,.24));
  }
  if(!visible.some(f=>f.kind==='corniche')){
    const cap=estimated(w,'corniche',0,w.height-.25,w.height-.04,w.width,classical?.29:.12);
    if(!result.some(f=>intersects(cap,f)))result.push(cap);
  }
  return result;
}

// Work from the untouched survey every time. Reserve the cost of all observed
// features first, then upgrade complete elevations in order of evidence.
// A new estimate may not evict an observed feature or partially fill a storey.
// Layout simulation is reserved for explicit comparisons. Without it, a
// measured sill or a footprint cannot create a single additional opening.
export function estimatedFacades(site:Site,rows:Survey[],simulateLayout=true):Survey[]{
  const records=new Map(rows.map(r=>[r.buildingId,r]));
  const blocks=site.blocks.filter(b=>!b.lidarKind&&b.rings[0]?.length>=3);
  const adjacent=neighbours(blocks);
  const sizes=new Map<string,number>();
  let available=12000;
  for(const row of rows){
    const p=row.architecture?.proof;
    if(p?.solidView){
      const size=facadeSolids(p).length;
      sizes.set(row.buildingId,size);
      available-=size;
    }
  }
  const queue=blocks.map(b=>{
    const row=records.get(b.id),proof=row?.architecture?.proof;
    const distance=Math.min(...b.rings[0].map(([x,y])=>Math.hypot(x,y)));
    const crest=proof?.elements.find(f=>f.kind==='fronton'&&f.status==='lidar'&&f.crest);
    const axis=proof?.courtCandidate&&crest?(crest.hostWall??proof.wall):undefined;
    return {b,row,proof,axis,priority:distance-(axis?1500:proof?.sources.length?1000:proof?100:0)};
  }).sort((a,b)=>a.priority-b.priority||a.b.id.localeCompare(b.b.id));
  for(const {b,row,proof,axis} of queue){
    // Paired ground returns can support a passage without any evidence of
    // windows. Let the independent cut/clearance checks decide the passage.
    const access=site.accesses?.get(b.id);
    if(!simulateLayout&&!proof&&!access)continue;
    if(row&&(!proof?.automatic||proof.reliefMode||proof.exitEvidence||proof.elements.some(f=>isPassage(f.kind))))continue;
    if(!proof&&(records.size>=150||(!access&&(available<6||!hasFacade(b)))))continue;
    const walls=elevations(site,b);
    const main=proof?.wall??access?.wall??walls[0];
    if(!main)continue;
    const base:Proof={...(proof??{wall:main,method:'Gabarit du bâtiment · estimation',sources:[],status:'estimated',
      median:null,p90:null,matches:0,anchored:false,coverage:null}),automatic:true,solidView:true,
      sectionStatus:'estimated',reliefMode:'estimated',elements:[]};
    const reserved=sizes.get(b.id)??0;
    const limit=Math.min(available+reserved,Math.max(proof?.sources.length||axis?3800:420,reserved));
    let cost=0;
    function append(items:Element[]){
      if(!items.length||base.elements.length+items.length>300)return false;
      const next={...base,elements:base.elements.concat(items)};
      if(JSON.stringify(next).length>188*1024)return false;
      let count:number;
      try{count=facadeSolids(next).length}catch{return false}
      if(count>limit)return false;
      base.elements=next.elements;cost=count;
      return true;
    }
    const aligned=proof&&consistentElevation(proof,(wall,cx)=>streetGround(site,b,wall,cx));
    const fitted=proof&&aligned&&aligned!==proof.elements&&append(detailed({...proof,elements:aligned}));
    if(proof&&!fitted&&!append(detailed(proof))){
      // If the full casements would exceed the file budget, retain the
      // observed frames first. Never extrude a square pane across an arch.
      const simple=proof.elements.filter(f=>f.status!=='estimated').map(f=>({...f}));
      for(const f of simple)if(isOpening(f.kind)&&f.rise)f.finish='casement';
      if(!append(simple)){
        for(const f of simple)if(isOpening(f.kind)&&f.rise){
          delete f.rise;
          delete f.finish;
        }
        if(!append(simple)){
          if(!simple.length)records.delete(b.id);
          continue;
        }
      }
    }
    const distance=(w:Wall)=>Math.hypot(w.east-site.east,w.north-site.north);
    const lateral=(w:Wall)=>axis&&w.ux*axis.ux+w.uy*axis.uy>.997&&
      Math.abs(offset(w,axis))<axis.width*.27&&Math.abs(w.height-axis.height)<axis.height*.18&&
      Math.abs(centred(w,axis))<axis.width*4;
    const rank=(w:Wall)=>lateral(w)&&axis?Math.abs(centred(w,axis))-1000:
      base.elements.some(f=>same(f.hostWall??main,w))?distance(w)-400:distance(w);
    walls.sort((a,b)=>rank(a)-rank(b));
    for(const w of simulateLayout?walls:[]){
      if(limit-cost<5||base.elements.length>=300)break;
      const visible=base.elements.filter(f=>same(f.hostWall??main,w));
      if(!hasFacade(b,!!visible.length||!!lateral(w)))continue;
      if(axis&&!lateral(w)&&!visible.length)continue;
      // On photographed elevations only cut observed pairs and supported
      // image contours. An empty patch of wall must stay empty, even when
      // it lies in an otherwise regular row of windows.
      if(proof?.photoWalls?.some(photo=>same(photo.wall,w)))continue;
      const items=propose(site,b,w,visible,adjacent,lateral(w)?axis:undefined);
      if(!items.length)continue;
      if(!append(items)&&!visible.length&&!axis&&cost>=limit*.75)break;
    }
    if(!base.elements.length&&!access)continue;
    if(base.elements.some(f=>f.finish==='ashlar'))
      base.appearance={status:'estimated',material:'calcaire et tuile'};
    if(!proof)base.wall=base.elements[0]?.hostWall??main;
    if(!proof&&access)base.method='IGN LiDAR HD · automatique';
    available-=cost-reserved;
    const w=base.wall;
    records.set(b.id,{buildingId:b.id,wallWidth:w.width,axisL93:[w.ux,w.uy],originL93:[w.east,w.north],
      openings:[],architecture:{proof:base}});
  }
  return [...records.values()];
}
