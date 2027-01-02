import {describe,expect,it} from 'vitest';
import * as T from 'three';
import {estimatedFacades} from './site-facade-estimate';
import {facadeLayer,contextWindows} from './site-facades';
import {paintBuilding} from './site-detail';
import {facadeSolids,revitSolids} from './site-facade-solids';
import {masonryFinishes} from './site-exchange';
import type {Survey} from './site-bays';
import type {Proof} from './site-architecture';

const ft=.3048;
const east=121234,north=6732100;
const ring=[[-4,-3],[4,-3],[4,3],[-4,3]];
const b={id:'BATIMENT-XYZ',height:12/ft,levels:4,usage:'Habitation',base:0,rings:[ring]};
const site={east,north,r:180,blocks:[b]};
const wall={east,north:north-3,ux:1,uy:0,width:8,height:12};
const observed={confidence:'review',status:'lidar',depthStatus:'estimated'} as const;
describe('light windows alongside detailed façades',()=>{
  const [record]=scan([{...observed,kind:'fenêtre',cx:0,cy:3,width:1,height:1.6}]);
  const proof:Proof={...record.architecture!.proof,reliefMode:'estimated'};
  const build=(architecture:Proof,limit=30000)=>contextWindows([b],[{...b,architecture}],east,north,1/ft,0,limit);
  it('fills only the three untouched walls even with a reversed footprint',()=>{
    for (const shape of [b,{...b,rings:[[...ring].reverse()]}]){
      const layer=contextWindows([shape],[{...shape,architecture:proof}],east,north,1/ft,0,30000)!;
      expect(layer.ranges).toEqual([[0,24]]);
      const m=new T.Matrix4();
      for(let i=0;i<layer.mesh.count;i++){
        layer.mesh.getMatrixAt(i,m);
        expect(m.elements[14]*ft).toBeLessThan(3);
      }
      expect(shape).not.toHaveProperty('windowRange');
    }
    expect(build(proof,7)?.mesh.count).toBe(7);
    expect(build(proof,0)).toBeNull();
  });
  it('protects recorded façades, manual work and passages',()=>{
    expect(build({...proof,automatic:false})).toBeNull();
    expect(build({...proof,reliefMode:undefined})).toBeNull();
    expect(build({...proof,elements:[{...proof.elements[0],kind:'passage'}]})).toBeNull();
    expect(build({...proof,sources:[{} as Proof['sources'][number]]})).toBeNull();
  });
  it('lets a horizontal relief interrupt only the conflicting rows',()=>{
    const band:Proof={...proof,elements:[{...proof.elements[0],kind:'moulure',cy:4.5,height:.4,width:7}]};
    const layer=build(band)!;
    const m=new T.Matrix4();
    let front=0;
    for(let i=0;i<layer.mesh.count;i++){
      layer.mesh.getMatrixAt(i,m);
      if(m.elements[14]*ft<3)continue;
      const z=m.elements[13]*ft, half=m.elements[5]*ft/2;
      expect(z+half<=4.3||z-half>=4.7).toBe(true);
      front++;
    }
    expect(front).toBe(6);
  });
  it('keeps projected sills above the pavement',()=>{
    const layer=contextWindows([b],[b],east,north,1/ft,0,30000,()=>2.8/ft)!;
    const m=new T.Matrix4();
    for(let i=0;i<layer.mesh.count;i++){
      layer.mesh.getMatrixAt(i,m);
      expect((m.elements[13]-m.elements[5]/2)*ft).toBeGreaterThan(2.8);
    }
  });
  it('faces an inner courtyard and keeps blind party walls blank',()=>{
    const house={...b,rings:[ring.map(([x,y])=>[x*3,y*3]),ring]};
    const neighbour={...b,id:'neighbour',rings:[[[12,-9],[16,-9],[16,9],[12,9]]],usage:'Annexe'};
    const layer=contextWindows([house,neighbour],[house,neighbour],east,north,1/ft,0,30000)!;
    const m=new T.Matrix4();
    let courtyard=0;
    for(let i=0;i<layer.mesh.count;i++){
      layer.mesh.getMatrixAt(i,m);
      const [x,z]=[m.elements[12]*ft,m.elements[14]*ft];
      expect(x).toBeLessThan(12);
      if(Math.abs(x)<4 && Math.abs(z)<3)courtyard++;
    }
    expect(courtyard).toBe(32);
    expect(layer.ranges[1]).toBeUndefined();
  });
});
function scan(elements:Proof['elements'],court=false):Survey[]{
  return [{buildingId:b.id,wallWidth:8,originL93:[wall.east,wall.north],axisL93:[1,0],openings:[],
    architecture:{proof:{automatic:true,wall,method:'IGN LiDAR HD · automatique',solidView:true,
      courtCandidate:court?{distance:6,court:1,offset:.12}:undefined,
      status:'lidar',sources:[],median:null,p90:null,matches:0,anchored:true,coverage:null,elements}}}];
}
function layer(){
  const shape=new T.Shape(ring.map(([x,y])=>new T.Vector2(x,y)));
  const geometry=new T.ExtrudeGeometry(shape,{depth:14,bevelEnabled:false});
  const positions=new Float32Array(geometry.attributes.position.array);
  return facadeLayer([b],[geometry],[{positions,props:{},transform:new T.Matrix4()}],east,north,1/ft,0,ft,new T.Group());
}
const crown:Proof['elements'][number]={...observed,kind:'fronton',crest:[.52,.8,1,.8,.52],cx:0,cy:13,width:6,height:2,depth:.19};
describe('Reliefs estimés à partir du contexte Site',()=>{
  it('keeps the entire neighbourhood visible when only some buildings have recessed windows',()=>{
    const shape=new T.Shape(ring.map(([x,y])=>new T.Vector2(x,y)));
    const parts=[0,25].map(x=>{
      const g=new T.ExtrudeGeometry(shape,{depth:14,bevelEnabled:false}).translate(x,0,0);
      paintBuilding(g,{});
      return g;
    });
    const group=new T.Group();
    const originals=parts.map(g=>({positions:new Float32Array(g.attributes.position.array),props:{},transform:new T.Matrix4()}));
    const apply=facadeLayer([b,{...b,id:'BATIMENT-OTHER'}],parts,originals,east,north,1/ft,0,ft,group);
    for(const rows of [estimatedFacades(site,[]),[],estimatedFacades(site,[])]){
      const r=apply(rows);
      if(rows.length)expect(r.surveyed).toBeGreaterThan(0);
      expect(r.neighbors?.parent).toBe(group);
      const geo=r.neighbors!.geometry;
      geo.computeBoundingBox();
      expect(geo.boundingBox!.max.x).toBeGreaterThan(20);
      expect(geo.attributes.color.count).toBe(geo.attributes.position.count);
      expect(group.children).toHaveLength(1);
    }
  });
  it('does not depend on the address, building identifier, street orientation or winding',()=>{
    const former=estimatedFacades(site,[])[0].architecture!.proof;
    const angle=.68,c=Math.cos(angle),s=Math.sin(angle);
    const moved={...b,id:'BATIMENT-OTHER',rings:[ring.map(([x,y])=>[c*x-s*y,s*x+c*y]).reverse()]};
    const after=estimatedFacades({...site,blocks:[moved],east:east+31000,north:north-97300},[])[0];
    expect(after.buildingId).toBe(moved.id);
    const signature=(proof:Proof)=>proof.elements.map(f=>[f.kind,f.width.toFixed(3),f.height.toFixed(3),f.cx.toFixed(3),f.cy.toFixed(3)].join('/')).sort();
    expect(signature(after.architecture!.proof)).toEqual(signature(former));
  });
  it('distinguishes vertical faces, roof slopes, sills and grade',()=>{
    const finishes=masonryFinishes([
      [0,0,0],[2,0,0],[0,0,10/ft],
      [0,0,10/ft],[2,0,10/ft],[0,1,11/ft],
      [0,0,1/ft],[2,0,1/ft],[0,1,1.1/ft],
      [0,0,0],[0,1,0],[2,0,0],
    ],10);
    expect(finishes).toBe('1200');
  });
  it('adds ironwork only when the court axis has a wide projected ledge and a balcony opening',()=>{
    const band:Proof['elements'][number]={...observed,kind:'moulure',cx:0,cy:5.2,width:6,height:.17,depth:.61};
    const rows=estimatedFacades(site,scan([crown,band],true));
    const proof=layer()(rows).blocks[0].architecture!;
    expect(proof.appearance?.status).toBe('estimated');
    expect(proof.elements.find(f=>f.finish==='ironwork')).toMatchObject({status:'estimated',kind:'balcon'});
    expect(facadeSolids(proof).filter(s=>s.kind==='rail').length).toBeGreaterThan(30);
    const shallow=estimatedFacades(site,scan([crown,{...band,depth:.2}],true));
    expect(shallow[0].architecture!.proof.elements.some(f=>f.kind==='balcon')).toBe(false);
  });
  it('cuts several elevations once and restores the original when disabled',()=>{
    const apply=layer(),rows=estimatedFacades(site,[]),proof=rows[0].architecture!.proof;
    expect(proof.status).toBe('estimated');
    expect(proof.elements.every(f=>f.status==='estimated'&&f.depthStatus==='estimated')).toBe(true);
    const a=apply(rows);
    expect(a.surveyed).toBeGreaterThan(0);
    const result=a.blocks[0].architecture!;
    expect(new Set(result.elements.filter(f=>f.kind==='fenêtre').map(f=>f.hostWall?.ux)).size).toBeGreaterThan(1);
    const solids=facadeSolids(result);
    expect(solids.some(s=>s.kind==='glass'&&s.loop.every(p=>p[2]<0))).toBe(true);
    expect(solids.some(s=>s.kind==='stone'&&s.delta[2]>0)).toBe(true);
    expect(revitSolids(result,east,north,0,(x,y,z)=>[x/ft,y/ft,z])).toHaveLength(solids.length);
    expect(apply(rows).blocks[0].envelope).toEqual(a.blocks[0].envelope);
    expect(apply([]).blocks[0].envelope).toBeUndefined();
  });
  it('skips party walls, industrial premises, small sheds and unknown usage without evidence',()=>{
    const other={...b,id:'BATIMENT-H',usage:'Hangar',rings:[ring.map(([x,y])=>[x,y-6])]};
    const rows=estimatedFacades({...site,blocks:[b,other]},[]);
    expect(rows).toHaveLength(1);
    expect(rows[0].architecture!.proof.elements.some(f=>f.hostWall?.north===wall.north&&f.hostWall.ux===1)).toBe(false);
    for(const obj of [{...b,light:true},{...b,levels:undefined,usage:''},{...b,usage:'Entrepôt'}])
      expect(estimatedFacades({...site,blocks:[obj]},[])).toHaveLength(0);
  });
  it('uses the courtyard and curved crown together, keeps a closed entrance and respects ground elevation',()=>{
    const raw=scan([crown],true),copy=JSON.stringify(raw);
    const rows=estimatedFacades({...site,groundAt:()=>1.5/ft},raw);
    const p=layer()(rows).blocks[0].architecture!;
    const door=p.elements.find(e=>e.kind==='porte')!;
    expect(door).toMatchObject({status:'estimated',confirmedExit:false});
    expect(door.cy-door.height/2).toBeCloseTo(1.5);
    expect(door.rise).toBeGreaterThan(0);
    expect(p.elements.some(e=>e.kind==='passage'||e.kind==='arche')).toBe(false);
    expect(JSON.stringify(raw)).toEqual(copy);
    expect(estimatedFacades(site,scan([crown]))[0].architecture!.proof.elements.some(f=>f.kind==='porte')).toBe(false);
  });
  it('retains the observed bay and its depth but adds no layout on untouched walls',()=>{
    const home={...b,usage:'Résidentiel',levels:2,homes:1,height:6.5/ft};
    const s={...site,blocks:[home]};
    expect(estimatedFacades(s,[],false)).toEqual([]);
    expect(estimatedFacades(s,[],true)).toEqual([]);
    expect(estimatedFacades(site,[],false)).toEqual([]);
    const sill={...observed,kind:'moulure' as const,cx:0,cy:3.1,width:3,height:.2,depth:.15};
    const measured={...observed,status:'photograph' as const,kind:'fenêtre' as const,cx:.45,cy:1.55,width:.85,height:1.18,depth:.12};
    const rows=estimatedFacades(s,scan([sill,measured]),false);
    const openings=rows[0].architecture!.proof.elements.filter(f=>f.kind==='fenêtre');
    expect(openings).toHaveLength(1);
    expect(openings[0]).toMatchObject(measured);
  });
  it('uses a deep LiDAR ledge with photo evidence, never a cornice alone',()=>{
    const ledge:Proof['elements'][number]={...observed,kind:'moulure',cx:0,cy:3.1,width:3,height:.2,depth:.65};
    const a=estimatedFacades(site,scan([ledge]))[0].architecture!.proof;
    expect(a.elements.some(f=>f.kind==='balcon')).toBe(false);
    const rows=scan([ledge,{...observed,status:'photograph',kind:'fenêtre',cx:0,cy:4.4,width:1.55,height:2.4,depth:.16}]);
    const p=estimatedFacades(site,rows)[0].architecture!.proof;
    expect(p.elements.find(f=>f.kind==='balcon')?.status).toBe('estimated');
    expect(facadeSolids(p).filter(s=>s.kind==='rail').length).toBeGreaterThan(4);
    expect(p.elements.filter(f=>f.kind==='fenêtre'&&f.hostWall?.ux===1)).toHaveLength(0);
  });
  it('stays inside the Revit feature and solid budgets on repeated blocks',()=>{
    const blocks=Array.from({length:100},(_,i)=>({...b,id:'BATIMENT-'+i,
      rings:[ring.map(([x,y])=>[x+12*(i%10),y+11*Math.floor(i/10)])]}));
    const rows=estimatedFacades({...site,blocks},[]);
    expect(rows.length).toBeGreaterThan(10);
    const counts=rows.map(r=>facadeSolids(r.architecture!.proof).length);
    expect(Math.max(...counts)).toBeLessThanOrEqual(4000);
    expect(counts.reduce((a,b)=>a+b,0)).toBeLessThanOrEqual(12000);
  });
});
