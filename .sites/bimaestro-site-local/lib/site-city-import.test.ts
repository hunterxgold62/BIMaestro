import {describe,expect,it} from 'vitest';
import {importCity,mergeCity,type CitySite} from './site-city-import';
import {cutOpenings} from './site-facade-cut-openings';
import {revitSolids} from './site-facade-solids';
import type {Survey} from './site-bays';

const east=652900,north=6859500,foot=.3048;
const ring=[[-6,0],[6,0],[6,6],[-6,6]];
const block={id:'BATIMENT42',rings:[ring],base:2/foot,height:9/foot};
const site:CitySite={east,north,alt:40,r:100,blocks:[block]};

function city(lod='3'){
  const surfaces=[{type:'Window'},{type:'Door'},{type:'GroundSurface'}];
  const boundaries=[[[0,1,2,3]],[[4,5,6,7,4]],[[8,9,10,11]]];
  return {
    type:'CityJSON',version:'2.0',
    metadata:{referenceSystem:'https://www.opengis.net/def/crs/EPSG/0/2154',
      title:'Quartier de test',pointOfContact:{organisation:'Commune de test'}},
    transform:{scale:[.01,.01,.01],translate:[east,north,42]},
    vertices:[[-280,0,350],[-120,0,350],[-120,0,540],[-280,0,540],
      [150,0,0],[290,0,0],[290,0,220],[150,0,220],...ring.map(([x,y])=>[x*100,y*100,0])],
    CityObjects:{mairie:{type:'Building',geometry:[{type:'MultiSurface',lod,boundaries,
      semantics:{surfaces,values:[0,1,2]}}]}},
  };
}
const parse=(input:unknown=city(),district=site)=>importCity(district,input,'dalle.city.json');

describe('CityJSON municipal',()=>{
  it('maps explicit four-corner openings to the unique host and preserves local provenance',()=>{
    const data=parse();
    expect(data.matched).toBe(2);
    const [row]=mergeCity([],data);
    const proof=row.architecture!.proof;
    expect(row.buildingId).toBe(block.id);
    expect(proof.citySource).toMatchObject({file:'dalle.city.json',producer:'Commune de test'});
    expect(proof.sources).toEqual([]);
    expect(proof.elements[0]).toMatchObject({kind:'fenêtre',status:'map',cityObject:'mairie',depthStatus:'estimated'});
    expect(proof.elements[0].cx).toBeCloseTo(-2);
    expect(proof.elements[0].cy).toBeCloseTo(4.45);
    expect(proof.elements[1].kind).toBe('porte');
    expect(proof.elements[1].cy).toBeCloseTo(1.1);
    expect(revitSolids(proof,east,north,block.base,(x,y,z)=>[x/foot,y/foot,z]).length).toBeGreaterThan(1);
    const points=[0,9].flatMap(h=>ring.map(([x,y])=>[x/foot,y/foot,h/foot]));
    const indices=[0,1,5,0,5,4,0,3,2,0,2,1,1,2,6,1,6,5,2,3,7,2,7,6,3,0,4,3,4,7,4,5,6,4,6,7];
    const cut=cutOpenings({loops:[points.slice(0,4)],envelope:indices.map(i=>points[i])},
      {origin:[east/foot,north/foot,0],xAxis:[1,0,0]},
      proof.elements.map(f=>({...f,wall:f.hostWall!,depth:f.depth!})));
    expect(cut.rejected).toEqual([]);
    expect(cut.accepted).toHaveLength(2);
  });

  it('reads nested solid semantics and ignores missing or non-LoD3 labels',()=>{
    const doc=city(), g=doc.CityObjects.mairie.geometry[0];
    const nested={...g,type:'Solid',boundaries:[g.boundaries],
      semantics:{...g.semantics,values:[[0,null,2]]}};
    expect(parse({...doc,CityObjects:{part:{type:'BuildingPart',geometry:[nested]}}}).matched).toBe(1);
    expect(parse(city('2.2')).matched).toBe(0);
    expect(parse(city('2.2')).inspected).toBe(0);
    g.semantics.surfaces[0].type='WallSurface';
    g.semantics.surfaces[1].type='WallSurface';
    expect(parse(doc).matched).toBe(0);
  });

  it('refuses ambiguous, distant, off-plane, misaligned and unsupported geometry',()=>{
    expect(parse(city(),{...site,blocks:[block,{...block,id:'BATIMENT43'}]}).matched).toBe(0);
    expect(parse(city(),{...site,r:1}).matched).toBe(0);
    expect(parse(city(),{...site,alt:37}).matched).toBe(0);
    const off=city();
    off.vertices[3][1]=27;
    off.vertices[5][0]=200;
    expect(parse(off).matched).toBe(0);
    const invalid=city();
    invalid.metadata.referenceSystem='EPSG:4326';
    expect(()=>parse(invalid)).toThrow('Lambert-93');
    expect(()=>parse({...city(),transform:{scale:[0,0,0]}})).toThrow('Transformation');
    const wrong=city();
    wrong.CityObjects.mairie.geometry[0].boundaries[0][0][2]=999;
    expect(parse(wrong).matched).toBe(1);
  });

  it('preserves existing manual records and never duplicates an opening on replay',()=>{
    const data=parse();
    const [row]=mergeCity([],data);
    const manual:Survey={...row,architecture:undefined};
    expect(mergeCity([manual],data)[0]).toBe(manual);
    expect(mergeCity([row],data)[0].architecture!.proof.elements).toHaveLength(2);
    expect(mergeCity([row],undefined)[0]).toBe(row);
  });
});
