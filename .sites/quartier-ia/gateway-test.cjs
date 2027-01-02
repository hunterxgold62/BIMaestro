'use strict';
// In-memory unit fixtures only. No synthetic data enter scene generation.
const assert=require('node:assert/strict');
const {gateways}=require('./gateway.cjs');
const wall={width:14,height:9};
function trial(kind='',s=30){
 const width=wall.width*s,height=wall.height*s,pixels=new Uint8Array(width*height*4);
 const images=[0,1].map(n=>{
   const rgb=new Uint8Array(width*height*3);
   for(let j=0;j<height;j++)for(let i=0;i<width;i++){
     const x=(i+.5)/s-7,z=(height-j-.5)/s,k=j*width+i;
     const u=x-1.6-n*(kind==='shift'?.65:.04);
     let shade=Math.abs(u)<(kind==='thin'?.65:1.75)&&z<(kind==='slope'?3.2+.22*u:3.2+n*.04);
     if((kind==='sill'&&z<.42)||(kind==='pier'&&Math.abs(u)<.25)||(kind==='missing'&&n===1)||kind==='flat'||
       (kind==='arch'&&z>2.1+1.1*Math.sqrt(Math.max(0,1-(u/1.75)**2))))shade=false;
     if(kind==='stripe')shade=Math.abs(u)<1.75;
     if(kind==='fence')shade=z<3.2;
     if(kind==='two'&&Math.abs(x+3.4)<1.3&&z<2.7)shade=true;
     pixels[k*4+3]=kind==='mask'&&Math.abs(u)<.55||kind==='ground'&&z<.24?0:255;
     const lum=(shade?60:kind==='weak'?74:178)+((i*37+j*21+n*19)%23)-12+n*6;
     rgb.fill(lum,k*3,k*3+3);
   }
   return rgb;
 });
 return gateways(wall,images,{width,height,pixels});
}
for(const s of [16,30,48]){
 const a=trial('',s);assert.equal(a.length,1);
 assert(Math.abs(a[0].cx-1.62)<.08&&Math.abs(a[0].width-3.5)<.09&&Math.abs(a[0].height-3.22)<.08);
 assert.equal(a[0].cy,a[0].height/2);
 assert.equal(trial('two',s).length,2);
 for(const k of ['flat','thin','shift','sill','slope','pier','missing','arch','stripe','fence','mask','ground','weak'])
   assert.deepEqual(trial(k,s),[],s+' '+k);
}
console.log('6 positive and 39 negative scenarios OK');
