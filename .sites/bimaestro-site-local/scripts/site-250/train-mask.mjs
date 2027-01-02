// Rebuild the small semantic mask model offline. No real photos, labels,
// coordinates, or generated predictions from the evaluation set are inputs.
import {createJiti} from 'jiti';
import {writeFile} from 'node:fs/promises';
const {maskInput}=createJiti(import.meta.url,{fsCache:false})('../../lib/site-mask-input.ts');
let seed=907013;
const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
const int=(l,h)=>Math.floor(l+rand()*(h-l+1));
const w=120,h=108;
function facade(){
  const rgb=new Uint8ClampedArray(w*h*3),labels=new Uint8Array(w*h);
  const wall=int(108,235),red=int(-5,25),sun=int(-26,26),noise=int(0,20);
  const draw=(x,y,r,g,b,c=0)=>{
    if(x<0||x>=w||y<0||y>=h)return;
    const i=y*w+x,l=int(-noise,noise)+sun*y/h;
    labels[i]=c;rgb[3*i]=r+l;rgb[3*i+1]=g+l;rgb[3*i+2]=b+l;
  };
  const brick=rand()<.25,split=int(5,100),fade=int(0,62);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const a=wall-(x+.24*y<split?fade:0)-(brick&&(y%6===0||x%12===0)?24:0);
    draw(x,y,a+red,a,a-red);
  }
  const spacing=int(19,31),floor=int(29,38),W=int(8,17),H=int(14,24);
  const tint=int(-6,29),glass=int(30,Math.max(55,wall-30)),rail=int(20,77),reflection=int(0,28);
  for(let bottom=h-int(1,6);bottom>H+3;bottom-=floor){
    if(rand()<.6)for(let y=bottom+1;y<bottom+4;y++)for(let x=0;x<w;x++){
      const c=y===bottom+1?wall+18:wall-int(12,65);draw(x,y,c,c,c-6);
    }
    for(let l=int(3,10);l+W<w-2;l+=spacing){
      if(rand()<.24)continue;
      const door=bottom>=h-6&&rand()<.45;
      const z=door?h:bottom>=h-6?bottom-9:bottom;
      const top=z-(door?int(20,27):H);
      const arch=rand()<.25,frame=int(60,223),bars=rand()<.7;
      const shade=int(5,40);
      for(let x=0;x<W;x++)for(let y=top;y<z;y++){
        if(arch&&y-top<W/2&&Math.hypot(x-W/2+.5,y-top-W/2)>W/2)continue;
        const mullion=bars&&(x===Math.floor(W/2)||y===top+5);
        const c=mullion?frame:glass+int(-reflection,reflection)-(x<2||y<top+2?shade:0);
        draw(l+x,y,c,c+2,c+(mullion?0:tint),1);
      }
      if(bottom<h-6&&rand()<.35){
        const start=z-int(7,11);
        for(let x=l-1;x<l+W+1;x++)for(let y=start;y<=z;y++){
          if(y===start||y===z||x%2===0)draw(x,y,rail,rail,rail+2,2);
          else labels[y*w+x]=2;
        }
      }
    }
  }
  // Distractors with no opening underneath.
  for(let k=0;k<int(2,7);k++){
    const x0=int(0,w-1),y0=int(0,h-1),r=int(2,13),kind=int(0,2);
    for(let y=-r;y<=r;y++)for(let x=-r;x<=r;x++){
      const v=int(31,93);
      if(kind===0&&x*x+y*y<r*r)draw(x0+x,y0+y,v,v+int(13,49),v-12);
      if(kind===1&&Math.abs(x)<=1)draw(x0+x,y0+y,v,v,v);
      if(kind===2&&Math.abs(y)<3)draw(x0+x,y0+y,v,v,v);
    }
  }
  const blur=rand()*.23;
  const filtered=rgb.slice();
  for(let i=3*w+3;i<rgb.length-3*w-3;i++)
    filtered[i]=(1-4*blur)*rgb[i]+blur*(rgb[i-3]+rgb[i+3]+rgb[i-3*w]+rgb[i+3*w]);
  return {input:maskInput(filtered,w,h,w,h),labels};
}
const train=[],test=[];
for(let i=0;i<180;i++){
  const {input,labels}=facade();
  for(let j=0;j<320;j++){
    const x=int(0,w-1),y=int(0,h-1);
    (i<160?train:test).push({v:input(x,y).slice(),kind:labels[y*w+x]});
  }
}
const gini=(a,b,c)=>{const n=a+b+c;return n?n-(a*a+b*b+c*c)/n:0};
const trees=[];
for(let t=0;t<16;t++){
  const nodes=[];
  function grow(rows,depth){
    const k=nodes.length;
    const totals=[0,0,0];
    for(const r of rows)totals[r.kind]++;
    nodes.push(-1,Math.round(255*totals[1]/rows.length),Math.round(255*totals[2]/rows.length),0);
    let loss=gini(...totals),feature=-1,threshold=0;
    if(depth===9||rows.length<24||loss<1)return k;
    for(let j=0;j<28;j++){
      const m=int(0,23),cut=Math.round(rows[int(0,rows.length-1)].v[m]*4)/4;
      const n=[0,0,0];
      for(const r of rows)if(r.v[m]<cut)n[r.kind]++;
      const a=n[0]+n[1]+n[2];
      if(a<8||a>rows.length-8)continue;
      const score=gini(...n)+gini(totals[0]-n[0],totals[1]-n[1],totals[2]-n[2]);
      if(score<loss){loss=score;feature=m;threshold=cut}
    }
    if(feature>=0){
      nodes[k]=feature;nodes[k+1]=threshold;
      nodes[k+2]=grow(rows.filter(r=>r.v[feature]<threshold),depth+1);
      nodes[k+3]=grow(rows.filter(r=>r.v[feature]>=threshold),depth+1);
    }
    return k;
  }
  grow(Array.from({length:22000},()=>train[int(0,train.length-1)]),0);
  trees.push(nodes);
}
const confusion=[[0,0,0],[0,0,0],[0,0,0]];
for(const {v,kind} of test){
  let a=0,b=0;
  for(const tree of trees){
    let k=0;
    while(tree[k]!==-1)k=tree[k+(v[tree[k]]<tree[k+1]?2:3)];
    a+=tree[k+1];b+=tree[k+2];
  }
  confusion[kind][Math.max(a,b)<255*trees.length-a-b?0:a>b?1:2]++;
}
console.log({training:train.length,validation:test.length,confusion});
await writeFile(new URL('../../lib/site-mask-forest.json',import.meta.url),JSON.stringify(trees)+'\n');
