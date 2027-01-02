import {describe, expect, it} from 'vitest';
import {monoDepth} from './site-facade-mono';

const wall={width:6,height:8};
const bay={cx:0,cy:4,width:1.5,height:2};
const W=288,H=384;
const camera={c:4,d:8,z:4};

// Trace a recessed pane from one camera, then sample the wall plane.
function photo(view=camera,inset=.21,opposite=false,obscured=false,top=inset){
  const image=new Uint8Array(3*W*H);
  for(let v=0;v<H;v++)for(let u=0;u<W;u++){
    const x=((u+.5)/W-.5)*wall.width;
    const y=(1-(v+.5)/H)*wall.height;
    const side=opposite?Math.sign(x)*Math.abs(view.c):view.c;
    const backX=x+(x+side)*inset/view.d;
    const backY=y+(y-view.z)*top/view.d;
    const inside=Math.abs(x)<=bay.width/2&&Math.abs(y-bay.cy)<=bay.height/2;
    const pane=Math.abs(backX)<=bay.width/2&&Math.abs(backY-bay.cy)<=bay.height/2;
    const tone=obscured&&y>bay.cy-.25?128:!inside?209:pane?47:125;
    const i=3*(v*W+u);
    image.fill(tone,i,i+3);
  }
  return image;
}

describe('Single rectification reveal estimate',()=>{
  it.each([camera,{c:-4,d:8,z:4},{c:0,d:7,z:1.6},{c:4,d:7,z:1.6},{c:0,d:8,z:7}])(
    'estimates the exposed return from pose %o',view=>{
      const depth=monoDepth(wall,view,photo(view),W,H,bay);
      expect(depth).toBeDefined();
      expect(Math.abs(depth!-.21)).toBeLessThan(.035);
    },
  );
  it('does not replace a measured depth',()=>{
    const rgb=photo();
    for(const depthStatus of ['photogrammetry','lidar','map']){
      expect(monoDepth(wall,camera,rgb,W,H,{...bay,depthStatus})).toBeUndefined();
    }
    expect(monoDepth(wall,camera,rgb,W,H,{...bay,stereo:{depth:.16,uncertainty:.02}})).toBeUndefined();
  });
  it('rejects flat walls, a single dark edge, symmetric paint, inconsistent and hidden returns',()=>{
    for(const rgb of [photo().fill(150),photo(camera,0),photo(camera,.21,true),photo(camera,.21,false,true)]){
      expect(monoDepth(wall,camera,rgb,W,H,bay)).toBeUndefined();
    }
    const high={...camera,z:1};
    expect(monoDepth(wall,high,photo(high,.15,false,false,.32),W,H,bay)).toBeUndefined();
  });
  it('rejects frontal views, implausible depths, invalid input and insufficient resolution',()=>{
    const front={...camera,c:0};
    expect(monoDepth(wall,front,photo(front),W,H,bay)).toBeUndefined();
    expect(monoDepth(wall,camera,photo(camera,.62),W,H,bay)).toBeUndefined();
    expect(monoDepth(wall,camera,photo(camera,.035),W,H,bay)).toBeUndefined();
    expect(monoDepth(wall,camera,photo(),W-1,H,bay)).toBeUndefined();
    expect(monoDepth(wall,camera,photo(),W,H,{...bay,cx:4})).toBeUndefined();
    expect(monoDepth(wall,camera,new Uint8Array(3*6*8),6,8,bay)).toBeUndefined();
  });
});
