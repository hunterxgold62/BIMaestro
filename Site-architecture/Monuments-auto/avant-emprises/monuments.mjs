// Run from .sites/bimaestro-site-local with the path to the detailCampus archives.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { render } from '../../rendu.mjs';

const req = createRequire(path.resolve('package.json'));
const T = req('three'), triangulate = req('cdt2d');
const jiti = req('jiti').createJiti(path.resolve('monuments-auto.cjs'),{fsCache:false});
const { roofIndex } = jiti('./lib/site-cloud-index.ts');
const { scanFacades } = jiti('./lib/site-facade-auto.ts');
const { estimatedFacades } = jiti('./lib/site-facade-estimate.ts');
const { facadeLayer } = jiti('./lib/site-facades.ts');
const { paintBuilding } = jiti('./lib/site-detail.ts');
const { isOpening } = jiti('./lib/site-architecture.ts');
const ft=.3048, dest=import.meta.dirname;
const quantile=(a,t)=>a.sort((x,y)=>x-y)[Math.floor(t*a.length)];
const area=ring=>ring.reduce((s,[x,y],i)=>{
  const [u,v]=ring[(i+1)%ring.length];return s+x*v-y*u;
},0)/2;

function simplify(points) {
  const [x,y]=points[0],[u,v]=points.at(-1),dx=u-x,dy=v-y;
  let index=-1, threshold=1.3;
  for(let i=1;i<points.length-1;i++) {
    const [a,b]=points[i], t=Math.max(0,Math.min(1,((a-x)*dx+(b-y)*dy)/(dx*dx+dy*dy||1)));
    const dist=Math.hypot(a-x-dx*t,b-y-dy*t);
    if(dist>threshold){ threshold=dist; index=i; }
  }
  if(index<0)return [points[0],points.at(-1)];
  return [...simplify(points.slice(0,index+1)).slice(0,-1),...simplify(points.slice(index))];
}

// No parcel boundaries are supplied. Extract the connected roof nearest the archive centre.
// Discontinuities between neighbouring roofs are separated by a local height jump.
function envelope(raw,R) {
  const half=Math.ceil(R)+5,stride=half*2;
  const key=(x,y)=>(Math.floor(y)+half)*stride+Math.floor(x)+half;
  const xy=k=>[k%stride-half,Math.floor(k/stride)-half];
  const ground=[],xyz=[],bins=new Map();
  for(let i=0;i<raw.length;i+=4) {
    const x=raw[i],y=raw[i+1],z=raw[i+2];
    if(raw[i+3]===2)ground.push(z);
    if(raw[i+3]!==6||Math.abs(x)>R||Math.abs(y)>R)continue;
    xyz.push(x,y,z);
    const k=key(x,y);
    if(!bins.has(k))bins.set(k,[]);
    bins.get(k).push(z);
  }
  const z0=quantile(ground,.5), grid=new Map();
  for(const [k,bin] of bins) {
    const h=quantile(bin,.8)-z0;
    if(h>3)grid.set(k,h);
  }
  const adj=[1,-1,stride,-stride],around=[...adj,stride-1,stride+1,-stride-1,-stride+1];
  const clean=new Map();
  for(let k=0;k<stride**2;k++){
    const local=around.map(d=>grid.get(k+d)).filter(Boolean);
    if(local.length>=5 || (grid.has(k)&&local.length>=3))clean.set(k,grid.get(k)??quantile(local,.5));
  }
  const remaining=new Set(clean.keys()), components=[];
  for(const start of remaining) {
    const cells=new Set([start]);
    remaining.delete(start);
    let distance=Infinity;
    for(const k of cells){
      distance=Math.min(distance,Math.hypot(...xy(k)));
      for(const d of adj)if(remaining.has(k+d)&&Math.abs(clean.get(k+d)-clean.get(k))<Math.min(2.8,Math.max(1.1,.11*clean.get(k)))) {
        cells.add(k+d); remaining.delete(k+d);
      }
    }
    if(cells.size>45)components.push({cells,distance});
  }
  const cells=components.sort((a,b)=>a.distance-b.distance)[0].cells, edges=new Map();
  function link(a,b){
    if(!edges.has(a))edges.set(a,[]);
    edges.get(a).push(b);
  }
  for(const k of cells){
    if(!cells.has(k-stride))link(k,k+1);
    if(!cells.has(k+1))link(k+1,k+1+stride);
    if(!cells.has(k+stride))link(k+1+stride,k+stride);
    if(!cells.has(k-1))link(k+stride,k);
  }
  const loops=[];
  for(const start of edges.keys()) {
    const pts=[xy(start)];
    let k=start;
    do{
      const list=edges.get(k),next=list.pop();
      if(!list.length)edges.delete(k);
      k=next; pts.push(xy(k));
    }while(k!==start);
    loops.push(pts);
  }
  const boundary=loops.sort((a,b)=>area(b)-area(a))[0];
  const ring=simplify(boundary).slice(0,-1);
  const clipped=boundary.some(([x,y])=>Math.max(Math.abs(x),Math.abs(y))>=R-1);
  function height(x,y){
    for(let d=1;d<=6;d++){
      const values=[];
      for(let j=-d;j<=d;j++)for(let i=-d;i<=d;i++){
        const k=key(x+i,y+j);
        if(cells.has(k)&&bins.has(k))values.push(...bins.get(k));
      }
      if(values.length>=3)return quantile(values,.7)-z0;
    }
    throw Error('Aucun appui LiDAR à proximité du sommet');
  }
  const points=ring.slice(), step=Math.max(1,Math.ceil(Math.sqrt(cells.size/2000)));
  const borders=ring.map(([x,y],i)=>{
    const [u,v]=ring[(i+1)%ring.length];
    return new T.Line3(new T.Vector3(x,y,0),new T.Vector3(u,v,0));
  });
  const uv=new T.Vector3(),near=new T.Vector3();
  for(const k of cells) {
    const [x,y]=xy(k);
    uv.set(x+.5,y+.5,0);
    if(!(x%step||y%step)&&borders.every(edge=>edge.closestPointToPoint(uv,true,near).distanceTo(uv)>.55))
      points.push([uv.x,uv.y]);
  }
  const constraints=ring.map((_,i)=>[i,(i+1)%ring.length]);
  const top=points.map(([x,y])=>[x,y,height(x,y)+2]), bottom=ring.map(([x,y])=>[x,y,0]);
  const soup=[];
  for(const [a,b,c] of triangulate(points,constraints,{exterior:false}))soup.push(...top[a],...top[b],...top[c]);
  for(const [a,b,c] of triangulate(ring,constraints,{exterior:false}))soup.push(...bottom[a],...bottom[c],...bottom[b]);
  for(const [a,b] of constraints)soup.push(...bottom[a],...bottom[b],...top[b],...bottom[a],...top[b],...top[a]);
  const positions=new Float32Array(soup);
  if(!positions.every(Number.isFinite)||area(ring)<=0)throw Error('Enveloppe non valide');
  const envelope=Array.from({length:positions.length/3},(_,i)=>[positions[i*3],positions[i*3+1],Math.max(0,positions[i*3+2]-2)/ft]);
  return {ring,envelope,positions,z0,xyz,clipped,step,height:quantile(top.map(a=>a[2]-2),.5)};
}

function geometry(group) {
  const parts=new Map(),tmp=new T.Vector3(),color=new T.Color(),matrix=new T.Matrix4(),instance=new T.Matrix4();
  group.updateMatrixWorld(true);
  group.traverseVisible(mesh=>{
    if(!mesh.isMesh)return;
    const g=mesh.geometry,{position,color:rgb}=g.attributes;
    for(let n=0;n<(mesh.isInstancedMesh?mesh.count:1);n++){
      matrix.copy(mesh.matrixWorld);
      if(mesh.isInstancedMesh){mesh.getMatrixAt(n,instance);matrix.multiply(instance)}
      for(let i=0;i<(g.index?.count??position.count);i+=3){
        const id=g.index?.getX(i)??i;
        const shade=rgb?color.fromBufferAttribute(rgb,id).getHexString():(mesh.material.color?.getHexString()??'d8cbb9');
        if(!parts.has(shade))parts.set(shade,[]);
        for(let j=i;j<i+3;j++){
          tmp.fromBufferAttribute(position,g.index?.getX(j)??j).applyMatrix4(matrix).multiplyScalar(ft);
          parts.get(shade).push(tmp.x,Math.max(0,tmp.y),tmp.z);
        }
      }
    }
  });
  return {parts};
}

function camera({parts},dir){
  const view=new T.Vector3(...dir).normalize();
  const x=new T.Vector3(0,1,0).cross(view).normalize(),y=x.clone().cross(view),v=new T.Vector3();
  const box=new T.Box2(),uv=new T.Vector2();
  for(const a of parts.values())for(let i=0;i<a.length;i+=3){
    v.fromArray(a,i);box.expandByPoint(uv.set(v.dot(x),v.dot(y)));
  }
  const center=box.getCenter(new T.Vector2()),size=box.getSize(new T.Vector2());
  const ratio=1.62,span=Math.max(size.y,size.x/ratio)*1.13;
  return {dir,ratio,span,target:x.multiplyScalar(center.x).addScaledVector(y,center.y).toArray()};
}

// Aim both views at the elevation with the most accepted openings, after carving.
function framing(model,proof,e,n){
  if(!proof)return {whole:camera(model,[1,.72,.4])};
  const sides=new Map();
  for(const f of proof.elements){
    if(!isOpening(f.kind))continue;
    const w=f.hostWall??proof.wall;
    const k=JSON.stringify(w);
    if(!sides.has(k))sides.set(k,{w,count:0});
    sides.get(k).count++;
  }
  const w=[...sides.values()].sort((a,b)=>b.count-a.count)[0]?.w??proof.wall;
  const {ux,uy,width,height}=w;
  const whole=[.36,-.36,1.3,-1.3].map(d=>camera(model,[uy+ux*d,.65*Math.hypot(1,d),ux-uy*d]))
    .sort((a,b)=>a.span-b.span)[0];
  const ratio=1.36;
  const close={
    target:[w.east-e,height*.51,n-w.north],span:1.28*Math.max(height,width/ratio),
    dir:[uy-ux*.20,.09,ux+uy*.20],ratio
  };
  return {whole,close,wall:w};
}

async function test(folder,name){
  const start=performance.now();
  const {e,n,R,lon,lat}=JSON.parse(fs.readFileSync(path.join(folder,name+'.json'),'utf8'));
  const buf=fs.readFileSync(path.join(folder,name+'.bin'));
  const raw=new Float32Array(buf.buffer,buf.byteOffset,buf.byteLength/4);
  const {ring,envelope:surface,positions,z0,xyz,height,clipped,step}=envelope(raw,R);
  const cloud=roofIndex([Float32Array.from(xyz)]);
  const b={id:'BATIMENT-LIDAR-0',rings:[ring],height:height/ft,base:0,envelope:surface};
  const site={blocks:[b],east:e,north:n,alt:z0,r:R,groundAt:()=>0};
  const scan=await scanFacades(site,cloud,new AbortController().signal);
  const rows=estimatedFacades(site,scan.rows);
  const transform=new T.Matrix4().set(1/ft,0,0,0,0,0,1/ft,-2/ft,0,-1/ft,0,0,0,0,0,1);
  const g=new T.BufferGeometry().setAttribute('position',new T.BufferAttribute(positions.slice(),3));
  g.computeVertexNormals();g.applyMatrix4(transform);paintBuilding(g,{});
  const update=facadeLayer([b],[g],[{positions,props:{},transform}],e,n,1/ft,0,ft,new T.Group())(rows,false);
  const proof=update.blocks[0].architecture;
  const details=proof?.elements??[];
  const model=geometry(update.neighbors);
  const shots=framing(model,proof,e,n);
  const result={name,lon,lat,R,ground:z0,points:xyz.length/3,clipped,step,ring,area:area(ring),height,
    walls:scan.walls,returns:scan.returns,probes:scan.rows.flatMap(a=>a.architecture.proof.elements.map(f=>f.kind)),
    proposed:rows.flatMap(r=>r.architecture.proof.elements).filter(f=>isOpening(f.kind)).length,
    lidar:details.filter(f=>f.status==='lidar').map(f=>f.kind),estimated:details.filter(f=>f.status==='estimated').length,
    openings:details.filter(f=>isOpening(f.kind)).length,cut:update.surveyed,
    observedOpenings:details.filter(f=>isOpening(f.kind)&&f.status!=='estimated').length,
    focus:shots.wall,
    ms:Math.round(performance.now()-start)};
  console.log(JSON.stringify(result));
  if(!process.argv.includes('--measure')){
    await render(model,shots.whole,path.join(dest,name+'.png'));
    if(shots.close)await render(model,shots.close,path.join(dest,name+'-facade.png'));
    views.push(makeView(result,model,shots));
  }
  return result;
}

function makeView(result,model,shots){
  const {name,clipped,walls,cut,observedOpenings,points,lidar,R}=result;
  const palace=name==='Palais';
  const cover=(suffix='')=>'data:image/png;base64,'+fs.readFileSync(path.join(dest,name+suffix+'.png')).toString('base64');
  const tab=palace?'Grand Palais':'Musée Bourdelle';
  const source='IGN LiDAR HD · extrait de '+(R*2)+' × '+(R*2)+' m';
  const element=lidar.length?lidar.join(', ')+' à vérifier':'aucun';
  const details=[
    source,
    points.toLocaleString('fr-FR')+' points classés bâtiment',
    walls+' pans examinés',
    'Relief candidat · '+element,
    observedOpenings+' baie observée · '+cut+' baies estimées'
  ];
  return {
    name:palace?'Grand Palais, extrait':'Secteur du musée Bourdelle',tab,
    note:(clipped?'Le relevé coupe une partie du bâtiment. ':'Des toitures voisines ont été réunies dans le même volume. ')+
      'Le moteur déduit la trame des baies du gabarit. Leur position réelle reste inconnue.',
    info:details.join('\n'),file:cover(),section:shots.whole.target[0],
    parts:[...model.parts].map(([color,vertices])=>[color,vertices.map(n=>+n.toFixed(5))]),
    shots:[{...shots.whole,label:'Ensemble',cover:cover()},...(shots.close?[{...shots.close,label:'Baies estimées',cover:cover('-facade')}]:[])]
  };
}

function interactive(views){
  const read=file=>fs.readFileSync(path.join(dest,'..','..',file),'utf8');
  const input=read('inspecter.js')
    .replace('preview.src=model.cover;', 'preview.src=s.cover;')
    .replace('1,-1,.1,400)', '1,-1,.1,900)')
    .replace('normalize(),80)', 'normalize(),350)')
    .replace('(-38,60,29)', '(-152,240,116)')
    .replace('far:180','far:720');
  const cli=req.resolve('@esbuild/'+process.platform+'-'+process.arch+'/'+(process.platform==='win32'?'esbuild.exe':'bin/esbuild'));
  const js=execFileSync(cli,['--bundle','--format=iife','--minify','--loader=js'],{
    windowsHide:true,shell:false,input,maxBuffer:16000000,encoding:'utf8'
  });
  const html=read('inspecter.html.in')
    .replace('BIMaestro · Reliefs de façade','BIMaestro · Monuments')
    .replace('Étude locale · Reliefs','Essai automatique · Paris')
    .replace('Enregistrer l’IFC','Enregistrer la vue générale')
    .replace('__MODELS__',()=>JSON.stringify(views))
    .replace('__SCRIPT__',()=>js);
  fs.writeFileSync(path.join(dest,'Monuments.html'),html);
}

const folder=process.argv[2];
const results=[],views=[];
for(const name of ['Bourdelle','Palais'])results.push(await test(folder,name));
if(!process.argv.includes('--measure')){
  fs.writeFileSync(path.join(dest,'mesures.json'),JSON.stringify(results,null,2)+'\n');
  interactive(views.reverse());
}
