'use strict';
const clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
function median(a){return [...a].sort((a,b)=>a-b)[Math.floor(a.length/2)]}
const ft=.3048;
function reference(site){
  // Site exports its envelopes in document feet, in an XY plane independent of L93.
  const host=site.shell,access=host.facadeEvidence.estimatedAccess,W=access.wall.width;
  const loop=host.loops[0],A=W/2+access.cx,B=A-access.width/2,C=A+access.width/2;
  const edges=loop.map(([x,y,z],i)=>{
    const [u,v]=loop[(i+1)%loop.length],len=Math.hypot(u-x,v-y);
    const dx=(u-x)/len,dy=(v-y)/len;
    const project=([e,n,h])=>[ft*((e-x)*dx+(n-y)*dy),ft*(h-z),ft*((e-x)*dy-(n-y)*dx)];
    const plane=host.envelope.map(project).filter(t=>Math.abs(t[2])<.003);
    const lintel=plane.filter(([x,h])=>(Math.abs(x-B)<.008||Math.abs(x-C)<.008)&&h>access.height*.8);
    return {project,plane,lintel,len:len*ft,origin:[x,y,z],axis:[dx,dy]};
  });
  const edge=edges.find(e=>e.lintel.length>=2&&Math.abs(e.len-W)<.012);
  if(!edge)throw Error('Façade et triangles du passage non appariés');
  const {project,plane,lintel,origin,axis}=edge;
  const H=Math.max(...plane.map(t=>t[1])),soffit=median(lintel.map(t=>t[1]));
  const triangles=(points,context=false)=>{
    const list=[];
    for(let i=0;i<points.length;i+=3){
      const ps=points.slice(i,i+3).map(project);
      const front=ps.every(p=>Math.abs(p[2])<.003);
      const roof=ps.every(p=>p[1]>=H-.08);
      const tint=context?'#d2cfc5':front?'#cfbd9e':'#c3b499';
      list.push({type:front?'Face':roof?'Toit':'Enveloppe',color:roof&&!context?'#717d87':tint,points:ps});
    }
    return list;
  };
  const existing=triangles(host.envelope);
  return {W,H,B,C,A,soffit,access,existing,origin,axis,project};
}
function model(site,d){
  if(!d.ok)throw Error(d.reason);
  const ref=reference(site),{access,W,H,A,B,C,soffit,existing,origin,axis}=ref;
  const boxes=[],cuts=[],triangles=existing.filter(t=>t.type!=='Face');
  const box=(type,color,x,y,z,w,h,depth)=>{
    if(![x,y,z,w,h,depth].every(Number.isFinite)||Math.min(w,h,depth)<=0)throw Error('Pièce invalide '+type);
    boxes.push({type,color,x,y,z,w,h,d:depth});
  };
  const stone='#bbab8c',coping='#d4c6a9',frame='#d0d5c6',iron='#293739';
  const X=x=>(x-d.left)*d.xscale+d.offset;
  const base=x=>d.s.m*x+d.s.b;
  const panel=(type,color,x,y,w,h,z0,z1)=>box(type,color,x,y,z0,w,h,z1-z0);
  const floor=soffit-access.height,brickH=median(d.upper.map(o=>o.pixels[3]-o.pixels[2]))*d.yscale;
  const sill=soffit+Math.min(.24,(H-soffit)*.09),head=Math.min(H-.18,sill+brickH);
  const jamb=.27;
  // Crucial: we cut out the full opening, including the masonry behind the reveal.
  function windowAt(x,y,w,h,isUpper,posts=[],grate=0){
    if(x<.015||x+w>W-.015||h<.32||w<.24||w>2.55||h>2.85||y<.12||y+h>H)return;
    if(y<soffit&&x<C&&x+w>B)return;
    if(cuts.some(c=>x<c.x+c.w&&x+w>c.x&&y<c.y+c.h&&y+h>c.y))return;
    const f=Math.min(isUpper?.067:.048,.12*w),recess=isUpper?.163:.205,border=isUpper?frame:'#5b5244';
    const z=-recess;
    cuts.push({x,y,w,h,level:isUpper?'haute':'basse',recess});
    panel('Vitrage',isUpper?'#324d53':'#31302d',x+f,y+f,w-2*f,h-2*f,z-.031,z-.009);
    for(const xx of [x,x+w-f])panel('Dormant',border,xx,y,f,h,z-.04,z+.02);
    for(const yy of [y,y+h-f])panel('Dormant',border,x+f,yy,w-2*f,f,z-.04,z+.02);
    for(const m of posts)panel('Meneau',border,x+w*m-f*.5,y+f,f,h-2*f,z-.02,z+.035);
    panel('Appui',coping,x-.048,y-.069,w+.096,.064,-.048,.118);
    panel('Larmier','#a5977d',x-.025,y-.087,w+.05,.018,.02,.095);
    if(grate){
      const n=Math.max(2,Math.round(w/(grate*d.xscale)));
      for(let i=1;i<n;i++)panel('Barreau de baie',iron,x+i*w/n-.011,y,.022,h,-.052,-.026);
      panel('Lisse',iron,x,y+h*.76,w,.029,-.032,-.005);
    }
  }
  for(const {pixels:[u,v],mullions} of d.upper)windowAt(X(u),sill,(v-u)*d.xscale,head-sill,true,mullions);
  // Heights of members of the same row are regularised using their own median.
  const baselines=d.lower.map(([u,v,t,b])=>soffit-(b-base((u+v)/2))*d.yscale);
  for(const [i,[u,v,t,b]] of d.lower.entries()){
    const bottom=baselines[i],z=median(baselines);
    windowAt(X(u),Math.abs(z-bottom)<.19?z:bottom,(v-u)*d.xscale,(b-t)*d.yscale,false,[],d.grilles[i]);
  }
  const holes=[...cuts,{x:B,y:0,w:C-B,h:soffit}];
  // Rectangles minus openings, without the many internal seams of a grid decomposition.
  function clipped(x,y,r,t,emit){
    let rest=[[x,y,r,t]];
    for(const {x:u,y:v,w,h} of holes){
      const x1=u+w,y1=v+h;
      rest=rest.flatMap(([l,b,r,t])=>{
        if(u>=r||x1<=l||v>=t||y1<=b)return [[l,b,r,t]];
        return [[l,b,u,t],[x1,b,r,t],[Math.max(l,u),b,Math.min(r,x1),v],
          [Math.max(l,u),y1,Math.min(r,x1),t]].filter(([l,b,r,t])=>r>l+.0001&&t>b+.0001);
      });
    }
    for(const [l,b,r,t] of rest)emit(l,b,r-l,t-b);
  }
  const fill=(type,color,z0,z1)=>(x,y,w,h)=>panel(type,color,x,y,w,h,z0,z1);
  clipped(0,0,W,soffit,fill('Support du parement','#948671',-jamb,-.015));
  clipped(0,soffit,W,sill,fill('Bandeau',coping,-jamb,.078));
  clipped(0,sill,W,head,fill('Mortier','#947660',-jamb,0));
  clipped(0,head,W,H,fill('Mur haut','#95684f',-jamb,0));
  // Measured course pitch. Bond, tones and relief are a procedural interpretation.
  const pitch=clamp(d.brickPitch*d.yscale,.046,.105),courses=Math.max(1,Math.round((head-sill)/pitch));
  const ch=(head-sill)/courses,cw=ch*3.1,joint=ch*.116;
  const shades=['#ac6245','#ae6949','#b47856','#a8583e','#ba7451','#b06949','#a56246'];
  for(let j=0;j<courses;j++){
    for(let i=0;i*cw-(j%2)*cw/2<W;i++){
      const left=i*cw-(j%2)*cw/2,x=Math.max(0,left+joint/2),r=Math.min(W,left+cw-joint/2);
      if(r-x<.008)continue;
      clipped(x,sill+j*ch+joint/2,r,sill+(j+1)*ch-joint/2,
        fill('Brique',shades[(i*17+j*31+i*j*5)%shades.length],0,.012+.002*((i*7+j)%4)));
    }
  }
  const plinth=floor+.17;
  const grid=[plinth,...d.horizontal.map(u=>soffit-u*d.yscale).filter(n=>n>plinth+.16&&n<soffit-.12),soffit].sort((a,b)=>a-b);
  const moduleW=d.spacings.length>=2?clamp(median(d.spacings)*d.xscale,.46,1.55):W;
  const nx=Math.max(1,Math.round(W/moduleW)),dx=W/nx;
  for(let j=0;j<grid.length-1;j++)for(let i=0;i<nx;i++){
    clipped(i*dx+.007,grid[j]+.007,(i+1)*dx-.007,grid[j+1]-.007,
      fill('Dalle de parement',[(i+j)%3===0?'#b8a78c':stone,'#c1af92'][(i*3+j)%5===0?1:0],-.015,.017));
  }
  clipped(0,0,W,plinth,fill('Soubassement','#92836e',-.015,.044));
  panel('Filet',coping,0,sill-.067,W,.067,.078,.147);
  // Estimated eaves, terminating at the surveyed roof profile.
  const fascia=H-head;
  panel('Sous-face','#5a5248',0,head,W,fascia*.33,0,.115);
  panel('Bande de rive','#454741',0,head+fascia*.33,W,fascia*.52,0,.255);
  panel('Couvertine','#697173',-.055,H-fascia*.15,W+.11,fascia*.15,-.025,.34);
  // Keep the LiDAR lintel and both returns. The new gate is independent of the shell.
  const gate={present:false};
  if(d.bars.length>=2&&d.gateWidth>access.width*.46&&d.gateWidth<access.width*1.1){
    const step=median(d.bars.map(x=>x[1].pitch))*d.xscale;
    const door=d.doors.map(([l,r],i)=>({width:(r-l)*d.xscale,height:d.doorHeights[i],right:l>d.midX}))
      .filter(o=>o.width>.45&&o.width<1.4&&o.height>1.5&&o.height<2.6).sort((a,b)=>b.width-a.width)[0];
    const side=door?Math.min(access.width*.29,Math.max(.7,door.width+.14)):0;
    const clear=access.width-side,at=B+(door&&!door.right?side:0);
    const z=-Math.min(1.05,access.distance*.18),gateH=access.height-.06;
    if(door){
      const x=door.right?at+clear:B,ww=side-.115,hh=door.height;
      panel('Porte latérale estimée','#783e32',x+.0575,floor,ww,hh,z-.1,z-.066);
      panel('Imposte latérale',stone,x,floor+hh,side,access.height-hh,z-.14,z+.048);
      for(const xx of [x,x+side-.0575])panel('Tableau',stone,xx,floor,.0575,hh,z-.14,z+.048);
    }
    const count=Math.round(clear/step);
    Object.assign(gate,{present:true,x:at,w:clear,z,count,sideDoor:!!door,step});
    panel('Seuil','#928675',B,0,C-B,floor,-access.distance,0);
    if(d.infill){
      const [bottom,top]=d.infill;
      for(let leaf=0;leaf<2;leaf++)panel('Remplissage estimé','#344541',
        at+clear*leaf/2+.065,floor+bottom*gateH,clear/2-.13,(top-bottom)*gateH,z-.057,z-.028);
    }
    for(let i=1;i<count;i++)panel('Barreau de portail',iron,at+i*clear/count-.012,floor+.03,.024,gateH,z-.014,z+.017);
    for(const x of [at,at+clear*.5-.031,at+clear-.062])panel('Montant de portail','#263334',x,floor,.062,access.height,z-.051,z+.031);
    for(const f of [.025,.49,.79,.981])panel('Traverse de portail',iron,at,floor+f*gateH,clear,.057,z-.029,z+.025);
  }
  return {W,H,origin,axis,soffit,triangles,existing,boxes,cuts,gate,courses};
}
module.exports={model,reference};
