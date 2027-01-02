import {expect, it} from 'vitest';
import {repeatedBars} from './site-facade-repeat-bars';

// Two rows of three independent windows, 60 × 100 pixels each.
const wall={width:6,height:6};
const bays=[1.5,4.5].flatMap(cy=>[-2,0,2].map(cx=>({cx,cy,width:1.2,height:2})));
const width=300,height=300;
const rectification=(pattern:(x:number,y:number,n:number)=>number)=>{
  const pixels=new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const k=4*(y*width+x);
    const v=pattern(x%100-20,y%150-25,Math.floor(y/150)*3+Math.floor(x/100));
    if(v>=0)pixels.set([v,v,v,255],k);
  }
  return {width,height,pixels};
};

it('mesure des montants et traverses récurrents depuis la gauche et le bas malgré deux masques',()=>{
  const image=rectification((x,y,n)=>{
    if(n===0||n===4)return -1;
    const shift=n%3-1;
    return x>=0&&x<60&&y>=0&&y<100&&
      (Math.abs(x-22-shift)<2||Math.abs(y-27-shift)<2)?180:60;
  });
  const result=repeatedBars(image,wall,bays);
  expect(result?.vertical).toHaveLength(1);
  expect(result?.horizontal).toHaveLength(1);
  expect(result?.vertical[0]).toBeCloseTo(.37,1);
  expect(result?.horizontal[0]).toBeCloseTo(.73,1);
  expect(repeatedBars(image,wall,bays.slice().reverse())).toEqual(result);
});

it('exige des votes distincts dans deux étages et deux travées',()=>{
  for(const image of [
    rectification((x,y,n)=>n<3&&x>=0&&x<60&&Math.abs(y-42)<2?40:190),
    rectification((x,y,n)=>n%3===0&&y>=0&&y<100&&Math.abs(x-29)<2?40:190),
  ]){
    expect(repeatedBars(image,wall,bays.concat(bays))).toBeUndefined();
  }
});

it('écarte reflets, pas de volets, lignes extérieures et mosaïques incomplètes',()=>{
  for(const image of [
    rectification(()=>130),
    rectification(()=>-1),
    rectification(x=>x>20?40:190),
    rectification((x,y)=>Math.abs(y-40)<2||Math.abs(x-30)<2?25:160),
    rectification((x,y)=>x>=0&&x<60&&y%8===0?30:170),
  ])expect(repeatedBars(image,wall,bays)).toBeUndefined();
});

it('ne complète pas les montants si seules les traverses se répètent',()=>{
  const image=rectification((x,y)=>x>=0&&x<60&&Math.abs(y-44)<2?25:160);
  const result=repeatedBars(image,wall,bays);
  expect(result?.vertical).toEqual([]);
  expect(result?.horizontal).toHaveLength(1);
  expect(result?.horizontal[0]).toBeCloseTo(.56,1);
  expect(repeatedBars(image,wall,bays.slice(0,3))).toBeUndefined();
  expect(repeatedBars(image,wall,bays.map(b=>({...b,cy:NaN})))).toBeUndefined();
  expect(repeatedBars({...image,height:20},wall,bays)).toBeUndefined();
});

it('préfère un pas régulier corroboré ailleurs, sans inventer la traverse médiane',()=>{
  const outer=(x:number,y:number)=>x>=0&&x<60&&(Math.abs(y-25)<2||Math.abs(y-75)<2);
  const partial=rectification((x,y,n)=>outer(x,y)||
    x>=0&&x<60&&Math.abs(y-(n%2?50:42))<2?25:160);
  const result=repeatedBars(partial,wall,bays);
  expect(result?.horizontal).toHaveLength(3);
  expect(result?.horizontal[1]).toBeCloseTo(.5,1);
  const absent=rectification((x,y)=>outer(x,y)?25:160);
  expect(repeatedBars(absent,wall,bays)?.horizontal).toHaveLength(2);
});
