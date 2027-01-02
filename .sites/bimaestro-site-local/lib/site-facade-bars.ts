import type {Feature} from './site-architecture';

type Image={width:number;height:number;pixels:Uint8ClampedArray};

// Retain narrow, sustained contrast on BOTH sides of a muntin. Ignore
// single step edges, broad reflections, masks and dense roller shutters.
export function observedBars(tex:Image,wall:{width:number;height:number},o:Feature){
  const sx=tex.width/wall.width,sy=tex.height/wall.height;
  const x0=Math.round(tex.width/2+(o.cx-o.width*.5)*sx);
  const y0=Math.round(tex.height-(o.cy+o.height*.5)*sy);
  const w=Math.round(o.width*sx),h=Math.round(o.height*sy);
  function axes(vertical:boolean){
    const len=vertical?w:h,other=vertical?h:w,scale=vertical?sx:sy;
    if(len<18||other<18||len>1500||other>1500||!Number.isFinite(scale))return [];
    const grey=(i:number,j:number)=>{
      const x=x0+(vertical?i:j),y=y0+(vertical?j:i);
      const k=(y*tex.width+x)*4,p=tex.pixels;
      if(x<0||y<0||x>=tex.width||y>=tex.height||p[k+3]<200)return NaN;
      return (p[k]+2*p[k+1]+p[k+2])*.25;
    };
    const inset=Math.max(2,Math.round(other*.10)),n=other-inset*2;
    const maxWidth=Math.min(10,Math.max(3,Math.round(.14*scale)));
    const from=Math.max(maxWidth+1,Math.floor(len*.11));
    const hits:{i:number;score:number}[]=[];
    for(let i=from;i<len-from;i++){
      let best=0;
      for(let d=2;d<=maxWidth;d++){
        let bright=0,dark=0,score=0,mask=0;
        for(let j=inset;j<other-inset;j++){
          const v=grey(i,j),left=v-grey(i-d,j),right=v-grey(i+d,j);
          if(!Number.isFinite(left+right)){mask++;continue}
          if(left*right<=0)continue;
          const contrast=Math.min(Math.abs(left),Math.abs(right));
          if(contrast<22)continue;
          if(left>0)bright++;else dark++;
          score+=Math.min(contrast,95);
        }
        if(mask<n*.15&&Math.max(bright,dark)>=n*.56&&score>n*18)best=Math.max(best,score);
      }
      if(best)hits.push({i,score:best});
    }
    const selected:number[]=[];
    for(const {i} of hits.sort((a,b)=>b.score-a.score)){
      if(selected.every(k=>Math.abs(k-i)>Math.max(4,.13*scale)))selected.push(i);
    }
    if(selected.length>5)return [];
    return selected.map(i=>vertical?(i+.5)/len:1-(i+.5)/len).sort((a,b)=>a-b);
  }
  return {vertical:axes(true),horizontal:axes(false)};
}

// A transom, cable or half-closed blind can interrupt an otherwise visible
// vertical bar. Only revisit breaks if separate windows already agree. The
// peak must still be found in this particular aperture, on both flanks.
export function corroborateBars(image:Image,wall:{width:number;height:number},bays:Feature[]){
  const sx=image.width/wall.width,sy=image.height/wall.height;
  if(!(sx>=24&&sx<=240&&sy>=24&&sy<=240)||bays.length>150)return;
  const references=bays.filter(b=>b.divisions?.vertical.length===1);
  if(references.length<2)return;
  const grey=(x:number,y:number)=>{
    if(x<0||y<0||x>=image.width||y>=image.height)return NaN;
    const k=4*(y*image.width+x),p=image.pixels;
    return p[k+3]>=200?(p[k]+2*p[k+1]+p[k+2])*.25:NaN;
  };
  for(const bay of bays){
    if(!bay.divisions||bay.divisions.vertical.length||bay.width<.65||bay.height<1)continue;
    const near=references.filter(b=>Math.abs(b.width-bay.width)<.24*bay.width);
    const axis=near.find(a=>near.some(b=>Math.abs(a.cx-b.cx)>.5&&
      Math.abs(a.divisions!.vertical[0]-b.divisions!.vertical[0])<.09))?.divisions?.vertical[0];
    if(axis==null)continue;
    const w=bay.width*sx,h=bay.height*sy;
    const x0=image.width/2+(bay.cx-bay.width/2)*sx;
    const y0=image.height-(bay.cy+bay.height/2)*sy;
    let best=.31,frac=0;
    for(let i=Math.round(w*(axis-.1));i<=w*(axis+.1);i++){
      if(i<.19*w||i>.81*w)continue;
      const x=Math.round(x0+i);
      for(let d=Math.max(2,Math.round(.065*sx));d<=Math.ceil(.16*sx);d++){
        let bright=0,dark=0,usable=0;
        for(let y=Math.ceil(y0+h*.12);y<y0+h*.88;y++){
          const v=grey(x,y),l=v-grey(x-d,y),r=v-grey(x+d,y);
          if(!Number.isFinite(l+r))continue;
          usable++;
          if(Math.min(l,r)>18)bright++;
          if(Math.max(l,r)<-18)dark++;
        }
        const score=Math.max(bright,dark)/(.76*h);
        if(usable>.4*h&&score>best){best=score;frac=(x-x0+.5)/w}
      }
    }
    if(frac>0)bay.divisions={...bay.divisions,vertical:[frac]};
  }
}
