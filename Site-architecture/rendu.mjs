// Orthographic proof from the exported geometry. No source pixels or textures.
import {createRequire} from 'node:module';
import path from 'node:path';
const req=createRequire(path.resolve('package.json')),T=req('three'),sharp=req('sharp');
const v=(...p)=>new T.Vector3(...p);
export async function render(model,shot,destination){
 const {target,span,dir,ratio}=shot;
 const W=shot.renderWidth??2400,H=Math.round(W/ratio),sun=v(-.63,1,.48).normalize();
 const tris=[];
 for(const [color,vertices] of model.parts){
   const rgb=color.match(/../g).map(s=>parseInt(s,16));
   for(let i=0;i<vertices.length;i+=9){
     const a=v(...vertices.slice(i,i+3)),b=v(...vertices.slice(i+3,i+6)),c=v(...vertices.slice(i+6,i+9));
     const n=b.clone().sub(a).cross(c.clone().sub(a)).normalize();
     tris.push({points:[a,b,c],rgb,n});
   }
 }
 const origin=v(...target);
 function buffer(eye,w,h,scale,index){
   const z=new Float32Array(w*h).fill(-1e5),idx=index?new Uint32Array(w*h):null;
   const ex=v(0,1,0).cross(eye).normalize(),ey=ex.clone().cross(eye);
   function project(a){
     const r=a.clone().sub(origin);
     return [w/2+r.dot(ex)*scale,h/2+r.dot(ey)*scale,r.dot(eye)];
   }
   tris.forEach(({points},i)=>{
     const [[ax,ay,az],[bx,by,bz],[cx,cy,cz]]=points.map(project);
     const minX=Math.max(0,Math.ceil(Math.min(ax,bx,cx))),maxX=Math.min(w-1,Math.floor(Math.max(ax,bx,cx)));
     const minY=Math.max(0,Math.ceil(Math.min(ay,by,cy))),maxY=Math.min(h-1,Math.floor(Math.max(ay,by,cy)));
     const q=(bx-ax)*(cy-ay)-(cx-ax)*(by-ay);
     if(Math.abs(q)<1e-10)return;
     for(let y=minY;y<=maxY;y++)for(let x=minX;x<=maxX;x++){
       const b=((x-ax)*(cy-ay)-(cx-ax)*(y-ay))/q, c=((bx-ax)*(y-ay)-(by-ay)*(x-ax))/q;
       if(b<-.00001||c<-.00001||b+c>1.00001)continue;
       const k=x+y*w,depth=az+(bz-az)*b+(cz-az)*c;
       if(depth<=z[k])continue;
       z[k]=depth;
       if(idx)idx[k]=i+1;
     }
   });
   return {z,idx,ex,ey,project};
 }
 const view=v(...dir).normalize(),scale=H/span,buf=buffer(view,W,H,scale,true);
 const size=3200,texel=span*Math.max(1,ratio)*1.6/size,shadow=buffer(sun,size,size,1/texel);
 const pixels=Buffer.alloc(W*H*3);
 const offsets=[];
 for(const radius of [5,17,42])for(let i=0;i<8;i++)offsets.push([Math.round(Math.cos(i*Math.PI/4)*radius),Math.round(Math.sin(i*Math.PI/4)*radius),radius]);
 for(let j=0;j<W*H;j++){
   const x=j%W,y=(j-x)/W;
   const tri=tris[buf.idx[j]-1];
   if(!tri){
     const shade=247-17*y/H;
     pixels[j*3]=shade-5;pixels[j*3+1]=shade-2;pixels[j*3+2]=shade;
     continue;
   }
   const z=buf.z[j],n=tri.n.dot(view)<0?tri.n.clone().negate():tri.n;
   const pt=origin.clone().addScaledVector(buf.ex,(x-W/2)/scale).addScaledVector(buf.ey,(y-H/2)/scale).addScaledVector(view,z);
   const [u,vv,w]=shadow.project(pt);
   let light=0;
   const slope=texel/Math.max(.05,n.dot(sun)),su=slope*n.dot(shadow.ex),sv=slope*n.dot(shadow.ey);
   for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++){
     const ix=Math.round(u+a),iy=Math.round(vv+b),off=ix+size*iy;
     if(shadow.z[off]<=w+Math.max(.003,texel*.15)-(ix-u)*su-(iy-vv)*sv)light+=1/9;
   }
   let occ=0;
   for(const [dx,dy,r] of offsets){
     const dz=buf.z[j+dx+W*dy]-z;
     if(dz>r*.55/scale&&dz<1.6)occ+=Math.min(1,dz*scale/r)*.033;
   }
   const sunlit=Math.max(0,n.dot(sun))*light;
   const ambient=(.76+.145*n.y-.035*n.x)*(1-occ);
   for(let k=0;k<3;k++){
     let value=tri.rgb[k]*(ambient*[.95,.99,1.055][k]+sunlit*[.72,.675,.57][k]);
     if(value>218)value=218+37*(1-Math.exp(-(value-218)/50));
     pixels[3*j+k]=Math.max(0,Math.min(255,value));
   }
 }
 await sharp(pixels,{raw:{width:W,height:H,channels:3}}).resize(shot.outputWidth??1440).png().toFile(destination);
}
