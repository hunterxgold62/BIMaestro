import { it,expect } from 'vitest';
import * as T from 'three';
import { cutArcade } from './site-facade-passage';
import { observedCrown } from './site-facade-crown';

const wall={east:0,north:0,width:16,height:10,ux:1,uy:0};
const gates=[{cx:0,width:3,height:5,rise:1.2,arch:true,confirmedExit:true}];
function wing(){
  const outer=new T.Shape([[-8,0],[8,0],[8,18],[-8,18]].map(([x,y])=>new T.Vector2(x,y)));
  outer.holes=[new T.Path([[-5,6],[-5,12],[5,12],[5,6]].map(([x,y])=>new T.Vector2(x,y)))];
  return new T.ExtrudeGeometry(outer,{depth:12,bevelEnabled:false});
}
it('s’arrête à la première cour, préserve l’autre aile et refuse une sortie incohérente',()=>{
  const g=wing(),original=g.attributes.position;
  for(const distance of [undefined,18,6.8,NaN]){
    expect(cutArcade(g,wall,0,0,gates,distance)).toBeUndefined();
    expect(g.attributes.position).toBe(original);
  }
  expect(cutArcade(g,wall,0,0,gates,6)?.length).toBeCloseTo(6);
  const mesh=new T.Mesh(g,new T.MeshBasicMaterial({side:T.DoubleSide}));
  function first(x:number,z:number){
    return new T.Raycaster(new T.Vector3(x,-1,z),new T.Vector3(0,1,0)).intersectObject(mesh)[0].point.y;
  }
  expect(first(0,5)).toBeCloseTo(12);
  expect(first(0,7.1)).toBeCloseTo(0);
  expect(first(2,5)).toBeCloseTo(0);
});

it('exige des observations réparties des deux côtés pour un couronnement cintré',()=>{
  const rows=Array.from({length:15},(_,i)=>Array.from({length:8},(_,j)=>
    [(i-7)*.4,16+2.7-.036*(i-7)**2+.001*j,.31]));
  const crest=observedCrown(rows.flat(),6,16);
  expect(crest?.feature.height).toBeCloseTo(2.706);
  expect(crest?.feature.projection).toBeCloseTo(.31);
  expect(crest?.support).toBe(120);
  expect(observedCrown(rows.slice(1).flat(),6,16)).toBeUndefined();
  expect(observedCrown(rows.flat().map(([x,,d])=>[x,19,d]),6,16)).toBeUndefined();
});
