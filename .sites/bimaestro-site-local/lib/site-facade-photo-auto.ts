import {makeSurvey,type PhotoRegistration,type Feature,type Proof} from './site-architecture';
import type {Survey as Analysis,PanoramaWall} from './site-panorama-detect';
import {inset,type Survey} from './site-bays';
import type {Target} from './site-street';
import {facadeLines} from './site-facade-lines';
import {facadeArches} from './site-facade-arches';
import {archedWindows,windowHead} from './site-facade-window-head';
import {joineryCandidates} from './site-facade-joinery';
import {observedRailings} from './site-facade-railings';
import {observedBars,corroborateBars} from './site-facade-bars';
import {courtAxis} from './site-facade-portal';
import {facadeSolids} from './site-facade-solids';
import {facadeContours,possibleEntrance} from './site-facade-contours';
import {observedBlind} from './site-facade-blinds';
import {repeatedBars} from './site-facade-repeat-bars';
import {widthFamilies} from './site-facade-consistency';

type District={east:number;north:number;blocks:{id:string;rings:number[][][]}[]};
export type Observation={target:Target;data:Analysis;arches:Feature[]};

// Weaker rectangles already seen in both panoramas require two independent
// neighbours AND a local frame, sill or shutter. Never fill a missing cell.
export function corroborated(o:Feature,peers:Feature[],details:Feature[]){
  if(o.confidence!=='review'||!(Math.abs(o.centerDiff??Infinity)<=Math.min(.18,o.width*.15)))return false;
  const similar=peers.filter(p=>p.confidence==='strong'&&p.kind==='fenêtre'&&
    Math.abs(p.width-o.width)<.28*o.width&&Math.abs(p.height-o.height)<.23*o.height);
  return similar.some(p=>Math.abs(p.cx-o.cx)<.16&&Math.abs(p.cy-o.cy)>o.height)&&
    similar.some(p=>Math.abs(p.cy-o.cy)<.16&&Math.abs(p.cx-o.cx)>o.width)&&
    details.some(f=>['appui','encadrement','volet'].includes(f.kind));
}

export function observeWall(target:Target,data:Analysis):Observation|undefined{
  if(!data.texture||data.status!=='review'||data.texture.coverage<.2)return;
  if(!data.texture.anchored&&!(data.localPair&&data.partial&&!data.openings.length&&
    data.contours&&data.contours.length>=3&&data.contours.every(o=>o.segmented&&o.localPair)))return;
  if(data.texture.coverage<.45&&(!data.partial||
    (data.openings.filter(o=>o.confidence==='strong').length<2&&(data.contours?.length??0)<2)))return;
  makeSurvey(target,data,[],2); // Validate IDs, source, license and timestamps.
  return {target,data,arches:data.partial?[]:facadeArches(data.texture,target.wall)};
}

// The second observation needs two other cameras, facing the reverse side,
// with a matching arch in the same position. An aligned courtyard alone
// never yields a passage. The shell still has to pass cutArcade.
export function oppositeArch(site:District,a:PhotoObservation,f:Feature,b:PhotoObservation){
  if(f.kind!=='arche'||!a.data.texture?.anchored||!b.data.texture?.anchored||
     a.target.buildingId!==b.target.buildingId||
     new Set([...a.data.viewIds,...b.data.viewIds]).size!==4)return;
  const wall=a.target.wall,other=b.target.wall;
  if(wall.ux*other.ux+wall.uy*other.uy>-.9996)return;
  const rings=site.blocks.find(v=>v.id===a.target.buildingId)?.rings;
  if(!rings?.length)return;
  const axis=courtAxis(wall,site.east,site.north,rings,f.cx);
  if(rings.length>1&&!axis)return;
  for(const g of b.arches){
    const x=other.east+g.cx*other.ux-wall.east-f.cx*wall.ux;
    const y=other.north+g.cx*other.uy-wall.north-f.cx*wall.uy;
    const depth=y*wall.ux-x*wall.uy;
    if(g.kind!=='arche'||depth<1||depth>80||Math.abs(x*wall.ux+y*wall.uy)>.18||
       Math.abs(f.width-g.width)>.18||Math.abs(f.height-g.height)>.18||
       Math.abs((f.rise??0)-(g.rise??0))>.12||
       (axis&&Math.abs(axis.distance-depth)>.15))continue;
    return {...f,confirmedExit:true,courtDistance:axis?.distance};
  }
}

function sameWall(a:PanoramaWall,b:PanoramaWall){
  return Math.hypot(a.east-b.east,a.north-b.north)<.02&&a.ux*b.ux+a.uy*b.uy>.9999;
}

// Keep the primary survey's opening references intact for the legacy preview.
// Secondary apertures are cut exclusively by the multi-wall geometry pass.
function mergeWall(primary:Survey,side:Proof):Survey{
  const first=primary.architecture!.proof;
  const elements=first.elements.filter(f=>!sameWall(side.wall,f.hostWall??first.wall)||
    !side.elements.some(e=>overlap(f,e)));
  elements.push(...side.elements.map(f=>({...f,hostWall:side.wall})));
  const sources=new Map([...first.sources,...side.sources].map(v=>[v.id,v]));
  const proof:Proof={
    ...first,elements,sources:[...sources.values()],
    photoWalls:[...(first.photoWalls??[]),...(side.photoWalls??[])],
  };
  return {...primary,architecture:{proof}};
}


type Features={elements:Feature[];estimated:Proof['elements']};
export type CompactObservation={
  target:Target;data:PhotoRegistration;arches:Feature[];bands:Feature[];
  features:{single:Features;multiple:Features};
};
export type PhotoObservation=Observation|CompactObservation;

// Everything that needs pixels runs once per mode, inside the photo worker.
// Keep bands separate: a later observation on the opposite wall can turn an
// inferred closed doorway into a verified passage, without retaining its JPEG.
export function compactObservation(obs:Observation,prior?:Proof):CompactObservation {
  const {target,data,arches}=obs;
  const {texture,viewIds,status,median,matches,p90}=data;
  if(!texture||(!texture.anchored&&!data.localPair))throw Error('Façade non recalée.');
  const bands=data.partial?[]:facadeLines(texture,target.wall,data.openings);
  const single=extractPicture(obs,prior,false,bands);
  const multiple=extractPicture(obs,prior,true,bands);
  const {alternate:_,...wallTarget}=target;
  return {target:wallTarget,arches,bands,features:{single,multiple},
    data:{viewIds,status,median,matches,p90,texture:{coverage:texture.coverage,anchored:texture.anchored}}};
}

function extractPicture(obs:Observation,prior:Proof|undefined,multi:boolean,bands:Feature[]):Features {
  const {data,target:{wall:w}}=obs;
  const previous=prior?.elements.map(f=>({...f,hostWall:f.hostWall??prior.wall}))??[];
  const same=(f:typeof previous[number])=>sameWall(w,f.hostWall);
  const elements:Feature[]=[],estimated:Proof['elements']=[];
  // An observed surround can be represented on a closed wall. It never
  // sets confirmedExit and never enters the boolean passage operation.
  for(const f of obs.arches){
    if(f.archBand)
      elements.push({...f,kind:'archivolte',projection:Math.min(.14,.45*f.archBand),confirmedExit:false});
    // A visible arch does not establish a through passage or the type of
    // closure. Keep the contour, label the proposed closure as estimated.
    else if(multi&&f.kind==='arche'&&(f.support??0)>=9&&f.rise&&f.rise>=.2&&
        f.rise<=Math.min(f.width/2,f.height-.5)&&f.cy===f.height/2&&
        Math.abs(f.cx)+f.width/2<=w.width/2-.02&&f.height<=w.height-.02&&
        !previous.some(e=>same(e)&&overlap(f,e)))
      estimated.push({...f,kind:'porte',depth:.22,confidence:'review',confirmedExit:false,
        status:'estimated',depthStatus:'estimated'});
  }
  const peers:Feature[]=data.openings.filter(o=>!obs.arches.some(f=>overlap(o,f))).map(o=>({...o,kind:'fenêtre'}));
  for(const opening of peers){
    const details=joineryCandidates(data.texture!,w,[opening]);
    if(opening.confidence!=='strong'&&!corroborated(opening,peers,details))continue;
    opening.divisions=observedBars(data.texture!,w,opening);
    const crown=windowHead(data.texture!,w,opening);
    if(crown)Object.assign(opening,crown);
    elements.push(opening,...details);
  }
  const railings=observedRailings(data.texture!,w,elements);
  if(elements.length+railings.length<=150)elements.push(...railings);
  for(const f of bands)
    if(elements.length<150&&
       ![...elements,...obs.arches,...previous.filter(same)].some(e=>overlap(f,e)))elements.push(f);
  if(multi){
    // These contours use a fused view rather than two independently
    // matched rectangles. Do not promote them to measured windows.
    for(const f of data.partial?[]:archedWindows(data.texture!,w)){
      if(elements.length+estimated.length>=150||estimated.length>=75)break;
      const padded={...f,width:f.width+.04,height:f.height+.04};
      if([...elements,...obs.arches,...estimated,...previous.filter(same)].some(e=>overlap(padded,e)))continue;
      estimated.push({...f,depth:inset,status:'estimated',depthStatus:'estimated'});
    }
    const contours=[...(data.partial?[]:facadeContours(data.texture!,w,data.openings)),...data.contours??[]];
    for(const bay of contours){
      if(elements.length+estimated.length>=150||estimated.length>=75)break;
      const padded={...bay,width:bay.width+.12,height:bay.height+.12};
      // Never reinterpret a doorway, arch or existing bay as a window.
      if([...elements,...obs.arches,...estimated,...previous.filter(same)].some(e=>overlap(padded,e)))continue;
      if('pedestrian' in bay&&bay.pedestrian){
        estimated.push({...bay,kind:'porte',depth:.18,confirmedExit:false,confidence:'review',
          imageContour:true,depthStatus:'estimated',status:'estimated'});
        continue;
      }
      const o:Feature={...bay,kind:'fenêtre',imageContour:true,confidence:'review'};
      if(o.segmented&&!data.partial){
        const crown=windowHead(data.texture!,w,o);
        if(crown)Object.assign(o,crown);
      }
      o.divisions=observedBars(data.texture!,w,o);
      const details=data.localPair?[]:joineryCandidates(data.texture!,w,[o]);
      estimated.push({...o,depth:o.monoDepth??inset,status:'estimated',depthStatus:'estimated'});
      for(const d of details){
        if(elements.length+estimated.length>=150||estimated.length>=75)break;
        if([...elements,...estimated,...previous.filter(same)].some(e=>e.kind===d.kind&&overlap(d,e)))continue;
        estimated.push({...d,imageContour:true,depth:d.projection,status:'estimated',depthStatus:'estimated'});
      }
    }
    const apertures=[...elements,...estimated].filter(e=>e.kind==='fenêtre'&&!e.rise);
    // Both masks can nominate a railing. The geometric detector still has
    // to find the horizontal members and posts and, for a balcony, a slab.
    const supported=apertures.filter(f=>f.segmented&&f.railEvidence);
    if(supported.length&&!data.partial){
      for(const rail of observedRailings(data.texture!,w,supported)){
        if(elements.length+estimated.length>=150||estimated.length>=75)break;
        if([...elements,...estimated,...previous.filter(same)].some(e=>e.kind===rail.kind&&overlap(rail,e)))continue;
        estimated.push({...rail,depth:rail.projection,segmented:true,status:'estimated',depthStatus:'estimated'});
      }
    }
    corroborateBars(data.texture!,w,apertures);
    const door=data.partial?undefined:possibleEntrance(data.texture!,w,apertures);
    if(door&&elements.length+estimated.length<150&&estimated.length<75&&
      ![...elements,...obs.arches,...estimated,...previous.filter(same)].some(e=>overlap(door,e)))
      estimated.push({...door,kind:'porte',imageContour:true,depth:.18,confirmedExit:false,
        confidence:'review',status:'estimated',depthStatus:'estimated'});
    const upper=apertures.filter(f=>f.cy-f.height/2>2.1&&
      (!door||f.cy>door.cy+.6));
    for(const group of widthFamilies(upper)){
      const bars=repeatedBars(data.texture!,w,group);
      if(bars)for(const o of group)o.repeatedBars=bars;
    }
    for(const o of apertures){
      if(elements.length+estimated.length>=150||estimated.length>=75)break;
      if([...elements,...estimated].some(v=>v.kind==='volet'&&overlap(o,v)))continue;
      const ratio=observedBlind(data.texture!,w,o);
      if(!ratio)continue;
      const height=o.height*ratio;
      estimated.push({kind:'volet',rolling:true,imageContour:true,projection:.03,depth:.03,
        cx:o.cx,cy:o.cy+(o.height-height)/2,width:o.width,height,
        confidence:'review',status:'estimated',depthStatus:'estimated'});
    }
  }
  return {elements,estimated};
}

// Never store rectified pixel buffers. Multi-wall estimates are opt-in here:
// only the new cutting pass can safely handle non-primary and ground openings.
export function photoSurveys(site:District,observations:PhotoObservation[],lidar:Survey[],multi=false){
  const rows=new Map<string,Survey>();
  const cost=new Map<string,number>();
  let room=12000;
  for(const record of lidar){
    const proof=record.architecture?.proof;
    if(!proof?.solidView)continue;
    const size=facadeSolids(proof).length;
    room-=size;
    cost.set(record.buildingId,size);
  }
  let arches=0;
  for(const obs of observations){
    const {target,data}=obs,id=target.buildingId;
    arches+=obs.arches.length;
    const prior=lidar.find(v=>v.buildingId===id)?.architecture?.proof;
    const w=target.wall;
    const previous=prior?.elements.map(f=>({...f,hostWall:f.hostWall??prior.wall}))??[];
    const same=(f:typeof previous[number])=>sameWall(w,f.hostWall);
    const primary=rows.get(id);
    if(primary?.architecture?.proof.exitEvidence)continue;
    const matches=observations.filter(v=>v!==obs&&v.target.buildingId===id);
    const reverse=matches.find(other=>obs.arches.some(f=>oppositeArch(site,obs,f,other)));
    if(!reverse&&primary&&(!multi||primary.architecture?.proof.photoWalls?.some(v=>sameWall(w,v.wall))))continue;
    const bands='features' in obs?obs.bands:obs.data.partial?[]:facadeLines(obs.data.texture!,w,obs.data.openings);
    let elements:Feature[]=[],estimated:Proof['elements']=[];
    if(reverse){
      for(const f of obs.arches){
        const matched=oppositeArch(site,obs,f,reverse);
        if(matched)elements.push(matched);
      }
      for(const f of bands)
        if(elements.length<150&&
           ![...elements,...obs.arches,...previous.filter(same)].some(e=>overlap(f,e)))elements.push(f);
    }else{
      const picked='features' in obs?obs.features[multi?'multiple':'single']:extractPicture(obs,prior,multi,bands);
      elements=picked.elements;
      estimated=picked.estimated;
    }
    if(!elements.length&&!estimated.length)continue;
    try{
      let row=makeSurvey(target,data,elements,4,true);
      const proof=row.architecture!.proof;
      proof.automatic=true;
      proof.elements.push(...estimated.slice(0,150-proof.elements.length));
      if(reverse){
        const exit=makeSurvey(reverse.target,reverse.data,[],2);
        proof.sources.push(...exit.architecture!.proof.sources);
        proof.exitEvidence='paired-images';
      }else if(multi){
        proof.photoWalls=[{wall:w,viewIds:[...data.viewIds],median:proof.median,p90:proof.p90,
          matches:proof.matches,coverage:proof.coverage}];
      }
      if(primary&&!reverse){
        row=mergeWall(primary,proof);
      }else if(prior){
        proof.elements.push(...previous.filter(f=>!same(f)||!proof.elements.some(e=>overlap(f,e))));
        proof.courtCandidate=reverse?undefined:prior.courtCandidate;
      }
      const merged=row.architecture!.proof;
      if(merged.elements.length>150)continue;
      // Replacing a wall releases its old allocation. Do not lose a
      // previously valid survey to a later pair that exceeds the file cap.
      const size=facadeSolids(merged).length;
      const available=room+(cost.get(id)??0);
      if(size>available)continue;
      room=available-size;
      cost.set(id,size);
      delete row.architecture!.texture;
      rows.set(id,row);
    }catch{ /* Skip a single incompatible wall. The LiDAR result is independent. */ }
  }
  return {rows:[...rows.values()],arches};
}

function overlap(a:{cx:number;cy:number;width:number;height:number},b:Feature){
  const band=b.archBand??0;
  return Math.abs(a.cx-b.cx)<(a.width+b.width)*.5+band&&
    a.cy-a.height*.5<b.cy+b.height*.5+band&&a.cy+a.height*.5>b.cy-b.height*.5;
}
