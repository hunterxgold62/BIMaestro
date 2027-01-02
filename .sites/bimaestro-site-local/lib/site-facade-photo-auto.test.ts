import { it,expect } from 'vitest';
import * as T from 'three';
import {compactObservation,corroborated,observeWall,photoSurveys} from './site-facade-photo-auto';
import type {Feature} from './site-architecture';
import {facadeLayer} from './site-facades';
import {facadeSolids} from './site-facade-solids';

const site={east:700000,north:6600000,blocks:[{id:'BATIMENT42',rings:[[[-5,0],[5,0],[5,8],[-5,8]]]}]};
it('n’accepte une baie incertaine qu’avec alignements, concordance et indice local',()=>{
  const o:Feature={kind:'fenêtre',cx:0,cy:3,width:1.2,height:2,confidence:'review',centerDiff:.07};
  const row:Feature={...o,cx:3,confidence:'strong'},col:Feature={...o,cy:6,confidence:'strong'};
  const detail:Feature={...o,kind:'appui'};
  expect(corroborated(o,[row,col],[detail])).toBe(true);
  expect(corroborated(o,[row,col],[])).toBe(false);
  expect(corroborated(o,[row],[detail])).toBe(false);
  expect(corroborated({...o,centerDiff:.3},[row,col],[detail])).toBe(false);
});
function seen(back:boolean,offset=0){
  const wall={east:site.east,north:site.north+(back?8:0),ux:back?-1:1,uy:0,width:10,height:6};
  const make=(key:string)=>({id:key+(back?'-back':'-front'),east:0,north:0,heading:0,author:'test',
    date:'2022-10-12',updated:'2023-01-02',license:'etalab-2.0',instance:'https://panoramax.ign.fr',url:'',sequence:'seq'});
  const target={buildingId:site.blocks[0].id,base:0,wall,views:[make('a'),make('b')],score:0};
  const width=400,height=240,pixels=new Uint8ClampedArray(width*height*4).fill(255);
  for(let i=0;i<width;i++){
    const u=((i+.5)/40-5-offset)/1.5;
    if(Math.abs(u)>=1)continue;
    const top=2+1.5*Math.sqrt(1-u*u);
    for(let k=0;k<height;k++)if(6-(k+.5)/40<top){
      const o=(k*width+i)*4;
      pixels[o]=pixels[o+1]=pixels[o+2]=45;
    }
  }
  return observeWall(target,{status:'review',matches:22,median:.03,p90:.05,message:'',openings:[],
    viewIds:target.views.map(v=>v.id),texture:{width,height,pixels,coverage:1,anchored:true}})!;
}
it('retains the evidence for the reverse wall without holding pixel buffers',()=>{
  const pair=[seen(false),seen(true)];
  const compact=pair.map(o=>compactObservation(o));
  for(const obs of compact){
    expect(obs.data.texture).not.toHaveProperty('pixels');
    expect(obs.data).not.toHaveProperty('preview');
    expect(JSON.stringify(obs).length).toBeLessThan(16000);
  }
  for(const multi of [true,false]){
    expect(photoSurveys(site,compact,[],multi)).toEqual(photoSurveys(site,pair,[],multi));
    const one=photoSurveys(site,compact.slice(0,1),[],multi);
    expect(one).toEqual(photoSurveys(site,pair.slice(0,1),[],multi));
    expect(one.rows[0]?.architecture?.proof.exitEvidence).toBeUndefined();
  }
});
it('reconstructs the measured surround without opening a wall on one elevation',()=>{
  const front=seen(false);
  const {pixels,width,height}=front.data.texture!;
  for(let i=0;i<width;i++){
    const u=((i+.5)/40-5)/1.7;
    if(Math.abs(u)>=1)continue;
    for(let k=0;k<height;k++)if(6-(k+.5)/40<2+1.7*Math.sqrt(1-u*u)){
      const o=(k*width+i)*4;
      if(pixels[o]===255)pixels[o]=pixels[o+1]=pixels[o+2]=185;
    }
  }
  const obs=observeWall(front.target,front.data)!;
  const row=photoSurveys(site,[obs],[]).rows[0];
  const proof=row.architecture!.proof;
  expect(row.openings).toHaveLength(0);
  expect(proof.exitEvidence).toBeUndefined();
  expect(proof.elements[0]).toMatchObject({kind:'archivolte',depthStatus:'estimated',confirmedExit:false});
  expect(facadeSolids(proof)).toHaveLength(18);
});
it('detects an aligned pair of arch contours, cuts the shell and restores the original',()=>{
  const front=seen(false),back=seen(true);
  const {rows}=photoSurveys(site,[front,back],[]);
  expect(rows).toHaveLength(1);
  expect(rows[0].architecture?.proof.sources).toHaveLength(4);
  expect(rows[0].architecture?.proof.exitEvidence).toBe('paired-images');
  const g=new T.BoxGeometry(10,8,8).toNonIndexed().translate(0,4,4);
  const stage=new T.Group();
  const apply=facadeLayer([{...site.blocks[0],base:0,height:6/.3048}], [g],
    [{positions:new Float32Array(g.attributes.position.array),props:{},transform:new T.Matrix4()}],
    site.east,site.north,1/.3048,0,.3048,stage);
  const block=apply(rows,false).blocks[0];
  expect(block.architecture?.elements[0].depth).toBeCloseTo(8);
  const restored=apply([],false);
  expect(restored.blocks[0].architecture).toBeUndefined();
  expect(restored.blocks[0].envelope).toBeUndefined();
});
it('does not cut when only one face is visible, the images are reused or the exits are offset',()=>{
  const front=seen(false),back=seen(true);
  const cut=(views:ReturnType<typeof seen>[])=>photoSurveys(site,views,[]).rows.some(s=>s.architecture?.proof.exitEvidence);
  expect(front.arches.length).toBe(1);
  expect(cut([front])).toBe(false);
  expect(cut([front,seen(true,.6)])).toBe(false);
  back.data.viewIds[0]=front.data.viewIds[0];
  expect(cut([front,back])).toBe(false);
});

it('treats a one-sided arch without an outer band as a closed estimate only in multi-wall mode',()=>{
  const front=seen(false);
  const basic=photoSurveys(site,[front],[]).rows;
  expect(basic.flatMap(r=>r.architecture!.proof.elements).some(f=>f.kind==='porte')).toBe(false);
  const enriched=photoSurveys(site,[front],[],true).rows[0];
  const door=enriched.architecture!.proof.elements.find(f=>f.kind==='porte');
  expect(door).toMatchObject({status:'estimated',depthStatus:'estimated',confirmedExit:false});
  expect(door?.rise).toBeCloseTo(1.5,1);
  expect(enriched.openings).toHaveLength(0);
  expect(enriched.architecture!.proof.exitEvidence).toBeUndefined();
  const paired=photoSurveys(site,[front,seen(true)],[],true).rows[0].architecture!.proof;
  expect(paired.sources).toHaveLength(4);
  expect(paired.exitEvidence).toBe('paired-images');
  expect(paired.elements.some(f=>f.kind==='porte')).toBe(false);
});

function bay(back:boolean,shape:'round'|'flat'|'gable'|'masked'){
  const {target,data}=seen(back);
  const {pixels,width,height}=data.texture!;
  pixels.fill(255);
  const cx=1.1;
  for(let i=0;i<width;i++){
    const u=((i+.5)/40-5-cx)/.8;
    if(Math.abs(u)>=1)continue;
    const top=5-(shape==='flat'?0:.8*(shape==='gable'?Math.abs(u):1-Math.sqrt(1-u*u)));
    for(let k=0;k<height;k++){
      const z=6-(k+.5)/40;
      const o=(k*width+i)*4;
      if(z>=2.6&&z<top)pixels[o]=pixels[o+1]=pixels[o+2]=45;
      if(shape==='masked'&&z>=4&&u<-.1)pixels[o+3]=0;
    }
  }
  data.openings=[{cx,cy:3.8,width:1.6,height:2.4,confidence:'strong',centerDiff:.04}];
  return observeWall(target,data)!;
}

it('measures a curved window crown from visible pixels and rejects gables, masks and flat lintels',()=>{
  for(const shape of ['round','flat','gable','masked'] as const){
    const obs=bay(false,shape);
    const row=photoSurveys(site,[obs],[],true).rows[0];
    const f=row.architecture!.proof.elements.find(e=>e.kind==='fenêtre')!;
    if(shape==='round'){
      expect(f.rise).toBeCloseTo(.8,1);
      expect(f.support).toBeGreaterThan(20);
    }else expect(f.rise).toBeUndefined();
    expect(obs.data.openings[0]).not.toHaveProperty('rise');
  }
});

it('can recover a curved bay from a visible sill alone when no rectangular window was matched',()=>{
  for(const shape of ['round','flat','gable','masked'] as const){
    const obs=bay(false,shape);
    obs.data.openings=[];
    const windows=(multi:boolean)=>photoSurveys(site,[obs],[],multi).rows
      .flatMap(row=>row.architecture!.proof.elements).filter(f=>f.kind==='fenêtre');
    expect(windows(false)).toHaveLength(0);
    const inferred=windows(true);
    if(shape!=='round'){expect(inferred).toHaveLength(0);continue;}
    expect(inferred).toHaveLength(1);
    const [opening]=inferred;
    expect(opening).toMatchObject({status:'estimated',depthStatus:'estimated',confidence:'review'});
    expect(opening.cx).toBeCloseTo(1.1,1);
    expect(opening.cy).toBeCloseTo(3.8,1);
    expect(opening.height).toBeCloseTo(2.4,1);
    expect(opening.rise).toBeCloseTo(.8,1);
  }
});

it('keeps observations on two walls with their sources and non-overlapping LiDAR reliefs',()=>{
  const a=bay(false,'round'), b=bay(true,'flat');
  const prior=photoSurveys(site,[a],[]).rows[0];
  const proof=prior.architecture!.proof;
  proof.elements=[{kind:'corniche',cx:0,cy:5.8,width:8,height:.1,depth:.12,
    status:'lidar',depthStatus:'estimated',hostWall:b.target.wall,confidence:'review'}];
  const {rows}=photoSurveys(site,[a,b,b],[prior],true);
  expect(rows).toHaveLength(1);
  expect(rows[0].openings).toHaveLength(1);
  const merged=rows[0].architecture!.proof;
  const windows=merged.elements.filter(f=>f.kind==='fenêtre');
  expect(windows).toHaveLength(2);
  expect(windows[0]).toBe(rows[0].openings[0]);
  expect(windows[1].hostWall).toEqual(b.target.wall);
  expect(merged.elements.filter(f=>f.status==='lidar')).toHaveLength(1);
  expect(merged.sources).toHaveLength(4);
  expect(merged.photoWalls?.map(v=>v.viewIds)).toEqual([a.data.viewIds,b.data.viewIds]);
  expect(rows[0].architecture).not.toHaveProperty('texture');
  const single=photoSurveys(site,[a,b],[]).rows[0].architecture!.proof;
  expect(single.sources).toHaveLength(2);
  expect(single.elements.filter(f=>f.kind==='fenêtre')).toHaveLength(1);
  const passage=photoSurveys(site,[a,b,seen(false),seen(true)],[],true).rows[0].architecture!.proof;
  expect(passage.exitEvidence).toBe('paired-images');
  expect(passage.elements.some(f=>f.kind==='fenêtre')).toBe(false);
});
