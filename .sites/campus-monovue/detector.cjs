// Analyse d'un cliché de face. Tous les seuils spatiaux sont relatifs.
// Aucun point cliqué, identifiant de bâtiment ou indice de fenêtre en entrée.
'use strict';
const clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
function quant(a,f=.5){if(!a.length)return 0;const b=[...a].sort((a,b)=>a-b);return b[Math.floor(f*(b.length-1))]}
const mean=a=>a.reduce((s,n)=>s+n,0)/Math.max(1,a.length);
function runs(mask,join=0){
  const found=[];let a=-1,b;
  for(let i=0;i<mask.length;i++)if(mask[i]){
    if(a>=0&&i>b+1+join){found.push([a,b+1]);a=-1}
    if(a<0)a=i;b=i;
  }
  if(a>=0)found.push([a,b+1]);return found;
}
function regression(points,tol){
  let best=0,line;
  for(const [x,y] of points)for(const [x1,y1] of points){
    if(x1<=x)continue;
    const m=(y1-y)/(x1-x),b=y-m*x;
    if(Math.abs(m)>.24)continue;
    const group=points.filter(([u,v])=>Math.abs(v-m*u-b)<tol);
    if(group.length<=best)continue;
    best=group.length;
    const mx=mean(group.map(e=>e[0])),my=mean(group.map(e=>e[1]));
    const k=group.reduce((s,[u,v])=>s+(v-my)*(u-mx),0)/group.reduce((s,[u])=>s+(u-mx)**2,0);
    line={m:k,b:my-mx*k,n:best};
  }
  return line;
}
function analyse(data,w,h,access){
  const reject=reason=>({ok:false,reason,upper:[],lower:[]});
  if(w<400||h<200||w/h>5||w/h<1.12)return reject('Cadrage ou résolution insuffisante');
  const yy=new Float32Array(w*h),red=new Uint8Array(w*h),cool=new Uint8Array(w*h);
  for(let i=0;i<w*h;i++){
    const r=data[i*3],g=data[i*3+1],b=data[i*3+2];
    yy[i]=(.27*r+.59*g+.14*b);
    red[i]=r>g*1.155+6&&r>b+21&&r>56;
    cool[i]=r<=g+6&&g<=b+29;
  }
  const pos=(x,y)=>clamp(Math.round(y),0,h-1)*w+clamp(Math.round(x),0,w-1);
  const Y=(x,y)=>yy[pos(x,y)];
  const strip=Math.ceil(w/62),tops=[],bases=[];
  for(let x=0;x+strip<=w;x+=strip){
    let a=[];
    for(let y=0;y<h;y++){
      let m=0;for(let i=x;i<x+strip;i++)m+=red[y*w+i];
      a.push(m/strip>.46);
    }
    const band=runs(a,h*.013).sort((a,b)=>b[1]-b[0]-a[1]+a[0])[0];
    if(!band||band[1]-band[0]<h*.06||band[0]>h*.57)continue;
    tops.push([x+strip/2,band[0]]);bases.push([x+strip/2,band[1]]);
  }
  const t=regression(tops,h*.018),s=regression(bases,h*.013);
  if(!t||!s||Math.min(t.n,s.n)<14)return reject('Aucun bandeau de maçonnerie continu vérifiable');
  const top=x=>t.m*x+t.b,base=x=>s.m*x+s.b,H=x=>base(x)-top(x);
  if(Math.min(H(0),H(w))<h*.065||Math.max(H(0),H(w))>h*.45)return reject('Perspective non résolue');
  const scan=(lo,hi,score)=>Array.from({length:w},(_,x)=>{
    let n=0,r=0;for(let y=Math.round(base(x)+H(x)*lo);y<base(x)+H(x)*hi;y++){
      if(y<0||y>=h)continue;n++;r+=Number(score(pos(x,y),x,y));
    }
    return r/Math.max(1,n);
  });
  const upperScore=scan(-.80,-.08,i=>cool[i]&&!red[i]);
  // Mesurer la périodicité des lits de maçonnerie dans la teinte dominante.
  function pitch(values,min,max){
    const vals=values.map((v,i)=>v-mean(values.slice(Math.max(0,i-min),i+min+1)));
    const candidates=[];
    for(let k=min;k<=Math.min(max,values.length/3);k++){
      let xy=0,x2=0,y2=0;
      for(let i=k;i<vals.length;i++){xy+=vals[i]*vals[i-k];x2+=vals[i]**2;y2+=vals[i-k]**2}
      candidates.push({pitch:k,score:xy/Math.sqrt(x2*y2||1)});
    }
    return candidates.sort((a,b)=>b.score-a.score)[0];
  }
  const profiles=[];
  for(let x=strip;x<w-strip;x+=strip){
    const row=[];let n=0;
    for(let y=Math.round(top(x));y<base(x);y++){
      let v=0;for(let i=x-strip/2;i<x+strip/2;i++){v+=Y(i,y);n+=red[pos(i,y)]}
      row.push(v/strip);
    }
    if(n>.48*strip*row.length)profiles.push(pitch(row,Math.max(3,Math.round(row.length/32)),Math.ceil(row.length/10)));
  }
  const dark=quant(Array.from(yy.filter((_,i)=>!(i%31))),.23);
  const low=scan(.34,2.50,i=>yy[i]<dark);
  const entries=runs(low.map(n=>n>.54),.019*w).filter(([a,b])=>b-a>.125*w&&b-a<.52*w);
  if(entries.length!==1)return reject('Accès principal absent ou ambigu');
  const [a,b]=entries[0],cx=(a+b)/2,span=b-a;
  const values=(x0,x1,calc)=>Array.from({length:Math.floor(x1-x0)},(_,i)=>calc(i+Math.round(x0)));
  const gateRows=values(0,h,y=>mean(values(a,b,x=>Number(Y(x,y)<dark))));
  const gateRange=runs(gateRows.map((n,y)=>y>base(cx)&&n>.49),h*.026).sort((a,b)=>b[1]-b[0]-a[1]+a[0])[0];
  if(!gateRange||gateRange[1]-gateRange[0]<h*.23)return reject('Hauteur du passage incertaine');
  const [ty,by]=gateRange,dh=by-ty;
  const cuts=values(0,20,i=>{
    const scanY=ty+dh*(.025+i/20);
    const v=values(0,w,x=>mean(values(scanY-h*.007,scanY+h*.007,y=>Y(x,y))));
    return runs(v.map(n=>n<dark),w*.012).find(([u,v])=>cx>=u&&cx<v);
  });
  const wins2=runs(upperScore.map(n=>n>.64),.003*w);
  // Délimiter les murs voisins aux bords en utilisant les ruptures du bandeau.
  const pad=w*.03, edge=w*.15;
  const left=wins2.find(([u,v])=>u===0&&v<edge&&v>pad)?.[1]??0;
  const right=wins2.find(([u,v])=>v===w&&u>w-edge&&w-u>pad)?.[0]??w;
  const upper=wins2.filter(([u,v])=>u>left+w*.01&&v<right-w*.01&&v-u>.023*w&&v-u<.15*w);
  // Profil vertical à l'intérieur du passage. Les barreaux ont des creux quasi périodiques.
  const midX=mean(cuts.filter(Boolean).filter(([u,v])=>v-u>span*.69).map(([u,v])=>(u+v)/2));
  const gp=values(a,b,x=>mean(values(ty+.15*dh,by-.1*dh,y=>Math.min(Y(x,y),dark))));

  const all=values(0,10,i=>{
    const f=i*.1;
    const profile=values(a,b,x=>mean(values(ty+dh*f,ty+dh*(f+.10),y=>Math.min(Y(x,y),125))));
    const center=profile.slice(Math.round(span*.17),Math.round(span*.72));
    return [f,pitch(center,Math.round(dh*.018),Math.round(dh*.055)),Math.round(quant(center,.8)-quant(center,.1))];
  });
  const doorMask=values(0,w,x=>mean(values(ty+dh*.53,by-dh*.06,y=>{
    const i=pos(x,y);return Number(data[3*i]>data[3*i+1]*1.3+6&&yy[i]<dark);
  })));
  const doors=runs(doorMask.map(v=>v>.62),w*.004).filter(([u,v])=>v-u>span*.052&&v-u<span*.32);
  // Petites ouvertures. Intersection de coupes horizontales successives et de
  // profils verticaux. Le porche n'est pas analysé comme une suite de fenêtres.
  const metrics=[];
  for(let f=.14;f<.91;f+=.027){
    const row=values(0,w,x=>mean(values(base(x)+(f-.041)*dh,base(x)+(f+.041)*dh,y=>Number(Y(x,y)<dark))));
    const spans=runs(row.map(x=>x>.77),w*.005);
    for(const [u,v] of spans){
      if(u<=left||v>=right||v-u<dh*.115||v-u>.36*dh||!(v<a-.035*w||u>b+.035*w))continue;
      const col=values(0,h,y=>mean(values(u,v,x=>Number(Y(x,y)<dark))));
      const center=base((u+v)/2)+f*dh;
      const height=runs(col.map(n=>n>.58),.014*dh).find(([l,r])=>l<=center&&r>=center);
      if(!height||height[1]-height[0]<dh*.095||height[1]-height[0]>dh*.42)continue;
      let group=metrics.find(g=>g[0][1]>u&&g[0][0]<v&&g[0][3]>height[0]&&g[0][2]<height[1]);
      if(!group)metrics.push(group=[]);group.push([u,v,...height]);
    }
  }
  const lower=metrics.filter(g=>g.length>=2).map(g=>g[0].map((_,i)=>quant(g.map(r=>r[i]))));
  const streaks=runs(gp.map(n=>n<dark*.60),.012*w).sort((a,b)=>b[1]-b[0]-a[1]+a[0]);
  const bars=all.filter(([,p,contrast])=>p?.score>.46&&contrast>=9);
  const xscale=access.wall.width/(right-left),yscale=access.height/dh;
  const offset=access.wall.width/2+access.cx-(midX-left)*xscale;
  const extent=medianSpan(cuts);
  function medianSpan(cuts){return quant(cuts.filter(Boolean).filter(k=>k[1]-k[0]>span*.65).map(k=>k[1]-k[0]))}
  if(!Number.isFinite(offset)||Math.abs(offset)>access.wall.width*.075||Math.abs(xscale/yscale-1)>.38||
    Math.abs(extent*xscale/access.width-1)>.52||Math.abs(ty-base(cx))>.27*dh)return reject('Accès et façade incompatibles avec le LiDAR');
  const brick=profiles.filter(x=>x?.score>.32);
  const brickPitch=quant(brick.map(x=>x.pitch),.28);
  const gateWidth=streaks[0]?(streaks[0][1]-streaks[0][0])*xscale:0;
  // Détection des joints de parement, sur le plus long pan libre.
  const [s0,s1]=a-left>right-b?[left,a-span*.15]:[b+span*.15,right];
  const comb=values(s0,s1,x=>{
    let n=0,c=0;const k=Math.max(2,Math.round(dh*.012));
    for(let j=dh*.15;j<dh*.95;j++){
      const y=base(x)+j;
      if(Y(x,y)<dark)continue;
      n+=Number((Y(x+k,y)+Y(x-k,y))/2-Y(x,y)>12);c++;
    }
    return c>dh*.3?n/c:0;
  });
  const joints=runs(comb.map(d=>d>.305),dh*.023).map(([l,r])=>Math.round((l+r)/2)+s0);
  const spacings=joints.slice(1).map((v,i)=>v-joints[i]).filter(g=>g>dh*.12&&g<dh*.44);
  const edges=values(0,Math.floor(dh*1.1),j=>{
    let n=0,c=0;
    for(let x=Math.round(s0);x<s1;x+=3){
      const y=base(x)+j,k=dh*.013;
      if(Y(x,y+k)<dark||Y(x,y-k)<dark)continue;
      n+=Number((Y(x,y+k)+Y(x,y-k))/2-Y(x,y)>10);c++;
    }
    return c>(s1-s0)*.12?n/c:0;
  });
  const horizontal=runs(edges.map(k=>k>.28),dh*.028).map(([l,r])=>Math.round((l+r)/2));
  const frame=upper.map(([l,r])=>{
    const col=values(l,r,x=>mean(values(top(x)+H(x)*.2,base(x)-H(x)*.05,y=>Y(x,y))));
    const posts=runs(col.map(n=>n>quant(col,.4)+22),2).filter(([u,v])=>u>col.length*.23&&v<col.length*.77);
    return {pixels:[l,r,top((l+r)*.5),base((l+r)*.5)],mullions:posts.map(([u,v])=>(u+v)/2/col.length)};
  });
  const gratingEvidence=lower.map(([l,r,t,b])=>{
    const col=values(l,r,x=>mean(values(t+(b-t)*.18,t+(b-t)*.91,y=>Y(x,y))));
    const p=pitch(col,Math.max(3,Math.floor(dh*.017)),Math.ceil(dh*.052));
    return [p,quant(col,.88)-quant(col,.12)];
  });
  // A weak repeat is retained only when a stronger neighbouring opening of
  // comparable scale supports the same pitch. Never propagate to a blank panel.
  const grilles=gratingEvidence.map(([p,contrast],i)=>{
    if(!p||contrast<5)return 0;
    const support=gratingEvidence.some(([other,c],j)=>other&&j!==i&&c>=5&&
      other.score>.38&&Math.abs(other.pitch/p.pitch-1)<.20&&
      Math.abs((lower[j][1]-lower[j][0])/(lower[i][1]-lower[i][0])-1)<.18);
    return p.score>.32||(support&&p.score>.24)?p.pitch:0;
  });
  const ratios=[];
  if(streaks.length){
    const l=a+streaks[0][0],r=a+streaks[0][1];
    for(let i=0;i<32;i++){
      const rows=values(ty+i*dh/32,ty+(i+1)*dh/32,y=>mean(values(l,r,x=>Number(Y(x,y)<dark*.5))));
      ratios.push(Math.round(100*mean(rows)));
    }
  }
  // A continuous dark zone behind the bars suggests solid leaves. Shadow
  // alone can also do this, so retain as an estimate that can be hidden.
  const zone=runs(ratios.map(n=>n>70),2).sort((a,b)=>b[1]-b[0]-a[1]+a[0])[0];
  const infill=zone&&zone[1]-zone[0]>=9&&zone[0]>2&&zone[1]<31?
    [1-zone[1]/ratios.length,1-zone[0]/ratios.length]:null;
  const doorHeights=doors.map(([l,r])=>{
    const m=values(ty,by,y=>mean(values(l,r,x=>{
      const i=pos(x,y);return Number(data[3*i]>data[3*i+1]*1.3+6&&yy[i]<dark);
    })));
    const region=runs(m.map(n=>n>.40),dh*.025).sort((a,b)=>b[1]-b[0]-a[1]+a[0])[0];
    return region?(region[1]-region[0])*yscale:0;
  });
  if(upper.length<2||new Set(upper.map(a=>a[0])).size<2||brick.length<4)
    return reject('Appuis insuffisants pour cette typologie de façade');
  return {ok:true,infill,grilles,doorHeights,left,right,upper:frame,lower,midX,gateWidth,gate:[a,b,ty,by],bars,doors,brickPitch,xscale,yscale,offset,
    joints,spacings,horizontal,t,s};
}
module.exports={analyse};
