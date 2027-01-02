import {describe,expect,it} from 'vitest';
import {decodeSkyline,fillSkyline} from './site-street-skyline';
import type {PanoramaSurface} from './site-panorama-projection';

const site={east:652967.95586,north:6859507.86667,r:100,alt:53.8};
const side=800,count=side*side;

function packed(){
  const bytes=new ArrayBuffer(32+4*count);
  const header=new DataView(bytes);
  header.setUint32(0,0x534b5931);
  header.setUint32(4,side,true);
  header.setFloat64(8,site.east,true);
  header.setFloat64(16,site.north,true);
  header.setFloat64(24,40,true);
  // Grade z = 55 + .02 east + .04 north, with a 10 m canopy.
  for(let i=0;i<count;i++){
    const cm=Math.round(1500+(i%side-399.5)+2*(399.5-Math.floor(i/side)));
    header.setUint16(32+2*i,cm,true);
    header.setUint16(32+2*(count+i),cm+1000,true);
  }
  return bytes;
}
function patch(x:number,y:number):PanoramaSurface{
  return {east:site.east+x,north:site.north+y,r:2,size:4,
    heights:new Float32Array(16).fill(NaN),ground:new Float32Array(16).fill(NaN)};
}

describe('registration halo on a compact Site',()=>{
  it('interpolates north down the raster, relative to the project and building datum',()=>{
    const sky=decodeSkyline(packed());
    const s=patch(99.8,11.3);
    s.heights[0]=42;s.ground![0]=7;
    fillSkyline(sky,s,site,.8);
    expect(s.heights[0]).toBe(42);
    expect(s.ground![0]).toBe(7);
    for(let i=1;i<16;i++){
      const x=99.8+i%4-1.5,y=11.3+1.5-Math.floor(i/4);
      const z=55.005+.02*x+.04*y-site.alt-.8;
      expect(s.ground![i]).toBeCloseTo(z,5);
      expect(s.heights[i]).toBeCloseTo(z+10,5);
    }
    const copy=s.heights.slice();
    fillSkyline(sky,s,site,.8);
    expect(s.heights).toEqual(copy);
  });
  it('preserves independent ground and roof samples and never extrapolates outside the halo',()=>{
    const sky=decodeSkyline(packed()),s=patch(199.5,0);
    s.ground![0]=1.25;s.heights[1]=65;
    fillSkyline(sky,s,site,0);
    expect(s.ground![0]).toBe(1.25);
    expect(s.heights[0]).toBeCloseTo(11.25);
    expect(s.heights[1]).toBe(65);
    expect(Number.isFinite(s.ground![1])).toBe(true);
    expect(s.heights[3]).toBeNaN();
    expect(s.ground![3]).toBeNaN();
  });
  it('refuses a mismatched georeference, invalid binary and nodata',()=>{
    const bytes=packed();
    const sky=decodeSkyline(bytes),s=patch(0,0);
    fillSkyline(sky,s,{...site,east:site.east+1},.4);
    expect(s.heights.every(Number.isNaN)).toBe(true);
    sky.heights.fill(65535);
    fillSkyline(sky,s,site,.4);
    expect(s.heights.every(Number.isNaN)).toBe(true);
    expect(s.ground!.every(Number.isFinite)).toBe(true);
    expect(()=>decodeSkyline(bytes.slice(0,32))).toThrow();
    new DataView(bytes).setUint32(0,0);
    expect(()=>decodeSkyline(bytes)).toThrow();
  });
});
