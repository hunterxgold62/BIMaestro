import {it,expect} from 'vitest';
import {localBays,supportedRow} from './site-panorama-bays';

const wall={east:0,north:0,width:16,height:10,ux:1,uy:0};
const width=640,height=400;
function neutral(xs:number[]){
  const rgb=new Uint8Array(width*height*3).fill(210);
  for(const x of xs)for(let y=80;y<152;y++)
    rgb.fill(63,(y*width+x)*3,(y*width+x+44)*3);
  return rgb;
}
function mask(stop=240){
  const pixels=new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<stop;x++)pixels[(y*width+x)*4+3]=255;
  return {pixels,width,height,coverage:stop/width,anchored:true};
}
const sample=neutral([40,160,360,480]);

it('retains the mutually visible neutral windows at metric scale on a partly masked wall',()=>{
  const boxes=localBays(wall,[sample,neutral([42,162,362,482])],mask(),[]);
  expect(boxes).toHaveLength(2);
  expect(boxes.map(b=>b.cx).sort((a,b)=>a-b)[0]).toBeCloseTo(-6.45,0);
  for(const box of boxes){
    expect(box.height).toBeCloseTo(1.8,1);
    expect(box.width).toBeCloseTo(1.1,1);
    expect(box.cy).toBeCloseTo(7.1,1);
  }
});

it('never completes a repeated row from one image, an obstruction, or a disjoint second view',()=>{
  expect(localBays(wall,[sample,neutral([])],mask(),[])).toEqual([]);
  expect(localBays(wall,[sample,neutral([70,190])],mask(),[])).toEqual([]);
  expect(localBays(wall,[sample,sample],mask(100),[])).toEqual([]);
  expect(localBays(wall,[sample,sample],{...mask(),anchored:false},[])).toEqual([]);
});

it('does not promote review-grade or isolated observations on partial imagery',()=>{
  const a={cx:-6.45,cy:7.1,width:1.1,height:1.8,centerDiff:.04,confidence:'strong' as const};
  const b={...a,cx:-3.45};
  expect(supportedRow(wall,mask(),[a,b])).toEqual([a,b]);
  expect(supportedRow(wall,mask(),[a,{...b,confidence:'review'}])).toEqual([]);
  expect(supportedRow(wall,mask(100),[a,b])).toEqual([]);
});
