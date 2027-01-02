import {it,expect} from 'vitest';
import {observedBars,corroborateBars} from './site-facade-bars';
import type {Feature} from './site-architecture';

it('retient un montant interrompu uniquement avec appui local et répétition ailleurs',()=>{
  const width=400,height=100,pixels=new Uint8ClampedArray(width*height*4).fill(255);
  const bays:Feature[]=[-3,-1,1,3].map((cx,i)=>({cx,cy:1,width:1.2,height:2,kind:'fenêtre',
    confidence:'strong',divisions:{vertical:i<2?[.5]:[],horizontal:[]}}));
  for(let y=21;y<=55;y++)for(let x=248;x<=252;x++)pixels.set([30,30,30,255],4*(y*width+x));
  const image={width,height,pixels},wall={width:8,height:2};
  corroborateBars(image,wall,bays.slice(1));
  expect(bays[2].divisions!.vertical).toEqual([]);
  corroborateBars(image,wall,bays);
  expect(bays[2].divisions!.vertical[0]).toBeCloseTo(.5,1);
  expect(bays[3].divisions!.vertical).toEqual([]);
});
function sample(pattern:(x:number,y:number)=>boolean){
  const pixels=new Uint8ClampedArray(60*100*4).fill(255);
  for(let x=0;x<60;x++)for(let y=0;y<100;y++){
    const k=4*(x+y*60);
    if(!pattern(x,y))pixels[k]=pixels[k+1]=pixels[k+2]=60;
  }
  return observedBars({width:60,height:100,pixels},{width:1.2,height:2},
    {cx:0,cy:1,width:1.2,height:2,kind:'fenêtre',confidence:'strong'});
}
it('mesure les divisions visibles dans les deux sens, référencées au bas de la baie',()=>{
  const bars=sample((x,y)=>Math.abs(x-22)<2||Math.abs(y-27)<2);
  expect(bars.vertical).toHaveLength(1);
  expect(bars.horizontal).toHaveLength(1);
  expect(bars.vertical[0]).toBeCloseTo(.37,1);
  expect(bars.horizontal[0]).toBeCloseTo(.73,1);
});
it('laisse une baie uniforme, un reflet large et un store dense sans petits bois',()=>{
  for(const bars of [sample(()=>false),sample(x=>x>20),sample((x,y)=>y%8===0)])
    expect(bars).toEqual({vertical:[],horizontal:[]});
});
