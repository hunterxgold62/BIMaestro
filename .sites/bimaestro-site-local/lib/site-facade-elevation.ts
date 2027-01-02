// Analyse en coordonnées de façade. Le recalage est une donnée distincte
// des mesures : ni les axes des baies ni leur nombre ne font partie du calage.
export type Raster = {width:number;height:number;channels:number;data:Uint8Array | Uint8ClampedArray};
type Pt=[number,number];
export type Registration={left:number;right:number;base:number;top:number;corners:[Pt,Pt,Pt,Pt]};
export type Grey=(x:number,z:number)=>number;
// Search beneath an upper-row-aligned opening for a dark continuation
// across the sill. A pole usually extends over the upper floors, while
// a shadow extending to the edge of the search area has no second jamb.
export function doorway(L:Grey,cx:number,sill:number,width:number,grade:number,upper:number){
  if(!(sill-grade>1.3&&width>.65&&width<4&&upper>sill+3))return;
  const step=.04,reach=Math.min(1.7,.90*width);
  const lo=Math.max(sill-.82,grade+.28),hi=sill+.32;
  const runs:{left:number;right:number}[]=[];
  let active=false;
  for(let i=-Math.floor(reach/step);i<=Math.floor(reach/step);i++){
    const x=cx+i*step;
    let dark=0,total=0;
    for(let z=lo;z<hi;z+=step){
      total++;
      if(L(x,z)<35)dark++;
    }
    if(dark<.66*total){active=false;continue}
    if(!active)runs.push({left:x,right:x});
    else runs[runs.length-1].right=x;
    active=true;
  }
  for(const {left,right} of runs){
    const span=right-left+step,centre=(left+right)*.5;
    if(span<Math.max(.7,.5*width)||span>1.2*width||
      left<=cx-reach+.06||right>=cx+reach-.06||Math.abs(centre-cx)>.40*width)continue;
    let obstructed=0;
    for(let x=left;x<=right;x+=step){
      let n=0,dark=0;
      for(let z=upper-3.8;z<upper;z+=.06){
        const l=L(x,z); if(!Number.isFinite(l))continue;
        if(l<30)dark++;
        n++;
      }
      if(n<35||dark>.66*n)obstructed++;
    }
    if(obstructed*step>.14)continue;
    const signs=[left-.15,right+.15].map(x=>{
      let n=0,light=0;
      for(let z=lo;z<hi;z+=step){n++;if(L(x,z)>50)light++}
      return light/n;
    });
    if(Math.min(...signs)<.38)continue;
    return {offset:centre-cx,span,signs};
  }
}
export function elevation(image:Raster,reg:Registration):Grey {
  const [a,b,c,d]=reg.corners; // haut gauche, haut droit, bas droit, bas gauche
  const {width:w,height:h,data,channels:n}=image;
  const e=b[0]-c[0],f=d[0]-c[0],g=b[1]-c[1],j=d[1]-c[1];
  const r=a[0]-b[0]+c[0]-d[0],s=a[1]-b[1]+c[1]-d[1],det=e*j-f*g;
  if(!(Math.abs(det)>1&&n>=3&&n<=4&&data.length===w*h*n&&reg.right>reg.left&&reg.top>reg.base))
    throw Error('Calage de façade invalide');
  const u=(r*j-s*f)/det,v=(e*s-g*r)/det;
  return (x,z)=>{
    const X=(x-reg.left)/(reg.right-reg.left),Y=(reg.top-z)/(reg.top-reg.base);
    const w0=1-X-Y,w1=X*(1+u),w2=Y*(1+v),scale=w0+w1+w2;
    const i=Math.round((a[0]*w0+b[0]*w1+d[0]*w2)/scale);
    const k=Math.round((a[1]*w0+b[1]*w1+d[1]*w2)/scale);
    if(!(i>=0&&i<w&&k>=0&&k<h))return NaN;
    const p=(k*w+i)*n;
    return (data[p]+2*data[p+1]+data[p+2])/4;
  };
}
const clamp=(x:number,a:number,b:number)=>Math.min(Math.max(a,x),b);
const mean=(a:number[])=>a.reduce((s,x)=>s+x,0)/a.length;
const med=(a:number[])=>a.slice().sort((i,j)=>i-j)[Math.floor(a.length/2)];
// A pair of opposite gradients is more discriminating than dark windows
// alone. Clamp the influence of dark foreground poles and tree trunks.
function contrast(L:Grey,x:number,z:number,w:number){
  const a=L(x-w*.67,z),b=L(x+w*.67,z),l=L(x-w*.34,z),r=L(x+w*.34,z);
  const inner=(l+2*L(x,z)+r)/4;
  const score=.42*(a+b-2*inner)+.16*Math.min(a-l,b-r);
  return Number.isFinite(score)?clamp(score,-35,65):0;
}
export function axes(L:Grey,left:number,right:number,bottom:number,top:number) {
  const span=right-left,step=.04;
  if(!(span>=2&&span<=150&&top>bottom+1&&top-bottom<=80))return [];
  const response=Array.from({length:Math.ceil(span/step)},(_,i)=>{
    const x=left+step*i;
    let best=0;
    for(let w=.94;w<=1.96;w+=.24){
      let sum=0;
      for(let z=bottom;z<top;z+=.10)sum+=contrast(L,x,z,w);
      best=Math.max(best,sum*.10/(top-bottom));
    }
    return best;
  });
  const score=(x:number)=>response[Math.round((x-left)/step)]||0;
  // On flat dark glazing, several adjacent samples can have exactly the
  // same score. Prefer the centres of those plateaus over their edges.
  const saturation=28;
  const saturated=(xs:number[])=>xs.every(x=>score(x)>=saturation);
  const centering=(ticks:number[])=>ticks.reduce((sum,x)=>{
    const i=Math.round((x-left)/step);
    let a=i,b=i;
    while(response[a-1]>=saturation)a--;
    while(response[b+1]>=saturation)b++;
    return sum+(2*i-a-b)**2;
  },0);
  let best=0,grid:number[]=[];
  // Estimate the repetition and phase together. Reject an axis with no
  // independent support even if its position is perfectly periodic.
  for(let gap=1.96;gap<=5.4;gap+=step)for(let start=.8;start<=Math.min(gap+.42,span-.8);start+=step){
    const ticks:number[]=[];
    for(let x=left+start;x<=right-.8;x+=gap)ticks.push(x);
    if(ticks.length<2||Math.abs(right-ticks[ticks.length-1]-start)>.95)continue;
    // Break ties on saturated, uniformly dark openings using the full
    // bilateral contrast instead of picking the first phase scanned.
    const value=ticks.reduce((v,x)=>v+Math.min(score(x),saturation)+.001*score(x)-5,0)/Math.pow(ticks.length,.42);
    if(value>best||(value===best&&ticks.length===grid.length&&saturated(ticks)&&
      saturated(grid)&&centering(ticks)<centering(grid))){best=value;grid=ticks}
  }
  return grid.map(x=>({x,strength:score(x)})).filter(a=>a.strength>3.5);
}
export function bands(L:Grey,centers:number[],bottom:number,top:number) {
  if(!centers.length||!(top>bottom&&top-bottom<80))return [];
  const dz=.04,profile=Array.from({length:Math.floor((top-bottom)/dz)},(_,i)=>{
    const z=bottom+i*dz;
    return mean(centers.map(x=>mean([1.04,1.30,1.56,1.82].map(w=>contrast(L,x,z,w)))));
  });
  const sm=profile.map((_,i)=>mean(profile.slice(Math.max(0,i-3),i+4)));
  const level=clamp(med(sm)*.65,7,18);
  const groups:{start:number;end:number}[]=[];
  sm.forEach((s,i)=>{
    if(s<level)return;
    const g=groups[groups.length-1];
    if(g&&i-g.end<10)g.end=i;
    else groups.push({start:i,end:i});
  });
  return groups.filter(g=>g.end-g.start>20).map(g=>({bottom:bottom+g.start*dz,top:bottom+g.end*dz}));
}
export function section(L:Grey,xs:number[],bottom:number,top:number,min=.8,max=2.2){
  const h=top-bottom;
  let score=-Infinity,width=0;
  for(let w=min;w<=max;w+=.04){
    const values=xs.map(x=>{
      let sum=0;
      for(let z=bottom+.12;z<top-.22;z+=.06)for(const sign of [-1,1]){
        const a=x+sign*w*.5;
        const d=L(a+sign*.11,z)-L(a-sign*.11,z);
        if(Number.isFinite(d))sum+=clamp(d,-50,60);
      }
      return sum*.03/h;
    });
    const value=mean(values);
    if(value>score){width=w;score=value}
  }
  return {width,score};
}
// Compare the gradient integrated along each possible elliptical soffit
// against a straight lintel. The tangent at the springing is vertical.
export function head(L:Grey,xs:number[],width:number,approx:number){
  let best=-Infinity,flat=-Infinity,rise=0,top=approx;
  const radii=[0,.12,.20,.28,.36,.45,.50];
  for(const ratio of radii)for(let y=approx-.40;y<=approx+.4;y+=.04){
    const dy=width*ratio;
    const scores=xs.map(x=>{
      let sum=0;
      for(let i=-9;i<=9;i++){
        const u=x+i*.05*width,z=y-dy*(1-Math.sqrt(1-i*i*.01));
        const slope=L(u,z+.10)-L(u,z-.10);
        if(Number.isFinite(slope))sum+=clamp(slope,-45,72);
      }
      return sum/19;
    });
    const score=mean(scores);
    if(!ratio)flat=Math.max(flat,score);
    if(score>best){rise=dy;top=y;best=score}
  }
  return {top,rise:best-flat>=2.2&&best>9?rise:0,gain:best-flat,contrast:best};
}

// Joint fit for two wings that are independently registered and known to
// have the same rhythm. No symmetry is assumed by the single-wall detector.
export function rhythm(L:Grey,left:number,right:number,offset:number,margin:number,z0:number,z1:number){
  const paired:Grey=(x,y)=>(L(x+offset,y)+L(-x+offset,y))/2;
  const a=axes(paired,left+margin,right-margin,z0,z1);
  if(a.length<2)return [];
  const shift=(left+right-a[0].x-a[a.length-1].x)*.5;
  if(Math.abs(shift)>.52)return [];
  return a.map(v=>v.x+shift);
}
export function transition(L:Grey,xs:number[],width:number,seed:number,radius:number,dir=1){
  let best=-Infinity,y=seed;
  for(let z=seed-radius;z<=seed+radius;z+=.025){
    const values=xs.map(x=>{
      let sum=0;
      for(let k=-4;k<=4;k++){
        const u=x+k*.091*width;
        const d=dir*(L(u,z+.082)-L(u,z-.082));
        if(Number.isFinite(d))sum+=clamp(d,-50,60);
      }
      return sum/9;
    });
    const value=mean(values);
    if(value>best){best=value;y=z;}
  }
  return {y,gain:best};
}
export function mouldings(L:Grey,cx:number,y:number,rx:number,ry:number){
  // Normalised radial contrast suppresses the effect of lettering and
  // local relief. Samples are taken on both slopes of the pediment.
  const profile=[];
  for(let i=58;i<105;i++){
    const slopes=[];
    for(let k=3;k<78;k++){
      const t=k*Math.PI/80;
      const grey=(r:number)=>L(cx+rx*r*Math.cos(t),y+ry*r*Math.sin(t));
      const value=grey(i/100+.009)-grey(i/100-.009);
      if(Number.isFinite(value))slopes.push(clamp(value,-60,60));
    }
    if(slopes.length>=50)profile.push({q:i/100,score:Math.abs(med(slopes))});
  }
  const peaks:typeof profile=[];
  for(const p of profile.sort((a,b)=>b.score-a.score)){
    if(p.score>=9&&p.q<=1&&!peaks.some(v=>Math.abs(p.q-v.q)<.0601))peaks.push(p);
  }
  return peaks.slice(0,5).sort((a,b)=>b.q-a.q);
}
