'use strict';
const fs=require('node:fs'),path=require('node:path');
const req=require('node:module').createRequire(path.resolve('package.json')),sharp=req('sharp');
const file=f=>path.join(__dirname,f);
const {views,layers,trees}=require('node:v8').deserialize(fs.readFileSync(file('scene.bin')));
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=([x,y,z],[a,b,c])=>[y*c-z*b,z*a-x*c,x*b-y*a];
const unit=p=>{let l=Math.hypot(...p)||1;return p.map(k=>k/l)};
function load(mode){return layers[mode].map(([hex,v])=>({c:parseInt(hex,16),v}));}
async function render(i,mode,groups){
 const v=views[i],{target,span,dir}=v;
 if(i>=1&&i<=5)groups=groups.filter(g=>!trees.includes(g.c.toString(16).padStart(6,'0')));
 const W=1920,H=1011;
 const view=unit(dir),sun=unit([view[0]-.62,1.12,view[2]+.16]);
 const size=2440;
 const sceneScale=H/span;
 function project(direction,w,h,scale,shadow=false){
  const ez=direction,ex=unit(cross([0,1,0],ez)),ey=cross(ez,ex);
  const x0=w/2-dot(ex,target)*scale,y0=h/2+dot(ey,target)*scale,z0=-dot(ez,target);
  const zB=new Float32Array(w*h).fill(-1e6),color=shadow?null:new Int32Array(w*h),light=shadow?null:new Float32Array(w*h);
  const coords=new Float64Array(9);
  for(const {v:arr,c} of groups){
   for(let j=0;j<arr.length;j+=9){
    for(let k=0;k<9;k+=3){
      const x=arr[j+k],y=arr[j+k+1],z=arr[j+k+2];
      coords[k]=x0+(x*ex[0]+y*ex[1]+z*ex[2])*scale;
      coords[k+1]=y0-(x*ey[0]+y*ey[1]+z*ey[2])*scale;
      coords[k+2]=z0+x*ez[0]+y*ez[1]+z*ez[2];
    }
    if(!shadow&&views[i].clip>0&&Math.min(coords[2],coords[5],coords[8])>views[i].clip)continue;
    const a=coords[0],b=coords[1],z=coords[2],d=coords[3],e=coords[4],f=coords[5],g=coords[6],h2=coords[7],l=coords[8];
    const left=Math.max(0,Math.ceil(Math.min(a,d,g))),right=Math.min(w-1,Math.floor(Math.max(a,d,g)));
    if(left>right)continue;
    const top=Math.max(0,Math.ceil(Math.min(b,e,h2))),bottom=Math.min(h-1,Math.floor(Math.max(b,e,h2)));
    if(top>bottom)continue;
    const det=(d-a)*(h2-b)-(g-a)*(e-b);
    if(Math.abs(det)<.00001)continue;
    let angular=0;
    if(!shadow){
      const normal=cross([arr[j+3]-arr[j],arr[j+4]-arr[j+1],arr[j+5]-arr[j+2]],[arr[j+6]-arr[j],arr[j+7]-arr[j+1],arr[j+8]-arr[j+2]]);
      angular=dot(sun,normal)*Math.sign(dot(normal,view))/(Math.hypot(...normal)||1);
    }
    for(let y=top;y<=bottom;y++)for(let x=left;x<=right;x++){
      const u=((x-a)*(h2-b)-(y-b)*(g-a))/det,t=((y-b)*(d-a)-(x-a)*(e-b))/det;
      if(u<-.00001||t<-.00001||u+t>1.00001)continue;
      const dep=z+(f-z)*u+(l-z)*t,id=x+y*w;
      if(dep<=zB[id]||(!shadow&&v.clip&&dep>v.clip))continue;
      zB[id]=dep;if(!shadow){color[id]=c;light[id]=angular}
    }
   }
  }
  return {zB,color,light,ex,ey,ez};
 }
 const {zB,color,light,ex,ey}=project(view,W,H,sceneScale);
 const sScale=size/(span*2.35),D=project(sun,size,size,sScale,true);
 const mat=[D.ex,D.ey,D.ez].map(axis=>[dot(axis,ex)/sceneScale,-dot(axis,ey)/sceneScale,dot(axis,view)]);
 const rgb=Buffer.alloc(W*H*3);
 const taps=[1,3,7,14,24].flatMap((q,n)=>Array.from({length:6},(_,i)=>[Math.round(q*Math.cos(i*1.047+n*.63)),Math.round(q*Math.sin(i*1.047+n*.63)),q/sceneScale]));
 const [m,n,o]=mat;
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){
   const j=y*W+x,z=zB[j],out=3*j;
   if(z<-1e5){const k=Math.round(246-20*y/H);rgb[out]=k-6;rgb[out+1]=k-2;rgb[out+2]=k;continue}
   const xx=x-W*.5,yy=y-H*.5;
   const u=Math.round(size*.5+(xx*m[0]+yy*m[1]+z*m[2])*sScale);
   const v2=Math.round(size*.5-(xx*n[0]+yy*n[1]+z*n[2])*sScale);
   const d=xx*o[0]+yy*o[1]+z*o[2];
   const lit=Math.max(0,light[j]);let sunlit=0;
   if(lit>0){
     const tol=Math.min(.48,1.63/sScale/Math.max(.09,lit));
     for(let q=-1;q<=1;q++)for(let t=-1;t<=1;t++)if(D.zB[u+q+size*(v2+t)]<=d+tol)sunlit+=lit/9;
   }
   let occ=0;
   for(let k=0;k<taps.length;k++){
     const [a,b,r]=taps[k],rel=zB[j+a+W*b]-z;
     if(rel>r*.38&&rel<1.95)occ+=Math.min(1,rel/r)*.021;
   }
   const shade=(.73+.07*Math.max(0,light[j]))*(1-occ),c=color[j];
   rgb[out]=Math.min(255,(c>>16)*(.96*shade+sunlit*.53));
   rgb[out+1]=Math.min(255,((c>>8)&255)*(.99*shade+sunlit*.5));
   rgb[out+2]=Math.min(255,(c&255)*(1.05*shade+sunlit*.43));
 }
 await sharp(rgb,{raw:{width:W,height:H,channels:3}}).resize(1440).png().toFile(file('vue-'+i+'-'+mode+'.png'));
}
async function main(){
 for(const mode of (process.argv[3]||'photo,base').split(',')){
  const g=load(mode);
  for(const i of process.argv[4]?process.argv[4].split(',').map(Number):views.keys()){
    await render(i,mode,g);console.log(mode,i);
  }
 }
}
main().catch(e=>{console.error(e);process.exitCode=1});
