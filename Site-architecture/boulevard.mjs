// Reproduction locale depuis le répertoire Site. Les trois arguments sont
// la vue de face, le gros plan puis ground.bin de la même tuile IGN.
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const dir=path.dirname(fileURLToPath(import.meta.url)),file=n=>path.join(dir,n);
const req=createRequire(path.resolve('package.json')),sharp=req('sharp');
const j=req('jiti').createJiti(path.resolve('local-auto.cjs'),{fsCache:false});
const {elevation,section,transition,rhythm,head,mouldings,doorway}=j('./lib/site-facade-elevation.ts');
const {joinery}=j('./lib/site-facade-joinery.ts');
const {cutOpenings}=j('./lib/site-facade-cut-openings.ts');
const {relief}=j('./lib/site-facade-relief.ts');
const [photo,detail,ground]=process.argv.slice(2);
const data=JSON.parse(fs.readFileSync(file('Halle-automatique.bimaestro-site.json'),'utf8'));
const b=data.buildings.find(o=>o.facadeEvidence?.courtCandidate&&o.facadeEvidence.elements.some(e=>e.kind==='fronton'));
const proof=b.facadeEvidence,anchor=proof.wall,{origin,xAxis:[c,s]}=data.sharedCoordinates,ft=.3048;
const [E,N,Z]=origin.map(x=>x*ft),base=b.loops[0][0][2];
const rel=(x,y)=>[(x-anchor.east)*anchor.ux+(y-anchor.north)*anchor.uy,
   (x-anchor.east)*anchor.uy-(y-anchor.north)*anchor.ux];
const ring=b.loops[0].map(([x,y])=>[E+ft*(c*x-s*y),N+ft*(c*y+s*x)]);
const walls=ring.map(([x,y],i)=>{
  const [a,d]=ring[(i+1)%ring.length],width=Math.hypot(a-x,d-y);
  const wall={east:(x+a)/2,north:(y+d)/2,width,height:anchor.height,ux:(x-a)/width,uy:(y-d)/width};
  const [u,v]=rel(wall.east,wall.north);
  return {wall,u,v};
}).filter(({wall:w,u,v})=>w.ux*anchor.ux+w.uy*anchor.uy>.999&&Math.abs(v)<2&&Math.abs(u)<28)
  .sort((a,b)=>a.u-b.u);
assert.equal(walls.length,5,'La calibration ne correspond pas au bloc de la vue de face.');
const buf=fs.readFileSync(ground),xyz=new Float32Array(buf.buffer,buf.byteOffset,buf.byteLength/4);
const street=[];
for(let i=0;i<xyz.length;i+=3){
  const [u,v]=rel(xyz[i]+652967.9558631455,xyz[i+1]+6859507.866669467);
  if(Math.abs(u)<28&&v>1&&v<6)street.push([u,xyz[i+2]-Z-base*ft]);
}
assert.ok(street.length>100,'Sol du boulevard non couvert');
const median=xs=>xs.sort((a,b)=>a-b)[Math.floor(xs.length/2)];
const grade=u=>median(street.filter(([x])=>Math.abs(x-u)<2).map(p=>p[1]));
const pavement=median(street.map(p=>p[1]));
const raster=async(f,w)=>{
  const {data,info}=await sharp(f).removeAlpha().resize(w).raw().toBuffer({resolveWithObject:true});
  return {...info,data};
};
// Calage manuel des plans de façade. Les zones de recherche d'étages
// ci-dessous sont des hypothèses de cette expérience, pas des mesures.
const reg={left:-27.75,right:27.75,base:Math.round(pavement*20)/20,top:16.15,
  corners:[[24,409],[1444,385],[1465,725],[3,748]]};
const pixels=await raster(photo,1494),L=elevation(pixels,reg);
// A one-pixel error at the kerb should not change a lintel into an arch.
// Repeat the fit across the uncertainty of the pavement registration.
const trials=Array.from({length:7},(_,i)=>elevation(pixels,{...reg,base:reg.base+.02*(i-3)}));
const close=await raster(detail,1100);
const rings=mouldings((x,y)=>{
  const i=3*(Math.round(x)-Math.round(y)*close.width),a=close.data;
  return (a[i]+2*a[i+1]+a[i+2])/4;
},552,-290,411,266);
const openings=[],rows=[];
const add=(pan,role,cx,bot,top,width,rise,depth,score,method)=>{
  assert.ok(top>bot+.4&&width>.4&&Math.abs(cx)+width/2<pan.wall.width/2);
  openings.push({wall:pan.wall,cx,cy:(bot+top)/2,width,height:top-bot,rise,role,depth,score,method});
};
const regions=[
  {offset:.16,margin:0,panels:[walls[1],walls[3]],range:[3.62,17.25],levels:[
    [4.57,7.23,1,1.58],[8.95,11.62,1,1.6],[12.9,14.55,.97,1.48]]},
  {offset:.58,margin:.65,panels:[walls[0],walls[4]],range:[17.25,27.75],levels:[
    [4.57,7.23,1,1.58],[11.02,14,1.38,1.98]]}
];
for(const {range,offset,margin,levels,panels} of regions){
  const fits=trials.map(image=>({image,grid:rhythm(image,...range,offset,margin,4.5,15)}));
  const count=median(fits.map(t=>t.grid.length));
  const valid=fits.filter(t=>t.grid.length===count);
  assert.ok(count>=2&&valid.length>=4,'Trame non résolue');
  const grid=Array.from({length:count},(_,i)=>median(valid.map(t=>t.grid[i])));
  const xs=grid.flatMap(x=>[offset-x,offset+x]);
  for(const [low,high,min,max] of levels){
    const {width,score}=section(L,xs,low+.10,high,min,max);
    if(score<5)continue;
    const profiles=[xs,xs.filter(x=>x<0),xs.filter(x=>x>0)].map(a=>head(L,a,width,high));
    const top=median(profiles.map(p=>p.top));
    const curve=profiles.filter(r=>r.rise>0);
    const votes=valid.map(({image,grid})=>{
      const positions=grid.flatMap(x=>[offset-x,offset+x]);
      const s=section(image,positions,low+.10,high,min,max);
      return head(image,positions,s.width,high).rise;
    });
    const rise=curve.length>=2?median(curve.map(p=>p.rise)):median(votes);
    const sill=transition(L,xs,width,low,.32,-1),bottom=sill.gain>6?sill.y:low;
    rows.push({grid,offset,bottom,top,width,rise,score,profiles,sill,votes});
    for(const pan of panels)for(const x of grid){
      const sign=Math.sign(pan.u),cx=sign*(x-(range[0]+range[1])/2);
      const strength=section(L,[x*sign+offset],low,high,width-.12,width+.12).score;
      const streetLevel=grade(pan.u+cx);
      const door=low===levels[0][0]&&doorway(L,x*sign+offset,bottom,width,streetLevel,levels.at(-1)[1]);
      if(door){
        const aperture=Math.min(width,door.span+.12);
        add(pan,'portal',cx+door.offset,streetLevel+.14,top,aperture,Math.min(aperture/2,rise),.33,
          strength,'prolongement sous appui et jambages');
        openings.at(-1).thresholdEvidence=door;
        const sill=streetLevel+.14;
        const bar=transition(L,[x*sign+offset+door.offset],aperture,sill+2.67,.54);
        if(bar.gain>18&&bar.y<top-rise-.24)openings.at(-1).leafHeight=bar.y-sill;
      }else add(pan,'window',cx,bottom,top,width,rise,.20,strength,strength>7?'contour et trame':'trame estimée');
    }
  }
}
const central=walls[2];
// L'axe du fronton est déjà fourni par le relevé LiDAR. Estimation des
// trois baies de cet axe par opposition des gradients des deux jambages.
for(const [role,low,high,min,max,depth] of [
  ['portal',grade(0)+.20,6.85,1.94,2.80,.65],['french',8.48,11.67,3.18,4.90,.26],
  ['transom',12.90,14.60,1,1.7,.16]]){
  const {width,score}=section(L,[0],low,high,min,max);
  const cap=head(L,[0],width,high),foot=transition(L,[0],width,low,.21,-1);
  if(score<8||cap.contrast<9)continue;
  const floor=role==='portal'?low:foot.gain>8?foot.y:low;
  add(central,role,0,floor,cap.top,width,cap.rise,depth,score,'axe LiDAR et gradient photo');
}
const cut=cutOpenings(b,data.sharedCoordinates,openings);
console.log({reg,ground:street.length,rings,rows:rows.map(r=>[r.grid.length,r.bottom,r.top,r.width,r.rise]),central:openings.slice(-3).map(o=>[o.role,o.width,o.cy,o.height,o.rise]),accepted:cut.accepted.length,rejected:cut.rejected});
assert.equal(cut.rejected.length,0);
assert.ok(cut.accepted.length>0);
b.envelope=cut.envelope;
// Classify only the planes seen on the boulevard. Preserve all other
// materials, especially on the five courtyards and adjoining workshops.
proof.pavement=pavement;
const local=([x,y,z])=>[...rel(E+ft*(c*x-s*y),N+ft*(s*x+c*y)),(z-base)*ft];
function finish(triangle){
  const [a,b,c]=triangle.map(local);
  const [u,v,z]=a.map((x,k)=>(x+b[k]+c[k])/3);
  if(Math.abs(u)>reg.right+.2||v>1.3||v< -5.6)return '0';
  const [x,y,h]=b.map((n,k)=>n-a[k]),[r,s,t]=c.map((n,k)=>n-a[k]);
  const nx=y*t-h*s,ny=h*r-x*t,nz=x*s-y*r;
  const slope=Math.abs(nz)/Math.hypot(nx,ny,nz);
  if(z>15.45&&slope>.18&&slope<.98&&ny*nz>0)return '2';
  if(v>=-1.05&&slope<.18&&Math.abs(ny)>Math.abs(nx)*.6)return '1';
  return '0';
}
b.envelopeFinishes=Array.from({length:b.envelope.length/3},(_,i)=>finish(b.envelope.slice(3*i,3*i+3))).join('');
proof.appearance={status:'estimated',material:'calcaire et tuile',source:'Mbzt',scope:'pans visibles du boulevard'};
const existing=proof.elements,solids=b.facadeSolids;
b.facadeSolids=[];proof.elements=[];
// Retire the earlier coarse strips only on the newly measured surfaces.
for(const [i,f] of existing.entries()){
  const w=f.hostWall??anchor;
  if(f.kind!=='fronton'&&walls.some(p=>Math.hypot(p.wall.east-w.east,p.wall.north-w.north)<.15))continue;
  const index=proof.elements.push(f)-1;
  b.facadeSolids.push(...solids.filter(o=>o.feature===i).map(o=>({...o,feature:index})));
}
const round=x=>+x.toFixed(7);
function append(w,parts){
  function point([u,v,d]){
    const x=w.east-E+w.ux*u+w.uy*d,y=w.north-N+w.uy*u-w.ux*d;
    return [(c*x+s*y)/ft,(c*y-s*x)/ft,base+v/ft].map(round);
  }
  for(const {loop,delta,kind,feature} of parts){
    const start=point(loop[0]),end=point(loop[0].map((x,i)=>x+delta[i]));
    b.facadeSolids.push({kind,feature,loop:loop.map(point),delta:end.map((x,i)=>round(x-start[i]))});
  }
}
function feature(w,kind,cx,cy,width,height,extra={}){
  return proof.elements.push({hostWall:w,kind,cx,cy,width,height,status:'estimated',
    depthStatus:'estimated',confidence:'review',...extra})-1;
}
for(const i of cut.accepted){
  const {wall,...o}=openings[i];
  const index=feature(wall,o.role==='portal'?'porte':'fenêtre',o.cx,o.cy,o.width,o.height,
    {...o,status:o.score>7?'photograph':'estimated',confirmedExit:false});
  append(wall,joinery(o,index));
}
const french=openings.find(o=>o.role==='french');
const lintel=french.cy+french.height/2,balconyBase=french.cy-french.height/2;
const band=transition(L,[-13,-10,-6,6,10,13],.8,8.35,.24,1);
const level=Math.min(balconyBase,band.y);
const crest=proof.elements.findIndex(o=>o.kind==='fronton'),f=proof.elements[crest];
const mould=relief(crest);
mould.pediment(f.cx,f.cy-f.height/2,f.width,f.height,f.depth*.8,rings.map(r=>r.q));
append(anchor,mould.solids);
for(const {wall:w} of walls){
  const bays=openings.filter(o=>o.wall===w),width=w.width;
  if(!bays.length)continue;
  const groundBays=bays.filter(o=>o.cy<level);
  const lo=Math.min(...groundBays.filter(b=>b.role!=='portal').map(b=>b.cy-b.height/2));
  const cornice=feature(w,'corniche',0,w.height-.25,width,.50,{projection:.46});
  const q=relief(cornice);
  q.course(-width/2,width,w.height-.54,.52,.46);
  q.course(-width/2,width,w.height-.88,.12,.17);
  const n=Math.floor(width/.34);
  for(let k=0;k<n;k++)q.box('sill',-width/2+(k+.25)*width/n,w.height-.68,.14,.14,.02,.22);
  append(w,q.solids);
  const baseLevel=Number.isFinite(lo)?Math.max(lo-.46,pavement+.25):pavement+.25;
  const z=relief(feature(w,'soubassement',0,(baseLevel+level)/2,width,level-baseLevel));
  z.plinth(width,baseLevel,level-.36,groundBays,.40);
  // Split the bottom string course around every door. A continuous
  // extrusion would run straight through the recessed woodwork.
  if(w!==central.wall){
    let a=-width/2;
    for(const door of groundBays.filter(b=>b.role==='portal').sort((a,b)=>a.cx-b.cx)){
      const edge=door.width/2+.18;
      if(door.cx-edge-a>.03)z.course(a,door.cx-edge-a,baseLevel-.27,.27,.25);
      a=door.cx+edge;
    }
    if(width/2-a>.03)z.course(a,width/2-a,baseLevel-.27,.27,.25);
  }
  if(w!==central.wall)z.course(-width/2,width,level-.35,.34,.29);
  append(w,z.solids);
}
// Estimate the rail span around the balcony door from its visible jambs
// and the measured break of the projecting portal. Sections are inferred.
const bw=Math.min(central.wall.width-.42,french.width*1.39),bh=1.05;
const rail=relief(feature(central.wall,'balcon',0,balconyBase+bh/2,bw,bh,{projection:.96,balusters:Math.round(bw/.16)}));
rail.balcony(0,balconyBase,bw,.96,bh,Math.round(bw/.16));
rail.course(-french.width/2-.16,french.width+.32,lintel+.05,.30,.34);
append(central.wall,rail.solids);
proof.method='IGN LiDAR HD + vues recalées du boulevard';
proof.automatic=false;proof.status='photograph';
proof.sources=[
 {id:'Mbzt',author:'Mbzt',license:'CC BY-SA 3.0',url:"https://commons.wikimedia.org/wiki/File:P1000874_Paris_XIII_Boulevard_de_l%27Hopital_ENSAM_reductwk.JPG"},
 {id:'Chabe01',author:'Chabe01',license:'CC BY-SA 4.0',url:'https://commons.wikimedia.org/wiki/File:%C3%89cole_Nationale_Sup%C3%A9rieure_Arts_M%C3%A9tiers_-_Paris_XIII_(FR75)_-_2026-12-13_-_5.jpg'}
];
const summary={positions:b.envelope.length,solidCount:b.facadeSolids.length,openings:openings.length,curved:openings.filter(o=>o.rise>0).length,
  estimated:openings.filter(o=>o.score<=7).length,doors:openings.filter(o=>o.role==='portal').length,
  limestone:[...b.envelopeFinishes].filter(c=>c==='1').length,tiles:[...b.envelopeFinishes].filter(c=>c==='2').length};
console.log(summary);
assert.ok(b.facadeSolids.length<=4000&&JSON.stringify(proof).length<192*1024);
assert.ok(b.facadeSolids.every(o=>o.loop.length>=3&&o.loop.length<=32&&o.loop.flat().every(Number.isFinite)&&o.delta.every(Number.isFinite)));
fs.writeFileSync(file('Halle-photos.bimaestro-site.json'),JSON.stringify(data));
fs.writeFileSync(file('Mesures-boulevard.json'),JSON.stringify({summary,sources:proof.sources,reg,regions,rings,rows,pavement,band,openings},null,2));
