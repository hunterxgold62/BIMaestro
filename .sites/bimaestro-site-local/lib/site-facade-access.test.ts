import {describe,expect,it} from 'vitest';
import {detectAccess} from './site-facade-access';

function scan(options:{
  reverse?:boolean; rotate?:number; oneSide?:boolean; noHead?:boolean; obstacle?:boolean;
  floorOffset?:number; doubled?:boolean; flatWall?:boolean; noFlank?:boolean;
  shift?:number; duplicate?:boolean; lowBand?:boolean;
}={}){
  const angle=options.rotate??.71,c=Math.cos(angle),s=Math.sin(angle);
  const local=(u:number,v:number)=>[11+c*u-s*v,-9+s*u+c*v];
  const ring=[local(-9,0),local(9,0),local(9,6.03),local(-9,5.97)];
  if(options.reverse)ring.reverse();
  ring.push(ring[0]);
  const block={id:'independent',base:14,height:7/.3048,rings:[ring]};
  const soil:number[]=[],walls:number[]=[];
  for(const back of [false,true]){
    const face=back?6:0,depth=back?-1:1;
    const floor=42+(back?(options.floorOffset??.12):0);
    for(let i=-16;i<=16;i++){
      const u=i*.5;
      const inSpan=Math.abs(u-3-(back?(options.shift??0):0))<=2||options.doubled&&Math.abs(u+3)<=2;
      soil.push(...local(u,face-depth),floor);
      if(inSpan||options.flatWall){
        if(!back||!options.oneSide)
          soil.push(...local(options.duplicate?3:u,face+.78*depth),floor);
        if(!back||!options.noHead)
          walls.push(...local(u,face),options.lowBand?43.9:46);
      }else if(!options.noFlank)walls.push(...local(u,face),43.25);
    }
    if(options.obstacle&&back)walls.push(...local(3,face),43.8);
  }
  const access=detectAccess([block],650000,6700000,new Float32Array(soil),new Float32Array(walls)).get(block.id);
  return {access,local};
}

describe('automatic access from paired ground and façade returns',()=>{
  it('projects paired entries in metres despite winding, rotation, slight taper and a biased block base',()=>{
    for(const reverse of [false,true])for(const rotate of [.53,-1.7,0]){
      const {access:a,local}=scan({reverse,rotate});
      expect(a).toBeDefined();
      const {wall,cx,distance}=a!;
      const mid=[wall.east-650000+wall.ux*cx-wall.uy*distance/2,
        wall.north-6700000+wall.uy*cx+wall.ux*distance/2];
      expect(Math.hypot(mid[0]-local(3,3)[0],mid[1]-local(3,3)[1])).toBeLessThan(.05);
      expect(a!.front).toBeGreaterThanOrEqual(4);
      expect(a!.back).toBeGreaterThanOrEqual(4);
      expect(a!.low).toBe(0);
      expect(a!.ground).toBeCloseTo(42.12);
      expect(a!.height).toBeCloseTo(3.73);
      expect(a!.width).toBeCloseTo(4.4);
      expect(distance).toBeCloseTo(6);
    }
  });
  it('requires independent ground penetrations, a raised band on each end and visible wall on the flanks',()=>{
    for(const missing of [{oneSide:true},{noHead:true},{noFlank:true},{lowBand:true},{duplicate:true}])
      expect(scan(missing).access).toBeUndefined();
  });
  it('rejects a low blocking echo, misaligned openings, a step, a continuous overhang or two ambiguous exits',()=>{
    for(const conflict of [{obstacle:true},{shift:-6},{floorOffset:1.2},{flatWall:true},{doubled:true}])
      expect(scan(conflict).access).toBeUndefined();
  });
});
