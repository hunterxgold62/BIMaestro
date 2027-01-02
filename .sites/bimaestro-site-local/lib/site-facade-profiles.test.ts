import {it,expect} from 'vitest';
import {Vector3} from 'three';
import type {Proof} from './site-architecture';
import {archCurve} from './site-facade-passage';
import {facadeSolids,revitSolids,solidFaces,type Solid} from './site-facade-solids';

type Element=Proof['elements'][number];
const bay:Element={kind:'fenêtre',cx:.4,cy:3.1,width:1.6,height:2.2,depth:.19,
  confidence:'strong',status:'photograph',depthStatus:'estimated',finish:'casement'};
const proof=(...elements:Element[]):Proof=>({
  status:'photograph',method:'Panoramax · deux vues redressées',sources:[],solidView:true,
  automatic:true,sectionStatus:'estimated',reliefMode:'estimated',
  wall:{east:700100,north:6600200,ux:.6,uy:.8,width:11,height:8},
  anchored:true,median:.04,matches:21,p90:.09,coverage:.72,elements,
});

function closed(s:Solid){
  expect(s.loop.length).toBeLessThanOrEqual(32);
  const normal=new Vector3(...s.delta).normalize(),start=new Vector3(...s.loop[0]);
  for(let i=0;i<s.loop.length;i++){
    const vertex=new Vector3(...s.loop[i]);
    expect(Math.abs(normal.dot(vertex.clone().sub(start)))).toBeLessThan(.0004);
    for(let j=0;j<i;j++)expect(vertex.distanceTo(new Vector3(...s.loop[j]))).toBeGreaterThan(.002);
  }
  const edges=new Map<string,number>();
  const triangles=solidFaces(s);
  let volume=0;
  for(const tri of triangles){
    const [a,b,c]=tri.map(pt=>new Vector3(...pt));
    volume+=a.dot(b.cross(c))/6;
    tri.forEach((v,i)=>{
      const w=tri[(i+1)%3];
      const key=[v.join(),w.join()].sort().join('/');
      edges.set(key,(edges.get(key)??0)+(v.join()<w.join()?1:-1));
    });
  }
  expect(volume).toBeGreaterThan(1e-8);
  expect([...edges.values()].every(v=>v===0)).toBe(true);
}

it('keeps the depth, outline and material of a plain window without guessing any trim or glazing bars',()=>{
  for(const feature of [bay,{...bay,status:'map' as const,depth:.12},
    {...bay,status:'estimated' as const,imageContour:true,depth:.26}]){
    const survey=proof(feature),source=structuredClone(survey);
    const parts=facadeSolids(survey);
    expect(parts.map(s=>s.kind)).toEqual(['frame','frame','frame','frame','glass']);
    expect(parts[4].loop[0][2]).toBeCloseTo(-feature.depth!+.01,6);
    expect(survey).toEqual(source);
    parts.forEach(closed);
  }
});

it('follows all 16 cut chords, keeps bars inside the reveal and closes every Revit extrusion',()=>{
  for(const rise of [.15,.51,.8]){
    const feature={...bay,rise,divisions:{vertical:[.12,.41,.83],horizontal:[.38,.73,.86]}};
    const survey=proof(feature);
    const parts=facadeSolids(survey);
    parts.forEach(closed);
    const crown=archCurve(bay.cx,bay.width,bay.cy+bay.height/2,rise);
    const verts=parts.flatMap(s=>s.loop);
    for(const [x,y] of crown)
      expect(verts.some(([u,v])=>Math.hypot(u-x,v-y)<1e-8)).toBe(true);
    expect(verts.every(v=>v[2]<0)).toBe(true);
    const transformed=revitSolids(survey,700000,6600000,40,(x,y,z)=>[-y/.3048,x/.3048,z]);
    expect(transformed.length).toBe(parts.length);
    transformed.forEach(closed);
  }
});

it('represents a closed arched door as an opaque infill without cutting a passage or adding panels',()=>{
  const f={...bay,kind:'porte' as const,finish:'portal' as const,rise:.42};
  const solids=facadeSolids(proof(f));
  expect(solids.length).toBeGreaterThan(4);
  expect(solids.every(s=>s.kind==='door')).toBe(true);
  solids.forEach(closed);
});

it('keeps a bevelled balcony within the surveyed footprint and adds no second railing',()=>{
  const f={...bay,kind:'balcon' as const,width:4.7,height:.18,depth:.84};
  const [slab,...others]=facadeSolids(proof(f));
  expect(slab.kind).toBe('balcony');
  expect(others).toEqual([]);
  expect(slab.loop.length).toBe(8);
  expect(slab.delta[0]).toBe(f.width);
  expect(Math.max(...slab.loop.map(p=>p[2]))).toBe(f.depth);
  expect(Math.max(...slab.loop.map(p=>p[1]))).toBeCloseTo(f.cy+f.height/2);
  closed(slab);
});
