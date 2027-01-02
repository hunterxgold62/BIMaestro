import {it,expect,vi} from 'vitest';
import {roofIndex} from './site-cloud-index';
import {scanFacades,horizontalReliefs} from './site-facade-auto';
import {facadeSolids} from './site-facade-solids';

const wall={width:6,height:13,east:0,north:0,ux:1,uy:0};
const samples=Array.from({length:36},(_,i)=>[-2.8+5.6*i/35,6+.017*(i%3),.19+.01*(i%5)]);
it('mesure les positions des bandeaux et écarte les supports localisés ou continus',()=>{
 const found=horizontalReliefs(samples,wall);
 expect(found).toHaveLength(1);
 expect(found[0]).toMatchObject({kind:'moulure',status:'lidar',depthStatus:'estimated',support:36});
 expect(found[0].width).toBeCloseTo(5.6);
 expect(horizontalReliefs(samples.map(([,z,d])=>[.5,z,d]),wall)).toEqual([]);
 expect(horizontalReliefs(samples.map(([u,z])=>[u,z,.001]),wall)).toEqual([]);
 const sheet=Array.from({length:31},(_,i)=>samples.map(([u,z,d])=>[u,z+i*.1,d])).flat();
 expect(horizontalReliefs(sheet,wall)).toEqual([]);
});

it('sépare deux reliefs de même altitude et ne franchit pas la zone sans retours', () => {
  const runs = [-6, 5].flatMap((cx) =>
    samples.map(([u, z, d]) => [cx + u, z, d]),
  );
  const found = horizontalReliefs(runs, { ...wall, width: 24 });
  expect(found).toHaveLength(2);
  expect(found.map((f) => f.cx)).toEqual([-6, 5]);
  expect(found.every((f) => Math.abs(f.width - 5.6) < 1e-5)).toBe(true);
  expect(horizontalReliefs([...runs].reverse(), { ...wall, width: 24 })).toEqual(found);
});

it('mesure la saillie seulement sur un plan voisin observé sur plusieurs niveaux', () => {
  const masonry = samples.flatMap(([u]) =>
    [4.1, 4.7, 5.25, 7.2, 7.8].map((z) => [u, z, 0.04]),
  );
  const [ledge] = horizontalReliefs([...samples, ...masonry], wall);
  expect(ledge.depthStatus).toBe('lidar');
  expect(ledge.depth).toBeCloseTo(0.17, 3);
  expect(ledge.projection).toBe(ledge.depth);
  const leftOnly = masonry.filter(([u]) => u < 0);
  expect(horizontalReliefs([...samples, ...leftOnly], wall)[0].depthStatus).toBe('estimated');
  const coincident = masonry.map(([u, z]) => [u, z, 0.2]);
  expect(horizontalReliefs([...samples, ...coincident], wall)).toEqual([]);
});

it('écarte les débords de toit y compris sous le niveau haut du bâtiment', () => {
  for (const pitch of [0, 0.32]) {
    const roof = samples.flatMap(([u]) =>
      [-0.5, -0.15, 0.18, 0.2, 0.22].map((d) => [u, 11.6 - pitch * d, d]),
    );
    expect(horizontalReliefs(roof, wall)).toEqual([]);
  }
  const atEave = samples.map(([u, z, d]) => [u, z + 7, d]);
  expect(horizontalReliefs(atEave, wall)).toEqual([]);
  const belowEave = samples.map(([u, z, d]) => [u, z + 6, d]);
  expect(horizontalReliefs(belowEave, wall)[0].kind).toBe('corniche');
});

function scene(a:number,reverse=false){
 const point=(x:number,y:number)=>[11+x*Math.cos(a)-y*Math.sin(a),-14+y*Math.cos(a)+x*Math.sin(a)];
 const ring=[point(-3,0),point(3,0),point(3,14),point(-3,14)];
 if(reverse)ring.reverse();
 const site={east:741002,north:6698998,alt:97,r:200,blocks:[{id:'test',rings:[ring],base:3/.3048,
    envelope:ring.map(p=>[...p,13/.3048])}]};
 const points=samples.concat(Array.from({length:15},(_,i)=>
   Array.from({length:10},(_,k)=>[(i-7)*.4,13+2.7-.036*(i-7)**2+.001*k,.31])).flat());
 const xyz=points.flatMap(([u,z,d])=>[...point(u,-d),100+z]);
 return {site,cloud:roofIndex([Float32Array.from(xyz)])};
}

it('cherche sans adresse, sans sélection et sans photos, à plusieurs orientations',async()=>{
 const fetchSpy=vi.spyOn(globalThis,'fetch');
 try{
  for(const a of [0,.45,1.56,2.4,-1])for(const reverse of [true,false]){
   const {site,cloud}=scene(a,reverse);
   const report=await scanFacades(site,cloud,new AbortController().signal);
   const row=report.rows[0],proof=row.architecture!.proof;
   expect(proof.elements.map(f=>f.kind).sort()).toEqual(['fronton','moulure']);
   expect(proof.elements.every(e=>e.confidence!=='manual')).toBe(true);
   expect(row.architecture!.texture).toBeUndefined();
   expect(proof.courtCandidate).toBeUndefined();
   expect(facadeSolids(proof).length).toBe(3);
  }
  expect(fetchSpy).not.toHaveBeenCalled();
 }finally{fetchSpy.mockRestore()}
});

it('ne transforme rien sans nuage et respecte l’annulation',async()=>{
 const {site,cloud}=scene(0);
 const cancel=new AbortController();
 expect((await scanFacades(site,null,cancel.signal)).rows).toEqual([]);
 cancel.abort();
 await expect(scanFacades(site,cloud,cancel.signal)).rejects.toMatchObject({name:'AbortError'});
});
