'use strict';
// Entirely synthetic, deterministic. No pixels, places, pointages or facade
// information from the evaluation sites are read during training.
const fs=require('node:fs'),path=require('node:path');
const {integrals}=require('./objects.cjs')([]);
let seed=1235711;
const rnd=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
const r=(a,b)=>a+(b-a)*rnd(),int=(a,b)=>Math.floor(r(a,b+1));
const X=[],Y=[];
const W=76,H=98,RGB=new Uint8ClampedArray(W*H*3);
function sample(n){
  const w=int(17,44),h=Math.round(Math.min(63,w*r(.89,2.38))),x=Math.floor((W-w)*.5),y=Math.floor((H-h)*.5);
  const wall=r(76,238),dark=r(8,Math.max(28,wall-22)),edge=r(22,245),beam=r(20,208),sky=r(0,62);
  const awning=r(-42,14),noise=r(0,23),arch=rnd()<.23?r(0,.37)*w:0;
  const border=r(.016,.11)*w,center=rnd()<.74?r(.38,.62)*w:-99,bar=rnd()<.42?r(.15,.83)*h:-99;
  const grade=r(-.10,.10),shift=r(-.045,.045),brick=rnd()<.35,split=rnd()<.36;
  const dropout=rnd()<.27?r(.0,.16)*w:0,occlusion=rnd()<.17,ox=r(0,W),ocol=r(46,156);
  const weak=n%5===0,kind=int(0,6),side=rnd()<.5?1:-1;
  for(let j=0;j<H;j++)for(let i=0;i<W;i++){
    const u=i-x-shift*(j-y),v=j-y-grade*(i-x),a=u/w-.5;
    const inside=u>=0&&u<w&&v>=0&&v<h;
    let value=wall+(split&&j<y?awning:0)+(i/W-.5)*15;
    if(brick&&(j%5===0||(i+(Math.floor(j/5)%2)*6)%15===0))value-=int(6,34);
    if(!weak){
      const offset=arch*(1-Math.sqrt(Math.max(0,1-4*a*a)));
      if(inside&&v>=offset){
        value=dark+sky*Math.sin(3*u/w+v/h)*.42;
        if(Math.min(u,w-u,v-offset,h-v)<border)value=edge;
        if(Math.abs(center-u)<border*.60||Math.abs(bar-v)<border*.48)value=beam;
        if(v<offset+border*1.6)value*=.69;
        if(dropout&&u<dropout)value=wall;
      }
      if(v>h&&v<h+2&&Math.abs(a)<.57)value=wall-25;
      if(occlusion&&Math.abs(i-ox)<2.5)value=ocol;
    }else{
      // Hard negatives: cornices, partial edges, irregular tree shade,
      // vertical rails, joints and lettering.
      if(kind===0&&v>0&&v<h)value=dark;
      if(kind===1&&u>0&&u<w)value=dark;
      if(kind===2&&inside&&(i%7<3||j%9<3))value=dark;
      if(kind===3&&Math.sin(i*.22)+Math.sin(j*.33)+Math.cos((i+j)*.5)>r(-.6,.6))value=dark;
      if(kind===4&&inside&&side*a<.18&&v<.6*h)value=dark;
      if(kind===5&&(i%12===0||j%16===0))value*=.5;
      if(kind===6&&u>0&&v>0)value=dark;
    }
    value+=r(-noise,noise);
    const j0=(j*W+i)*3;RGB[j0]=RGB[j0+1]=RGB[j0+2]=value;
  }
  const f=integrals(RGB,W,H);
  function add(x,y,w,h,t){
    if(w<11||h<11||x<.02*w||y<.02*h||x+w>W-1||y+h>H-1)return;
    const values=f(x,y,w,h).slice();
    X.push(values);Y.push(t);
  }
  if(weak){add(x,y,w,h,0);return}
  for(let i=0;i<2;i++)add(x+w*r(-.067,.067),y+h*r(-.055,.055),w*r(.91,1.10),h*r(.94,1.09),1);
  const a=r(.21,.41),b=r(.19,.39);
  add(x+(rnd()<.5?-a:a)*w,y,w,h,0);
  add(x,y+(rnd()<.5?-b:b)*h,w,h,0);
  add(x+w*.16,y+h*.16,w*.68,h*.68,0);
  add(x-w*.16,y-h*.16,w*1.32,h*1.32,0);
}
for(let i=0;i<4100;i++)sample(i);
function tree(){
  const nodes=[];
  function grow(indices,depth){
    const count=indices.length,on=indices.reduce((s,j)=>s+Y[j],0),start=nodes.length;
    const leaf=()=>{nodes.push(-1,Math.round(255*on/count));return start};
    if(depth>10||count<36||on<6||on>count-6)return leaf();
    let loss=on*(count-on)/count-.07,opt;
    for(let i=0;i<24;i++){
      const k=int(0,64),u=X[indices[int(0,count-1)]][k],v=X[indices[int(0,count-1)]][k];
      const cut=+((u+v)*.5).toFixed(5);
      let left=0,ones=0;
      for(let j=0;j<count;j++){
        const idx=indices[j];
        if(X[idx][k]<cut){left++;ones+=Y[idx]}
      }
      if(left<9||count-left<9)continue;
      const right=count-left,pos=on-ones;
      const value=ones*(left-ones)/left+pos*(right-pos)/right;
      if(value<loss){loss=value;opt={k,cut}}
    }
    if(!opt)return leaf();
    const l=[],r=[];for(const j of indices)(X[j][opt.k]<opt.cut?l:r).push(j);
    nodes.push(opt.k,opt.cut,0,0);
    nodes[start+2]=grow(l,depth+1);nodes[start+3]=grow(r,depth+1);
    return start;
  }
  grow(X.map((v,i)=>i).filter(()=>rnd()<.82),0);
  return nodes;
}
const forest=Array.from({length:24},tree);
fs.writeFileSync(path.join(__dirname,'model.json'),JSON.stringify(forest));
console.log(JSON.stringify({features:X[0].length,samples:X.length,positive:Y.reduce((a,b)=>a+b),trees:forest.length}));
