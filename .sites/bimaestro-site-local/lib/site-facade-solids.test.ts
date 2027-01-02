import { it,expect } from 'vitest';
import type { Category,Feature,Proof } from './site-architecture';
import { facadeSolids, solidFaces, revitSolids, reliefMesh } from './site-facade-solids';
import * as T from 'three';

function proof(kind:Category,other:Partial<Feature>={}): Proof {
  return { wall:{east:750002,north:6100001,ux:.6,uy:.8},
    elements:[{kind,cx:.5,cy:3,width:2,height:2,depth:.18,...other}]
  } as unknown as Proof;
}

it('conserve les intervalles inégaux de la ferronnerie mesurée',()=>{
  const x=[.1,.2,.4,.5,.65,.7,.9];
  const s=facadeSolids(proof('garde-corps',{balusters:x.length,divisions:{vertical:x,horizontal:[]}}));
  const posts=s.filter(p=>Math.abs(p.loop[1][0]-p.loop[0][0]-.016)<1e-6);
  expect(posts).toHaveLength(x.length);
  posts.forEach((post,i)=>expect(post.loop[0][0]+.008).toBeCloseTo(-.5+2*x[i],5));
});
it('sépare les deux plans de ferronnerie au croisement des bras',()=>{
  const s=facadeSolids(proof('garde-corps',{braces:[[.1,.4],[.4,.1]],depth:.1,height:.95}));
  const diagonal=s.filter(p=>Math.abs(p.loop[2][0]-p.loop[1][0])>.1);
  expect(diagonal).toHaveLength(2);
  expect(diagonal[0].loop[0][2]+diagonal[0].delta[2]).toBeCloseTo(diagonal[1].loop[0][2],6);
  expect(diagonal.every(p=>solidFaces(p).length===12)).toBe(true);
});
it('ferme chaque extrusion, y compris les profils concaves et les voussoirs',()=>{
  for(const kind of ['corniche','moulure','appui','colonne','balcon','garde-corps','encadrement','volet','soubassement','fenêtre','arche','archivolte'] as Category[]){
    const solids=facadeSolids(proof(kind,{archBand:.18,rolling:true,balusters:6,divisions:{vertical:[.5],horizontal:[.3,.7]}}));
    expect(solids.length).toBeGreaterThan(0);
    for(const s of solids){
      const edges=new Map<string,number>();
      let volume=0;
      for(const tri of solidFaces(s)){
        const [a,b,c]=tri.map(pt=>new T.Vector3(...pt));
        volume+=a.dot(b.cross(c))/6;
        tri.forEach((v,i)=>{
          const w=tri[(i+1)%3];
          const sign=v.join()<w.join()?1:-1;
          const key=[v.join(),w.join()].sort().join('/');
          edges.set(key,(edges.get(key)??0)+sign);
        });
      }
      expect(volume).toBeGreaterThan(1e-8);
      expect([...edges.values()].every(s=>s===0)).toBe(true);
    }
  }
});

it('projette le même relief sans image en pieds internes avec une rotation de projet',()=>{
  const f=proof('moulure'),foot=.3048;
  const [s]=revitSolids(f,750000,6100000,73,(x,y,z)=>[-y/foot,x/foot,z]);
  expect(s.delta[0]).toBeCloseTo(-1.6/foot,4);
  expect(s.delta[1]).toBeCloseTo(1.2/foot,4);
  expect(s.loop[0][2]).toBeCloseTo(73+2/foot);
  const layer=reliefMesh(f,750000,6100000,new T.Matrix4());
  expect(layer.material.map).toBeNull();
  expect(layer.geometry.attributes.position.count).toBe(3*solidFaces(s).length);
});

it('n’invente ni petits bois, ni archivolte sans relevé',()=>{
  expect(facadeSolids(proof('arche'))).toEqual([]);
  expect(facadeSolids(proof('fenêtre')).length).toBe(5);
  expect(facadeSolids(proof('fenêtre',{divisions:{vertical:[.5],horizontal:[.33,.67]}})).length).toBe(10);
});

it('projette chaque bandeau sur son propre mur même pour un bâtiment à plusieurs ailes',()=>{
  const f=proof('moulure');
  f.elements.push({...f.elements[0],hostWall:{east:750010,north:6100004,ux:0,uy:1,width:12,height:8}});
  const [a,b]=revitSolids(f,750000,6100000,73,(x,y,z)=>[x/.3048,y/.3048,z]);
  expect(a.loop[0][0]).not.toBeCloseTo(b.loop[0][0]);
  expect(b.loop[0][0]).toBeCloseTo(10/.3048);
  expect(b.delta[0]).toBeCloseTo(0);
  expect(b.delta[1]).toBeCloseTo(2/.3048,4);
});
