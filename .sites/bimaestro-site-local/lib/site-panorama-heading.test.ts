import {it, expect} from 'vitest';
import {camera} from './site-panorama-projection';

// A street corner with a second facade at 30°. Its courses dominate the
// vanishing point, while both facades and the skyline support the true pose.
function junction() {
  const size=120, r=size/2, eye=2.45;
  const heights=new Float32Array(size*size);
  const roofs=[9,23,11,30,12,10,26,15,20,7,17,28,12,27,18,8,21,31,20,15,11,8,10,22];
  for(let i=0;i<heights.length;i++){
    const x=i%size+.5-r, y=r-Math.floor(i/size)-.5;
    const d=Math.hypot(x,y);
    if(d>20&&d<22)heights[i]=roofs[Math.floor((Math.atan2(x,y)/Math.PI+1)*12)%24];
  }
  const width=2048,height=width/2,pixels=new Uint8ClampedArray(width*height*4);
  for(let x=0;x<width;x++){
    const azimuth=((x+.5)/height-1)*Math.PI;
    let top=0;
    for(let d=19;d<23;d+=.1){
      const i=Math.floor(r+Math.sin(azimuth)*d), j=Math.floor(r-Math.cos(azimuth)*d);
      top=Math.max(top,(heights[j*size+i]-eye)/d);
    }
    const a=azimuth-(azimuth>-.35?Math.PI/6:0);
    const col=Math.cos(a), along=20*Math.tan(a);
    for(let y=0;y<height;y++){
      const tangent=Math.tan((.5-(y+.5)/height)*Math.PI);
      const h=eye+20*tangent/col;
      const tone=tangent>top?245:Math.cos(h*4)>.58||Math.cos(along*4)>.6?40:135;
      const k=(y*width+x)*4;
      pixels[k]=pixels[k+1]=pixels[k+2]=tone;
      pixels[k+3]=255;
    }
  }
  return {
    wall:{east:0,north:20,ux:1,uy:0,width:16,height:20},
    view:{id:'junction',east:0,north:0,heading:0,width,height,pixels},
    surface:{east:0,north:0,size,r,heights},
  };
}

it('checks the reported heading against the skyline when a second frontage dominates the lines',()=>{
  const {wall,view,surface}=junction();
  const first=camera(wall,view,surface);
  const retry=camera(wall,view,surface,true);
  expect(Math.abs(first!.frame.f[0])).toBeGreaterThan(.3);
  expect(first?.anchored).toBe(false);
  expect(retry?.anchored).toBe(true);
  expect(Math.abs(retry!.frame.f[0])).toBeLessThan(.02);
  expect(Math.abs(retry!.d-20)).toBeLessThan(1);
  const empty={...surface,heights:new Float32Array(surface.heights.length)};
  expect(camera(wall,view,empty,true)?.anchored).toBe(false);
},15000);
