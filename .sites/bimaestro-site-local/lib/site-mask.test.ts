import {it,expect} from 'vitest';
import {maskView,alignMasks,pairedMasks,biasSeed,type Segment} from './site-mask';
import type {Camera,PanoramaView} from './site-panorama-projection';

const wall={width:12,height:10,east:0,north:0,ux:1,uy:0};
const W=360,H=300;
const texture={pixels:new Uint8ClampedArray(W*H*4).fill(255),width:W,height:H,coverage:1,anchored:true};
function panes(xs:number[],shift=0){
  const image=new Uint8Array(W*H*3).fill(185);
  for(const x of xs)for(const y of [42,135])for(let j=y;j<y+54;j++){
    image.fill(56,3*(W*j+x+shift),3*(W*j+x+shift+36));
    image.fill(140,3*(W*j+x+shift+17),3*(W*j+x+shift+19));
  }
  return image;
}
it('predicts a dense mask and requires support in both photographs and the fused wall',()=>{
  const a=panes([40,134,268]),b=panes([40,268],1);
  const detections=pairedMasks(wall,[a,b],texture,[]);
  expect(detections.length).toBe(4);
  for(const f of detections){
    expect(f.segmented).toBe(true);
    expect(Math.abs(f.cx)).toBeGreaterThan(2);
    expect(f.width).toBeGreaterThan(.8);
    expect(f.width).toBeLessThan(1.6);
  }
  expect(pairedMasks(wall,[a,panes([])],texture,[])).toEqual([]);
  expect(pairedMasks(wall,[a,b],{...texture,pixels:new Uint8ClampedArray(W*H*4)},[])).toEqual([]);
  expect(maskView(wall,panes([]),W,H)?.boxes).toEqual([]);
});
it('uses a two-axis consensus and refuses repeated or collinear offsets',()=>{
  const shape=(cx:number,cy:number):Segment=>({cx,cy,width:1,height:1.9,segmented:true});
  const boxes=[shape(-2,3),shape(-2,7),shape(2,7)];
  const mask=(boxes:Segment[])=>({boxes,rails:new Uint8Array(0),w:120,h:100});
  const shifted=boxes.map(f=>shape(f.cx+.6,f.cy-.2));
  const best=alignMasks(mask(boxes),mask(shifted));
  expect(best?.x).toBeCloseTo(.6);
  expect(best?.y).toBeCloseTo(-.2);
  expect(alignMasks(mask(boxes),mask([...shifted,...boxes]))).toBeUndefined();
  const row=mask([shape(-3,3),shape(0,3),shape(3,3)]);
  expect(alignMasks(row,row)).toBeUndefined();
});
it('keeps an adjacent capture unanchored and never transfers a pose between sequences',()=>{
  const a={anchored:true,flipped:false,d:9,c:2,z:2.4} as Camera;
  const b={anchored:false,flipped:false,d:9,c:-.5,z:2.7} as Camera;
  const u={east:4,north:1,sequence:'A'} as PanoramaView;
  const v={east:7,north:1,sequence:'A'} as PanoramaView;
  expect(biasSeed(wall,a,b,u,v)).toMatchObject({c:-1,d:9,z:2.7,anchored:false});
  expect(biasSeed(wall,a,b,u,{...v,sequence:'B'})).toBeUndefined();
  expect(biasSeed(wall,b,b,u,v)).toBeUndefined();
});
