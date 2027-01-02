import {isOpening,isPassage,type Proof} from './site-architecture';
import {alignThreshold} from './site-facade-threshold';

type Wall=Proof['wall'];
type Item=Proof['elements'][number];
type Box=Pick<Item,'cx'|'cy'|'width'|'height'>;
type Ground=(wall:Wall,cx:number)=>number|undefined;
const abs=Math.abs;
const bottom=(b:Box)=>b.cy-b.height/2;
const top=(b:Box)=>b.cy+b.height/2;
const median=(values:number[])=>{
  const sorted=values.sort((a,b)=>a-b);
  return (sorted[(sorted.length-1)>>1]+sorted[sorted.length>>1])/2;
};
const same=(a:Wall,b:Wall)=>Math.hypot(a.east-b.east,a.north-b.north)<.025&&a.ux*b.ux+a.uy*b.uy>.999;
const overlap=(a:Box,b:Box,margin=.015)=>abs(a.cx-b.cx)<(a.width+b.width)/2+margin&&
  abs(a.cy-b.cy)<(a.height+b.height)/2+margin;
const fits=(b:Box,w:Wall)=>abs(b.cx)+b.width/2<=w.width/2-.025&&
  bottom(b)>=.05&&top(b)<=w.height-.025&&b.width>.02&&b.height>.02;
const original=({cx,cy,width,height,divisions}:Item)=>({cx,cy,width,height,...(divisions?{divisions}:{})});

// Keep ambiguous ends and special bays out of a family. No clustering
// across a large gap, even if a chain of intermediate widths exists.
export function widthFamilies<T extends Box>(bays:T[]):T[][] {
  const groups:T[][]=[];
  for(const f of [...bays].sort((a,b)=>a.width-b.width||a.cx-b.cx||a.cy-b.cy)){
    const group=groups[groups.length-1],prev=group?.[group.length-1];
    if(!group||!prev||f.width-prev.width>Math.min(.24,prev.width*.18)||
      f.width>group[0].width*1.38)groups.push([f]);
    else group.push(f);
  }
  return groups;
}

function floors(all:Item[]){
  const rows:Item[][]=[];
  for(const f of [...all].sort((a,b)=>a.cy-b.cy||a.cx-b.cx)){
    const row=rows[rows.length-1];
    if(!row||f.cy-row[0].cy>.28)rows.push([f]);
    else row.push(f);
  }
  return rows;
}

function attached(b:Item,d:Item){
  if(abs(d.cx-b.cx)>Math.min(.26,b.width*.25))return false;
  switch(d.kind){
    case 'appui':return abs(d.cy-bottom(b))<.32;
    case 'encadrement':return abs(d.cy-b.cy)<.32&&abs(d.height-b.height)<.52;
    case 'volet':return overlap(b,d)&&abs(top(d)-top(b))<.65;
    case 'garde-corps':
    case 'balcon':return abs(bottom(d)-bottom(b))<.72;
    default:return false;
  }
}

// A floor controls height. A vertical stack controls the centre line.
// Only rectangular, existing image openings are eligible. Ground-floor
// storefronts, differing storey heights and blind patches stay independent.
function fitWall(w:Wall,items:Item[],ground:Ground){
  const apertures=items.filter(f=>isOpening(f.kind)||isPassage(f.kind));
  const mutable=(f:Item)=>f.confidence!=='manual'&&
    (f.status==='photograph'||(f.status==='estimated'&&f.imageContour));
  const doors=items.filter(f=>f.kind==='porte'||f.kind==='vitrine');
  const windows=items.filter(f=>f.kind==='fenêtre'&&mutable(f)&&!f.rise&&
    f.width>=.48&&f.width<=2.6&&f.height>=.72&&f.height<=4.2&&
    !doors.some(d=>abs(f.cy-d.cy)<.45||abs(bottom(f)-bottom(d))<.55)&&
    bottom(f)>=(ground(w,f.cx)??0)+2.1);
  const revised=new Map<Item,Item>(),extra:Item[]=[];
  const detail=(b:Item,kind:Item['kind'])=>items.find(d=>d.kind===kind&&attached(b,d));
  const clear=(box:Box,owner?:Item)=>fits(box,w)&&!apertures.some(a=>
    a!==owner&&(overlap(box,a)||overlap(box,revised.get(a)??a)));
  const within=(a:number,b:number)=>abs(a-b)<=Math.min(.22,b*.18);
  const families=widthFamilies(windows);
  for(const d of doors){
    if(d.kind!=='porte'||!d.imageContour)continue;
    const z=ground(w,d.cx);
    if(z===undefined)continue;
    const fitted=alignThreshold(d,z);
    if(fitted!==d&&!apertures.some(a=>a!==d&&overlap(fitted,a)))revised.set(d,fitted);
  }
  for(const family of families){
    if(family.length<3||!family.some(f=>f.status==='photograph'))continue;
    const typical=median(family.map(g=>g.width));
    const modules=family.filter(f=>within(f.width,typical));
    const rows=floors(modules);
    for(const row of rows){
      if(row.length<3)continue;
      const cy=median(row.map(f=>f.cy)),height=median(row.map(f=>f.height));
      const width=median(row.map(f=>f.width));
      const peers=row.filter(f=>abs(f.cy-cy)<=.18&&within(f.width,width)&&
        abs(f.height-height)<=Math.min(f.height*.155,.36)&&
        abs(bottom(f)-(cy-height/2))<.25&&abs(top(f)-(cy+height/2))<.25);
      if(peers.length<3)continue;
      // One uncertain contour may stop at a shutter. Require the registered
      // lintel, a separate sill and three peers before adjusting that foot.
      for(const f of row){
        const sill=detail(f,'appui');
        if(peers.includes(f)||!f.imageContour||!sill||!within(f.width,width))continue;
        if(abs(top(f)-(cy+height/2))<.08&&abs(sill.cy-(cy-height/2))<.26&&
           abs(f.height-height)<Math.min(.36,height*.15))peers.push(f);
      }
      const module=median(modules.map(f=>f.width));
      const commonWidth=abs(module-width)<=.10?module:width;
      for(const f of peers){
        const column=modules.filter(g=>abs(g.cx-f.cx)<.16&&
          (g===f||abs(g.cy-f.cy)>f.height*.65));
        const cx=median(column.map(g=>g.cx));
        const fixed={...f,cx,cy,width:commonWidth,height,fittedFrom:original(f)};
        if(!within(f.width,commonWidth)||abs(f.cx-cx)+abs(f.width-commonWidth)/2>.19||
          !clear(fixed,f))continue;
        // A corroborated family replaces noisy detections on one pane.
        // Never introduce a default grid for a row of featureless glass.
        if(f.repeatedBars){
          const centred=(v:number)=>abs(v-.5)<.04 ? .5 : v;
          fixed.divisions={vertical:f.repeatedBars.vertical.map(centred),
            horizontal:f.repeatedBars.horizontal.map(centred)};
        }
        revised.set(f,fixed);
      }

      const linked=peers.filter(f=>revised.has(f));
      if(linked.length<3){
        for(const f of linked)revised.delete(f);
        continue;
      }
      for(const kind of ['appui','encadrement'] as const){
        const samples=(list:Item[])=>list.flatMap(b=>{
          const d=detail(b,kind);
          return d&&mutable(d)?[d]:[];
        });
        const local=samples(linked),all=samples(modules);
        const repeated=local.length>=2&&local.length>=linked.length/2||
          all.length>=3&&all.length>=modules.length*.16&&
          rows.filter(r=>samples(r).length).length>=2;
        const refs=local.length>=2?local:all;
        if(!refs.length)continue;
        const lip=median(refs.map(d=>d.height));
        const depth=median(refs.map(d=>d.depth??d.projection??.07));
        for(const f of linked){
          const d=detail(f,kind);
          if(d&&(!mutable(d)||d.depthStatus!=='estimated'))continue;
          if(!d&&!repeated)continue;
          const b=revised.get(f)!;
          const casing=kind==='encadrement';
          const h=casing?b.height+.13:Math.min(.16,Math.max(.065,lip));
          const box={cx:b.cx,cy:casing?b.cy+.065:bottom(b)-h/2,
            height:h,width:b.width+(casing ? .26 : .42)};
          if(!clear(box,f)||items.some(g=>g!==d&&
            (g.kind===kind||g.kind==='balcon'||g.kind==='pilier'||g.kind==='colonne'||
             g.kind==='corniche'||g.kind==='moulure'||g.kind==='archivolte')&&overlap(g,box,0))||
            extra.some(g=>g.kind===kind&&overlap(g,box)))continue;
          if(d)revised.set(d,{...d,...box,fittedFrom:original(d),fittedTo:{cx:b.cx,cy:b.cy}});
          else extra.push({...box,kind,hostWall:f.hostWall,depth,projection:depth,
            fittedTo:{cx:b.cx,cy:b.cy},
            confidence:'review',status:'estimated',depthStatus:'estimated'});
        }
      }
      for(const f of linked){
        const b=revised.get(f)!;
        const shutter=detail(f,'volet');
        if(shutter&&mutable(shutter)){
          const h=Math.min(b.height,shutter.height);
          const box={cx:b.cx,width:b.width,height:h,cy:top(b)-h/2};
          if(clear(box,f))revised.set(shutter,{...shutter,...box,fittedFrom:original(shutter),fittedTo:{cx:b.cx,cy:b.cy}});
        }
        // Only align existing, comparable rails/slabs. Their presence, the
        // number of bars, ironwork and measured projection are never copied.
        for(const kind of ['garde-corps','balcon'] as const){
          const d=detail(f,kind);
          if(!d||!mutable(d)||d.width>f.width+.7)continue;
          const sameRow=linked.map(g=>detail(g,kind)).filter((v):v is Item=>
            !!v&&!!mutable(v)&&abs(v.width-d.width)<.16&&abs(v.cy-d.cy)<.085&&abs(v.height-d.height)<.095);
          if(sameRow.length<2)continue;
          const box={...d,cx:b.cx,cy:median(sameRow.map(g=>g.cy)),
            height:median(sameRow.map(g=>g.height))};
          if(clear(box,f))revised.set(d,{...box,fittedFrom:original(d)});
        }
      }
    }
  }
  for(const d of items){
    if((d.kind!=='moulure'&&d.kind!=='corniche')||!d.bandExtent||!mutable(d))continue;
    const extended={...d,...d.bandExtent,fittedFrom:original(d)};
    if(extended.width>d.width&&clear(extended)&&!items.some(g=>g!==d&&
      !overlap(d,g)&&overlap(extended,revised.get(g)??g)))revised.set(d,extended);
  }
  return {revised,extra};
}

export function consistentElevation(proof:Proof,ground:Ground=()=>undefined){
  if(!proof.automatic||!proof.anchored||!proof.sources.length||proof.exitEvidence||
    proof.elements.some(e=>e.confidence==='manual'||isPassage(e.kind)))return proof.elements;
  const walls:Wall[]=[];
  const revisions=new Map<Item,Item>(),extra:Item[]=[];
  for(const item of proof.elements){
    const wall=item.hostWall??proof.wall;
    if(walls.some(w=>same(w,wall)))continue;
    walls.push(wall);
    const local=proof.elements.filter(f=>same(wall,f.hostWall??proof.wall));
    const fitted=fitWall(wall,local,ground);
    for(const [k,v] of fitted.revised)revisions.set(k,v);
    extra.push(...fitted.extra);
  }
  if(!revisions.size&&!extra.length)return proof.elements;
  return [...proof.elements.map(e=>revisions.get(e)??e),...extra];
}
