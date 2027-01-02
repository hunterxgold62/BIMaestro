import {describe,expect,it} from 'vitest';
import {observedBlind} from './site-facade-blinds';

const wall={width:3,height:4};
const opening={cx:0,cy:2,width:1.6,height:2};
function detect(color:(x:number,y:number)=>number|undefined){
  const pixels=new Uint8ClampedArray(120*160*4);
  for(let y=0;y<80;y++)for(let x=0;x<64;x++){
    const v=color(x,y);
    if(v!==undefined)pixels.set([v,v,v,255],4*((40+y)*120+x+28));
  }
  return observedBlind({pixels,width:120,height:160},wall,opening);
}
const glass=(x:number)=>x%11<4?160:60;
const slats=(y:number)=>y%5===1?84:105;
describe('observedBlind',()=>{
  it('estimates the edge of a partial roller shutter relative to the opening',()=>{
    for(const n of [28,42,59]){
      const fraction=detect((x,y)=>y<n?slats(y):glass(x));
      expect(fraction).toBeDefined();
      expect(Math.abs(fraction!-n/80)).toBeLessThan(.04);
    }
  });
  it('requires repeated grooves on a completely closed shutter',()=>{
    expect(detect((_,y)=>slats(y))).toBe(1);
    expect(detect(()=>120)).toBeUndefined();
    expect(detect((_,y)=>80+y)).toBeUndefined();
  });
  it('rejects flat shadows, high reflections, masks and short transoms',()=>{
    expect(detect((_,y)=>y<44?65:140)).toBeUndefined();
    expect(detect((x,y)=>y<44?245:glass(x))).toBeUndefined();
    expect(detect((x,y)=>x<28?undefined:slats(y))).toBeUndefined();
    expect(detect((x,y)=>y<12?slats(y):glass(x))).toBeUndefined();
    expect(detect(glass)).toBeUndefined();
    expect(detect((x,y)=>y<44?115:undefined)).toBeUndefined();
  });
  it('does not extrapolate a narrow patch across the whole bay',()=>{
    expect(detect((x,y)=>x>36?glass(x):slats(y))).toBeUndefined();
  });
  it('rejects apparent terminations with horizontal slats continuing below',()=>{
    expect(detect((x,y)=>y<38?slats(y):glass(x)+slats(y)-90)).toBeUndefined();
  });
});
