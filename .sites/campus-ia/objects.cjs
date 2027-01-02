'use strict';
// Light-weight object detector on contrast patches in the facade plane.
// Coordinates in pixels inside the proposal generator, metres at the boundary.
function newDetector(trees){
  function integrals(rgb,W,H){
    const stride=W+1,L=new Float64Array((H+1)*stride),Q=L.slice(),V=L.slice(),A=L.slice();
    for(let y=0;y<H;y++){
      let total=0,square=0,vertical=0,horizontal=0,prev;
      for(let x=0;x<W;x++){
        const j=(y*W+x)*3,i=(y+1)*stride+x+1;
        const b=(rgb[j]+rgb[j+1]*2+rgb[j+2])/4;
        const up=y?(rgb[j-3*W]+2*rgb[j+1-3*W]+rgb[j+2-3*W])/4:b;
        total+=b;square+=b*b;vertical+=Math.abs(b-(prev??b));horizontal+=Math.abs(b-up);prev=b;
        L[i]=L[i-stride]+total;Q[i]=Q[i-stride]+square;V[i]=V[i-stride]+vertical;A[i]=A[i-stride]+horizontal;
      }
    }
    const xs=new Int32Array(10),ys=xs.slice(),f=new Float32Array(65);
    const fractions=[-.19,-.065,.055,.18,.36,.64,.82,.945,1.065,1.19];
    return (x,y,w,h,gate=false)=>{
      for(let i=0;i<10;i++){
        xs[i]=Math.min(W,Math.max(0,Math.round(x+w*fractions[i])));
        ys[i]=Math.min(H,Math.max(0,Math.round(y+h*fractions[i])));
      }
      function at(l,t,r,b,a=L){
        const i=xs[l],j=ys[t],u=xs[r],v=ys[b];
        return (a[v*stride+u]-a[v*stride+i]-a[j*stride+u]+a[j*stride+i])/Math.max(1,(u-i)*(v-j));
      }
      const center=at(2,2,7,7),left=at(0,2,1,7)-center,right=at(8,2,9,7)-center;
      const top=at(2,0,7,1)-center,bottom=at(2,8,7,9)-center;
      const contrast=(left+right+top+bottom)/4;
      if(gate&&(contrast<7||Math.min(left,right)<-12||Math.min(top,bottom)<-18))return;
      const scale=1/Math.max(13,Math.sqrt(Math.max(0,at(0,0,9,9,Q)-at(0,0,9,9)**2)));
      let k=0;
      f[k++]=contrast;f[k++]=contrast*scale;f[k++]=center;
      f[k++]=Math.min(left,right)*scale;f[k++]=Math.min(top,bottom)*scale;
      f[k++]=Math.abs(left-right)*scale;f[k++]=Math.abs(top-bottom)*scale;
      for(const gap of [left,right,top,bottom])f[k++]=gap*scale;
      const sd=(l,t,r,b)=>Math.sqrt(Math.max(0,at(l,t,r,b,Q)-at(l,t,r,b)**2))*scale;
      f[k++]=sd(2,2,7,7);
      f[k++]=sd(0,2,1,7)+sd(8,2,9,7);
      f[k++]=sd(2,0,7,1)+sd(2,8,7,9);
      f[k++]=at(2,2,7,7,V)*scale;f[k++]=at(2,2,7,7,A)*scale;
      const vl=at(1,2,3,7,V),vr=at(6,2,8,7,V),ht=at(2,1,7,3,A),hb=at(2,6,7,8,A);
      f[k++]=Math.min(vl,vr)*scale;f[k++]=Math.min(ht,hb)*scale;
      f[k++]=(at(4,2,5,7)-(at(3,2,4,7)+at(5,2,6,7))*.5)*scale;
      f[k++]=Math.abs(at(2,2,4,7)-at(5,2,7,7))*scale;
      f[k++]=Math.abs(at(2,2,7,4)-at(2,5,7,7))*scale;
      for(const [a,b] of [[2,4],[4,5],[5,7]]){
        f[k++]=(at(0,a,1,b)-at(2,a,4,b))*scale;
        f[k++]=(at(8,a,9,b)-at(5,a,7,b))*scale;
        f[k++]=(at(a,0,b,1)-at(a,2,b,4))*scale;
        f[k++]=(at(a,8,b,9)-at(a,5,b,7))*scale;
      }
      for(let j=2;j<=6;j++)for(let i=2;i<=6;i++)f[k++]=(at(i,j,i+1,j+1)-center)*scale;
      f[k++]=(at(1,2,2,7)-center)*scale;f[k++]=(at(7,2,8,7)-center)*scale;
      f[k++]=(at(2,1,7,2)-center)*scale;f[k++]=(at(2,7,7,8)-center)*scale;
      f[k++]=Math.min(left,right,top,bottom)*scale;
      f[k++]=(at(2,2,3,3)+at(6,2,7,3)-at(2,6,3,7)-at(6,6,7,7))*scale;
      f[k++]=h/w;
      return f;
    };
  }
  function evaluate(f){
    if(!f)return 0;
    let vote=0;
    for(const tree of trees){
      let k=0;
      while(tree[k]>=0)k=f[tree[k]]<tree[k+1]?tree[k+2]:tree[k+3];
      vote+=tree[k+1];
    }
    return vote/(255*trees.length);
  }
  function overlaps(a,b){
    const x=Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x);
    const y=Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y);
    return x>0&&y>0?x*y/Math.min(a.w*a.h,b.w*b.h):0;
  }
  function detect(rgb,W,H,worldWidth,worldHeight,threshold=.78){
    if(W*H*3!==rgb.length||W<80||H<80||W*H>5000000||!(worldWidth>=3&&worldWidth<=105&&worldHeight>=2&&worldHeight<=80))return [];
    const scan=integrals(rgb,W,H),candidates=[];
    const sx=W/worldWidth,sy=H/worldHeight;
    const stride=Math.max(1,Math.sqrt(worldWidth*worldHeight/320));
    for(let width=.69;width<2.31;width*=1.24){
      const w=Math.round(sx*width);
      if(w<12)continue;
      for(const aspect of [.96,1.25,1.61,2.01,2.42]){
        if(width*aspect>3.64)continue;
        const h=Math.round(sy*width*aspect);
        const dx=Math.max(2,Math.round(w*.125*stride)),dy=Math.max(2,Math.round(h*.115*stride));
        for(let y=Math.round(h*.05);y<H-h*1.05;y+=dy)for(let x=Math.round(w*.05);x<W-w*1.05;x+=dx){
          const score=evaluate(scan(x,y,w,h,true));
          if(score>=threshold-.10)candidates.push({score,x,y,w,h});
        }
      }
    }
    candidates.sort((a,b)=>b.score-a.score);
    const found=[],visited=[];
    for(const c of candidates){
      if(visited.some(b=>overlaps(c,b)>.48))continue;
      if(visited.length>215)break;
      visited.push(c);
      let best=c;
      for(const scale of [.10,.055]){
        const temp=best;
        for(const [a,b,u,v] of [[1,0,0,0],[-1,0,0,0],[0,1,0,0],[0,-1,0,0],[0,0,1,0],[0,0,-1,0],[0,0,0,1],[0,0,0,-1],[1,0,-2,0],[-1,0,2,0],[0,1,0,-2],[0,-1,0,2]]){
          const x=temp.x+Math.round(a*temp.w*scale),y=temp.y+Math.round(b*temp.h*scale);
          const w=temp.w+Math.round(u*temp.w*scale),h=temp.h+Math.round(v*temp.h*scale);
          if(x<1||y<1||x+w>=W-1||y+h>=H-1||w<11||h<12)continue;
          const score=evaluate(scan(x,y,w,h,true));
          if(score>best.score)best={x,y,w,h,score};
        }
      }
      const {x,y,w,h,score}=best;
      if(score>=threshold&&!found.some(q=>overlaps(best,q)>.30)){
        found.push({...best,cx:(x+w/2)/sx-worldWidth/2,cy:worldHeight-(y+h/2)/sy,width:w/sx,height:h/sy});
      }
    }
    return found.sort((a,b)=>b.score-a.score);
  }
  function recognise(rgb,W,H,m,n){
    const monochrome=new Uint8ClampedArray(rgb.length);
    for(let i=0;i<rgb.length;i+=3){
      const v=1.35*rgb[i]-.35*rgb[i+1];
      monochrome[i]=monochrome[i+1]=monochrome[i+2]=v;
    }
    const a=detect(rgb,W,H,m,n,.69),b=detect(monochrome,W,H,m,n,.69);
    const sorted=[...a,...b].sort((a,b)=>b.score-a.score);
    const check=[];
    for(const box of sorted){
      if(check.some(d=>overlaps(d,box)>.42))continue;
      const second=(a.includes(box)?b:a).find(q=>overlaps(q,box)>.56);
      if(!second&&box.score<.80)continue;
      const supported=!!second;
      check.push({...box,supported});
    }
    // Require another similar opening in the same row or column. Never fill
    // a missing position, including gaps in an otherwise regular grid.
    const relation=(u,v)=>{
      if(u===v)return false;
      const dx=Math.abs(u.cx-v.cx),dy=Math.abs(u.cy-v.cy);
      const vertical=dx<.28&&dy>1.3&&dy<5.2;
      const lateral=dy<.38&&dx>1.05&&dx<6;
      if(!vertical&&!lateral)return false;
      return Math.min(u.width,v.width)/Math.max(u.width,v.width)>.63&&
        Math.min(u.height,v.height)/Math.max(u.height,v.height)>.55;
    };
    return check.filter(o=>o.width>.51&&o.width<2.4&&o.height>.57&&o.height<3.49&&o.height/o.width>.73&&
      (o.supported||o.score>.94)&&check.some(x=>relation(o,x)));
  }
  return {integrals,evaluate,detect,recognise};
}
module.exports=newDetector;
