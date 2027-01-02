import {isOpening,isPassage,type Proof} from './site-architecture';
import {inset,type Survey} from './site-bays';

type Block={
  id:string; rings:number[][][]; base:number; height:number;
  light?:boolean; lidarKind?:unknown; envelope?:number[][];
};
export type CitySite={
  east:number; north:number; alt:number; r:number; blocks:Block[];
};
type Host={buildingId:string; wall:Proof['wall']; base:number};
type Point=[number,number,number];
type RecordValue=Record<string,unknown>;
type CityBay=Proof['elements'][number]&{
  cityObject:string; hostWall:Proof['wall']; status:'map';
};
type CitySource={file:string; crs:string; title?:string; identifier?:string;
  date?:string; producer?:string; license?:string};
export type CityDataset={
  source:CitySource; buildings:Map<string,CityBay[]>; matched:number; inspected:number;
};
export const maxCityBytes=16*1024*1024;
const foot=.3048;
const record=(o:unknown):RecordValue=>
  o&&typeof o==='object'&&!Array.isArray(o)?o as RecordValue:{};
const text=(v:unknown)=>typeof v==='string'?v.trim().slice(0,250)||undefined:undefined;
function triple(v:unknown):v is Point{
  return Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
}

// Coordinates in the site rings are local Lambert-93 metres. Vertical site
// offsets and roof envelopes use internal feet relative to the project datum.
function hosts(site:CitySite){
  const walls:Host[]=[];
  for(const block of site.blocks){
    if(block.light||block.lidarKind||!block.id.startsWith('BATIMENT'))continue;
    const key=(x:number,y:number)=>Math.round(x*1000)+'/'+Math.round(y*1000);
    const eaves=new Map<string,number>();
    for(const [x,y,z] of block.envelope??[]){
      const k=key(x,y);
      eaves.set(k,Math.max(eaves.get(k)??0,z));
    }
    for(const [index,ring] of block.rings.entries()){
      const sign=(index===0?1:-1)*Math.sign(ring.reduce((sum,[x,y],i)=>{
        const [u,v]=ring[(i+1)%ring.length];return sum+x*v-y*u;
      },0));
      if(!sign)continue;
      for(const [i,[x,y]] of ring.entries()){
        const [u,v]=ring[(i+1)%ring.length],width=Math.hypot(u-x,v-y);
        const mx=(u+x)/2,my=(v+y)/2;
        if(width<1||width>140||Math.hypot(mx,my)>site.r)continue;
        const height=foot*Math.min(eaves.get(key(x,y))||block.height,eaves.get(key(u,v))||block.height);
        if(!Number.isFinite(width+height+block.base)||height<2)continue;
        walls.push({buildingId:block.id,base:site.alt+block.base*foot,
          wall:{east:site.east+mx,north:site.north+my,width,height,
            ux:sign*(u-x)/width,uy:sign*(v-y)/width}});
      }
    }
  }
  return walls;
}

function project(host:Host,points:Point[],kind:'fenêtre'|'porte',cityObject:string):CityBay|undefined{
  const {wall:w,base}=host;
  const normal=points.map(([x,y])=>(x-w.east)*w.uy-(y-w.north)*w.ux);
  if(normal.some(v=>Math.abs(v)>.4)||Math.max(...normal)-Math.min(...normal)>.06)return;
  const xs=points.map(([x,y])=>(x-w.east)*w.ux+(y-w.north)*w.uy);
  const zs=points.map(p=>p[2]-base);
  const l=Math.min(...xs),r=Math.max(...xs),b=Math.min(...zs),t=Math.max(...zs);
  if(l< -w.width/2+.06||r>w.width/2-.06||t>w.height-.05||
     b<-.05||(kind==='fenêtre'&&b<.12)||r-l<.24||r-l>6||t-b<.25||t-b>6)return;
  // Four distinct corners in perimeter order. Never turn an arch, triangle,
  // skew panel or crossing polygon into a bounding rectangle.
  const corners=xs.map((x,i)=>(Math.abs(x-l)<.03?0:Math.abs(x-r)<.03?1:NaN)+
    (Math.abs(zs[i]-b)<.03?0:Math.abs(zs[i]-t)<.03?2:NaN));
  if(new Set(corners).size!==4||corners.some((c,i)=>!Number.isFinite(c)||(c^corners[(i+1)%4])===3))return;
  const bottom=Math.abs(b)<=.05?0:b;
  return {kind,cityObject,hostWall:w,status:'map',confidence:'review',
    depthStatus:'estimated',depth:inset,finish:kind==='porte'?'portal':'casement',
    cx:(l+r)/2,cy:(bottom+t)/2,width:r-l,height:t-bottom};
}

function overlaps(a:Proof['elements'][number],w:Proof['wall'],b:CityBay){
  const u=b.hostWall;
  return isOpening(a.kind)&&Math.hypot(w.east-u.east,w.north-u.north)<.15&&
    w.ux*u.ux+w.uy*u.uy>.999&&Math.abs(a.cx-b.cx)<(a.width+b.width)/2+.05&&
    Math.abs(a.cy-b.cy)<(a.height+b.height)/2+.05;
}

// Read semantic geometry only. Ignore textures, links, extensions and template
// instances. CityJSON surface indices and semantic values have matching nesting.
export function importCity(site:CitySite,input:unknown,file:string):CityDataset{
  const doc=record(input),meta=record(doc.metadata),crs=text(meta.referenceSystem);
  const vertices=doc.vertices,objects=record(doc.CityObjects);
  if(doc.type!=='CityJSON'||!['1.0','1.1','2.0'].includes(String(doc.version))||
    !Array.isArray(vertices)||!Object.keys(objects).length)throw Error('Fichier CityJSON incomplet ou version non prise en charge.');
  if(!crs||!/^(?:EPSG:|urn:ogc:def:crs:EPSG::|https?:\/\/www\.opengis\.net\/def\/crs\/EPSG\/0\/)2154\/?$/i.test(crs))
    throw Error('Le fichier doit déclarer le système Lambert-93 (EPSG 2154).');
  if(!Number.isFinite(site.east+site.north+site.alt+site.r)||site.r<=0)throw Error('Repère du site indisponible.');
  const transform=record(doc.transform),scale=doc.transform===undefined?[1,1,1]:transform.scale,
    translate=doc.transform===undefined?[0,0,0]:transform.translate;
  if(!triple(scale)||!triple(translate)||scale.some(v=>v<=0))throw Error('Transformation CityJSON invalide.');
  const vertex=(index:unknown):Point|undefined=>{
    if(typeof index!=='number'||!Number.isInteger(index)||index<0||index>=vertices.length)return;
    const v=vertices[index];
    if(!triple(v))return;
    const point=v.map((n,i)=>n*scale[i]+translate[i]);
    return triple(point)?point:undefined;
  };
  const source:CitySource={file:file.slice(0,250),crs,title:text(meta.title),identifier:text(meta.identifier),
    date:text(meta.referenceDate),producer:text(record(meta.pointOfContact).organisation),license:text(meta.license)};
  const result:CityDataset={source,buildings:new Map(),matched:0,inspected:0};
  const walls=hosts(site);
  let probes=0;
  for(const [id,value] of Object.entries(objects)){
    const obj=record(value);
    if((obj.type!=='Building'&&obj.type!=='BuildingPart')||!Array.isArray(obj.geometry))continue;
    for(const entry of obj.geometry){
      const g=record(entry),lod=Number(g.lod);
      if(!Number.isFinite(lod)||lod<3||lod>=5)continue;
      const depth=g.type==='MultiSurface'||g.type==='CompositeSurface'?1:
        g.type==='Solid'?2:g.type==='MultiSolid'||g.type==='CompositeSolid'?3:0;
      const semantics=record(g.semantics),defs=semantics.surfaces;
      if(!depth||!Array.isArray(defs))continue;
      const openings:{kind:'fenêtre'|'porte';points:Point[]}[]=[];
      let ground=Infinity;
      const visit=(boundaries:unknown,values:unknown,d:number):void=>{
        if(!Array.isArray(boundaries))return;
        if(d>0){
          if(!Array.isArray(values)||boundaries.length!==values.length)return;
          boundaries.forEach((face,i)=>visit(face,values[i],d-1));
          return;
        }
        if(typeof values!=='number'||!Number.isInteger(values))return;
        const type=record(defs[values]).type,ring=boundaries[0];
        if(type==='GroundSurface'&&Array.isArray(ring)){
          for(const idx of ring){const v=vertex(idx);if(v)ground=Math.min(ground,v[2])}
        }
        if(type!=='Window'&&type!=='Door')return;
        if(++result.inspected>20000)throw Error('Trop d’ouvertures. Utiliser une dalle plus petite.');
        if(boundaries.length!==1||!Array.isArray(ring))return;
        const ids=ring.length===5&&ring[0]===ring[4]?ring.slice(0,4):ring;
        if(ids.length!==4)return;
        const points=ids.map(vertex).filter((v):v is Point=>!!v);
        if(points.length===4)openings.push({kind:type==='Window'?'fenêtre':'porte',points});
      };
      visit(g.boundaries,semantics.values,depth);
      for(const {points,kind} of openings){
        const x=points.reduce((s,v)=>s+v[0]/4,0),y=points.reduce((s,v)=>s+v[1]/4,0);
        if(Math.hypot(x-site.east,y-site.north)>site.r)continue;
        let candidate:{id:string;bay:CityBay}|undefined;
        for(const host of walls){
          if(++probes>8_000_000)throw Error('Dalle trop étendue pour le quartier affiché.');
          if(Number.isFinite(ground)&&Math.abs(ground-host.base)>1)continue;
          const w=host.wall,dx=x-w.east,dy=y-w.north;
          if(Math.abs(dx*w.uy-dy*w.ux)>.4||Math.abs(dx*w.ux+dy*w.uy)>w.width/2)continue;
          const bay=project(host,points,kind,id.slice(0,180));
          if(!bay)continue;
          if(candidate){candidate=undefined;break}
          candidate={id:host.buildingId,bay};
        }
        if(!candidate)continue;
        const {id:buildingId,bay}=candidate;
        const list=result.buildings.get(buildingId)??[];
        if(list.length>=75||list.some(a=>overlaps(a,a.hostWall,bay)))continue;
        if(result.matched>=2000)throw Error('Plus de 2 000 ouvertures. Utiliser une dalle plus petite.');
        list.push(bay);
        result.buildings.set(buildingId,list);
        result.matched++;
      }
    }
  }
  return result;
}

// Manual records, passages and previously observed openings take precedence.
// The local file provenance is distinct from the Panoramax source list.
export function mergeCity(rows:Survey[],dataset?:CityDataset):Survey[]{
  if(!dataset?.matched)return rows;
  const merged=new Map(rows.map(row=>[row.buildingId,row]));
  for(const [buildingId,bays] of dataset.buildings){
    const row=merged.get(buildingId),prior=row?.architecture?.proof;
    if(row&&(!prior?.automatic||prior.estimatedAccess||prior.elements.some(f=>isPassage(f.kind))))continue;
    const wall=prior?.wall??bays[0].hostWall;
    const added=bays.filter(b=>!prior?.elements.some(a=>overlaps(a,a.hostWall??wall,b)))
      .slice(0,Math.max(0,150-(prior?.elements.length??0)));
    if(!added.length)continue;
    const proof:Proof={
      ...(prior??{wall,method:'CityJSON · ouvertures municipales',status:'map',sources:[],
        median:null,p90:null,matches:0,anchored:true,coverage:null,automatic:true}),
      citySource:dataset.source,solidView:true,reliefMode:'estimated',sectionStatus:'estimated',
      elements:[...prior?.elements??[],...added.map(f=>({...f}))],
    };
    merged.set(buildingId,{buildingId,originL93:[wall.east,wall.north],axisL93:[wall.ux,wall.uy],
      wallWidth:wall.width,openings:proof.elements.filter(f=>isOpening(f.kind)),
      architecture:{proof}});
  }
  return [...merged.values()];
}
