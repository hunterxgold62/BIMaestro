import {describe,expect,it} from 'vitest';
import type {Proof} from './site-architecture';
import {consistentElevation} from './site-facade-consistency';
import {facadeSolids} from './site-facade-solids';
import {estimatedFacades} from './site-facade-estimate';

type Item=Proof['elements'][number];
const wall={east:210000,north:6000000,ux:1,uy:0,width:16,height:15};
const bars={vertical:[.49],horizontal:[.25,.5,.75]};
function windowAt(cx:number,cy:number,patch:Partial<Item>={}):Item{
  return {cx,cy,width:1.26,height:2,kind:'fenêtre',confidence:'strong',status:'photograph',
    depth:.14,depthStatus:'estimated',...patch};
}
const row=(cy:number)=>[
  windowAt(-3,cy+.04,{width:1.14}),windowAt(0,cy-.05),windowAt(3,cy,{width:1.38}),
];
function survey(elements:Item[]):Proof{
  return {wall,automatic:true,status:'photograph',anchored:true,solidView:true,
    method:'Panoramax · deux vues redressées',coverage:.7,median:.04,p90:.07,matches:71,
    sources:['a','b'].map(id=>({id,license:'etalab-2.0',author:'Test',date:'',updated:'',url:''})),elements};
}
describe('regularisation by elevation and storey',()=>{
  it('aligns existing bays only and preserves the input, depth, courtyards and taller floors',()=>{
    const first=row(5),second=row(9).map(f=>({...f,cx:f.cx+.06,height:2.6}));
    first[0].depthStatus='photogrammetry';first[0].depth=.23;
    const proof=survey([...first,...second,windowAt(6,5,{width:2.5}),windowAt(6,9,{rise:.55})]);
    proof.elements[2].status='estimated';proof.elements[2].imageContour=true;
    const copy=structuredClone(proof);
    const output=consistentElevation(proof);
    expect(proof).toEqual(copy);
    expect(output).toHaveLength(8);
    expect(output.slice(0,3).map(f=>[f.width,f.height,f.cy])).toEqual(Array(3).fill([1.26,2,5]));
    expect(output.slice(3,6).every(f=>f.cy===9&&f.height===2.6)).toBe(true);
    expect(output[0].cx).toBeCloseTo(-2.97);
    expect(output[0]).toMatchObject({depth:.23,depthStatus:'photogrammetry',fittedFrom:{width:1.14}});
    expect(output[2]).toMatchObject({status:'estimated',imageContour:true});
    expect(output.slice(6)).toEqual(copy.elements.slice(6));
    expect(consistentElevation(proof)).toEqual(output);
  });
  it('respects manual evidence, ground floors on slopes, arches and partitions by wall',()=>{
    const proof=survey(row(6));
    expect(consistentElevation(proof,()=>4.4)).toEqual(proof.elements);
    proof.elements[1].hostWall={...wall,east:wall.east+3};
    expect(consistentElevation(proof)).toEqual(proof.elements);
    delete proof.elements[1].hostWall;
    proof.elements[0].confidence='manual';
    expect(consistentElevation(proof)).toEqual(proof.elements);
    const passage=survey([...row(6),windowAt(0,2,{kind:'arche',height:4,rise:.5})]);
    expect(consistentElevation(passage)).toEqual(passage.elements);
    const shop=survey([...row(6),windowAt(6,6,{kind:'vitrine'})]);
    expect(consistentElevation(shop)).toEqual(shop.elements);
    expect(consistentElevation({...proof,anchored:false})).toBe(proof.elements);
  });
  it('leaves unsafe groups as measured when widening would clip the wall or a neighbour',()=>{
    const trio=row(7);
    trio[0].cx=-7.385;
    expect(consistentElevation(survey(trio))).toEqual(trio);
    // The existing gap to the arched neighbour is 70 mm. Widening
    // the jamb here would leave only 10 mm, below the 15 mm minimum.
    const near=[...row(7),windowAt(-4.14,7,{width:1,rise:.28})];
    expect(consistentElevation(survey(near))).toEqual(near);
  });
  it('adds only supported profiles and never duplicates a guard, balcony or shutter',()=>{
    const proof=survey([...row(6).map(f=>({...f,repeatedBars:bars})),
      ...[-3,0].map(x=>windowAt(x,5,{kind:'appui',width:1.7,height:.12,depth:.11})),
      windowAt(3,6.6,{kind:'volet',height:.7}),
      windowAt(-3,5.4,{kind:'garde-corps',height:.54})]);
    const fit=consistentElevation(proof);
    expect(fit.slice(0,3).every(f=>f.divisions?.vertical[0]===.5)).toBe(true);
    expect(fit.filter(f=>f.kind==='appui')).toHaveLength(3);
    expect(fit.at(-1)).toMatchObject({kind:'appui',cx:3,status:'estimated',fittedTo:{cx:3,cy:6}});
    expect(fit.filter(f=>f.kind==='volet'||f.kind==='garde-corps')).toHaveLength(2);
    expect(fit.filter(f=>f.kind==='encadrement'||f.kind==='balcon')).toHaveLength(0);
    const plain=windowAt(3,6,{imageContour:true,status:'estimated',divisions:{vertical:[],horizontal:[]}});
    const parts=facadeSolids({...survey([plain]),reliefMode:'estimated'});
    expect(parts.map(p=>p.kind)).toEqual(['frame','frame','frame','frame','glass']);
  });
  it('aligns two observed slabs and their rails without propagating them to a third opening',()=>{
    const proof=survey([...row(6),...[-3,0].flatMap((x,i)=>[
      windowAt(x+.04,4.90+i*.04,{kind:'balcon',height:.16,width:1.55,depth:.9}),
      windowAt(x+.04,5.47+i*.04,{kind:'garde-corps',height:.98,width:1.55,depth:.83,balusters:9}),
    ])]);
    const fit=consistentElevation(proof);
    for(const kind of ['balcon','garde-corps']){
      const observed=fit.filter(d=>d.kind===kind);
      expect(observed.map(f=>f.cx)).toEqual([-3,0]);
      expect(observed[0].cy).toEqual(observed[1].cy);
      expect(observed[0].depth).toEqual(kind==='balcon' ? .9 : .83);
    }
  });
  it('preserves differing storeys when applied through the Site geometry pass',()=>{
    const b={id:'a',height:15/.3048,base:0,rings:[[[-8,0],[8,0],[8,5],[-8,5]]]};
    const proof=survey([...row(6),...row(9),...row(2)]);
    const site={east:wall.east,north:wall.north,r:80,blocks:[b]};
    const [result]=estimatedFacades(site,[{buildingId:'a',wallWidth:16,axisL93:[1,0],
      originL93:[site.east,site.north],openings:[],architecture:{proof}}],false);
    expect(result.architecture?.proof.elements.filter(f=>f.fittedFrom)).toHaveLength(6);
    expect(result.architecture?.proof.elements.filter(f=>f.kind==='fenêtre')).toHaveLength(9);
    expect(proof.elements.some(f=>f.fittedFrom)).toBe(false);
  });
  it('does not extrapolate mouldings without evidence or onto an opening',()=>{
    const band=windowAt(-1.5,12,{kind:'corniche',height:.5,width:9});
    expect(consistentElevation(survey([band]))).toEqual([band]);
    band.bandExtent={cx:-.5,width:11};
    expect(consistentElevation(survey([band]))[0]).toMatchObject({
      width:11,fittedFrom:{width:9,cx:-1.5}});
    const blocked=survey([band,windowAt(4.5,12)]);
    expect(consistentElevation(blocked)).toEqual(blocked.elements);
  });
  it('keeps the ground-floor entrance closed and fits its lower edge to reliable terrain',()=>{
    const door=windowAt(0,5.25,{kind:'porte',height:2.5,confidence:'review',status:'estimated',
      imageContour:true,confirmedExit:false});
    const proof=survey([door,...row(10)]);
    const fit=consistentElevation(proof,()=>4.32);
    expect(fit[0].cy-fit[0].height/2).toBeCloseTo(4.32);
    expect(fit[0].cy+fit[0].height/2).toBeCloseTo(6.5);
    expect(fit[0].confirmedExit).toBe(false);
    expect(consistentElevation(proof)[0]).toEqual(door);
  });
});
