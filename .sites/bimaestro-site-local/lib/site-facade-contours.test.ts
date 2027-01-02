import {it,expect} from 'vitest';
import {facadeContours,possibleEntrance} from './site-facade-contours';

const wall={width:10,height:12};
const seeds=[2,5,8].flatMap(x=>[2,5].map(y=>({cx:x-5,cy:y,width:1.2,height:2})));
function sample(){
  const width=400,height=480,pixels=new Uint8ClampedArray(width*height*4);
  for(let i=0;i<pixels.length;i+=4)pixels.set([185,182,174,255],i);
  function rect(cx:number,cy:number,alpha=255,w=1.2,h=2){
    for(let y=(12-cy-h/2)*40;y<(12-cy+h/2)*40;y++){
      for(let x=(cx-w/2)*40;x<(cx+w/2)*40;x++){
        pixels.set([65,70,80,alpha],4*(Math.round(y)*width+Math.round(x)));
      }
    }
  }
  return {rect,frame:{pixels,width,height}};
}
it('requires local jambs and two edges on every added bay',()=>{
  const {rect,frame}=sample();
  for(const x of [2,5,8])for(const y of [2,5,8])if(x!==5||y!==5)rect(x,y);
  const results=facadeContours(frame,wall,seeds);
  expect(results).toHaveLength(8);
  expect(results.some(p=>Math.abs(p.cx)<.2&&Math.abs(p.cy-5)<.2)).toBe(false);
  expect(results.filter(p=>Math.abs(p.cy-8)<.2)).toHaveLength(3);
});
it('rejects masks, wires, a blank wall, isolated dark patches and missing anchors',()=>{
  const {rect,frame}=sample();
  expect(facadeContours(frame,wall,seeds)).toEqual([]);
  for(const x of [2,5,8])rect(x,2,0);
  rect(5,5);
  rect(5,8,255,9,.1);
  expect(facadeContours(frame,wall,seeds)).toEqual([]);
  expect(facadeContours(frame,wall,[])).toEqual([]);
});

it('distinguishes a narrower entrance candidate from an absent neighbour and a blind window',()=>{
  const {rect,frame}=sample();
  const upper=[2,5,8].flatMap(x=>[5,8].map(y=>({cx:x-5,cy:y,width:1.2,height:2})));
  const windows=[...upper,...seeds.filter(b=>b.cy===2&&b.cx>-2)];
  expect(possibleEntrance(frame,wall,windows)).toBeUndefined();
  rect(1.86,2,255,.85,2);
  expect(possibleEntrance(frame,wall,windows)).toBeUndefined();
  rect(1.86,1.7,255,.85,2.6);
  const door=possibleEntrance(frame,wall,windows)!;
  expect(door.cx).toBeCloseTo(-3.14,1);
  expect(door.width).toBeCloseTo(.85,1);
  expect(door.height).toBeCloseTo(2.6,1);
  rect(1.86,1.7,0,.85,2.6);
  expect(possibleEntrance(frame,wall,windows)).toBeUndefined();
});
