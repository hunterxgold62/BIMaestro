// Run from .sites/bimaestro-site-local with the path to the detailCampus archives.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { render } from '../rendu.mjs';

const req = createRequire(path.resolve('package.json'));
const T = req('three'), triangulate = req('cdt2d');
const jiti = req('jiti').createJiti(path.resolve('monuments-auto.cjs'),{fsCache:false});
const { roofIndex } = jiti('./lib/site-cloud-index.ts');
const { scanFacades } = jiti('./lib/site-facade-auto.ts');

const { facadeLayer } = jiti('./lib/site-facades.ts');
const { paintBuilding } = jiti('./lib/site-detail.ts');
const { isOpening } = jiti('./lib/site-architecture.ts');
const ft=.3048, dest=import.meta.dirname;
const quantile=(a,t)=>a.sort((x,y)=>x-y)[Math.floor(t*a.length)];
const area=ring=>ring.reduce((s,[x,y],i)=>{
  const [u,v]=ring[(i+1)%ring.length];return s+x*v-y*u;
},0)/2;

const Clipper=req('clipper-lib');
const load=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const path2=points=>points.map(([x,y])=>({X:Math.round(1000*x),Y:Math.round(1000*y)}));
const contains=(line,x,y)=>Clipper.Clipper.PointInPolygon({X:Math.round(1000*x),Y:Math.round(1000*y)},line)!==0;

function select(folder,name,e,n,R) {
  const local=path.resolve(folder,'../quartier');
  const buildings=load(path.join(local,name+'batiment.json')).features;
  const site=load(path.join(local,name+'.site.json'));
  const [E,N,H]=site.sharedCoordinates.origin.map(x=>x*ft);
  if(Math.hypot(E-e,N-n)>.001||site.radius!==R||site.sharedCoordinates.xAxis[0]!==1)throw Error('Repères différents');
  const candidates=[];
  for(const block of site.buildings) {
    const feature=buildings.find(f=>block.id.startsWith(f.properties.cleabs+'-'));
    if(!feature)continue;
    const rings=block.loops.map(loop=>loop.map(([x,y])=>[x*ft,y*ft]));
    const lines=rings.map(path2),center=contains(lines[0],0,0)&&!lines.slice(1).some(l=>contains(l,0,0));
    const distance=center?0:Math.min(...rings.flatMap(ring=>ring.map(([x,y],i)=>{
      const [u,v]=ring[(i+1)%ring.length],dx=u-x,dy=v-y;
      const t=Math.max(0,Math.min(1,-(x*dx+y*dy)/(dx*dx+dy*dy||1)));
      return Math.hypot(x+t*dx,y+t*dy);
    })));
    candidates.push({distance,rings,block,props:feature.properties,H});
  }
  return candidates.sort((a,b)=>a.distance-b.distance)[0];
}

function envelope(raw,R,selected){
  const {rings,block,H}=selected;
  const base=block.loops[0][0][2],z0=H+base*ft,xyz=[];
  const stride=2*R+20,key=(x,y)=>(Math.floor(y)+R+10)*stride+Math.floor(x)+R+10;
  const bins=new Map();
  for(let i=0;i<raw.length;i+=4){
    if(raw[i+3]!==6)continue;
    const x=raw[i],y=raw[i+1],z=raw[i+2];
    xyz.push(x,y,z);
    if(z<z0+2)continue;
    const k=key(x,y);
    if(!bins.has(k))bins.set(k,[]);
    bins.get(k).push(z-z0);
  }
  const clipped=rings[0].some(([x,y])=>Math.max(Math.abs(x),Math.abs(y))>R);
  if(!clipped&&block.envelope?.length){
    const envelope=block.envelope.map(([x,y,z])=>[x*ft,y*ft,z-base]);
    const positions=Float32Array.from(envelope.flatMap(([x,y,z])=>[x,y,z>0?z*ft+2:0]));
    return {ring:rings[0],rings,envelope,positions,z0,xyz,clipped,height:block.height*ft,source:'Site · enveloppe enregistrée'};
  }
  const clip=new Clipper.Clipper(),result=[];
  clip.AddPaths(rings.map(path2),Clipper.PolyType.ptSubject,true);
  clip.AddPath(path2([[-R,-R],[R,-R],[R,R],[-R,R]]),Clipper.PolyType.ptClip,true);
  clip.Execute(Clipper.ClipType.ctIntersection,result,Clipper.PolyFillType.pftEvenOdd,Clipper.PolyFillType.pftEvenOdd);
  const clippedRings=result.map(p=>p.map(({X,Y})=>[X/1000,Y/1000])).sort((a,b)=>Math.abs(area(b))-Math.abs(area(a)));
  const ring=clippedRings[0];
  if(area(ring)<0)ring.reverse();
  const holeCoverage=[];
  const kept=[ring];
  for(const hole of clippedRings.slice(1)){
    if(!contains(path2(ring),...hole[0]))continue;
    const line=path2(hole);let inside=0,onRoof=0;
    for(let i=-R;i<R;i++)for(let j=-R;j<R;j++)if(contains(line,i+.5,j+.5)){
      inside++; if(bins.get(key(i,j))?.some(z=>z>block.height*ft*.85))onRoof++;
    }
    holeCoverage.push({inside,onRoof});
    if(onRoof<.8*inside){if(area(hole)>0)hole.reverse();kept.push(hole)}
  }
  function height(x,y) {
    for(let d=1;d<=10;d++){
      const values=[];
      for(let j=-d;j<=d;j++)for(let i=-d;i<=d;i++){
        const pts=bins.get(key(x+i,y+j));
        if(pts)values.push(...pts);
      }
      if(values.length>=5)return quantile(values,.7);
    }
    throw Error('Appui LiDAR absent');
  }
  const points=kept.flat(),constraints=[];
  let start=0;
  for(const r of kept){
    r.forEach((v,i)=>constraints.push([start+i,start+(i+1)%r.length]));
    start+=r.length;
  }
  const bottom=points.map(([x,y])=>[x,y,0]);
  const floor=triangulate(points,constraints,{exterior:false});
  const paths=kept.map(path2);
  const step=Math.max(1,Math.ceil(Math.sqrt(area(ring)/3000)));
  for(let i=-R;i<R;i+=step)for(let j=-R;j<R;j+=step){
    if(!contains(paths[0],i+.5,j+.5)||paths.slice(1).some(l=>contains(l,i+.5,j+.5)))continue;
    if(!bins.has(key(i,j)))continue;
    points.push([i+.5,j+.5]);
  }
  const soup=[],top=points.map(([x,y])=>[x,y,height(x,y)+2]);
  for(const [a,b,c] of triangulate(points,constraints,{exterior:false}))soup.push(...top[a],...top[b],...top[c]);
  for(const [a,b,c] of floor)soup.push(...bottom[a],...bottom[c],...bottom[b]);
  for(const [a,b] of constraints)soup.push(...bottom[a],...bottom[b],...top[b],...bottom[a],...top[b],...top[a]);
  const positions=new Float32Array(soup);
  if(!positions.every(Number.isFinite)||area(ring)<=0)throw Error('Enveloppe non valide');
  const envelope=Array.from({length:positions.length/3},(_,i)=>[positions[i*3],positions[i*3+1],Math.max(0,positions[i*3+2]-2)/ft]);
  return {ring,rings:kept,envelope,positions,z0,xyz,clipped,step,holeCoverage,height:block.height*ft,source:'Emprise IGN découpée et toiture recalculée par LiDAR'};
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

async function test(folder,name){
  const start=performance.now();
  const {e,n,R,lon,lat}=JSON.parse(fs.readFileSync(path.join(folder,name+'.json'),'utf8'));
  const buf=fs.readFileSync(path.join(folder,name+'.bin'));
  const raw=new Float32Array(buf.buffer,buf.byteOffset,buf.byteLength/4);
  const selected=select(folder,name,e,n,R);
  const {ring,rings,envelope:surface,positions,z0,xyz,height,clipped,step,source,holeCoverage}=envelope(raw,R,selected);
  const cloud=roofIndex([Float32Array.from(xyz)]);
  const b={id:selected.block.id,rings,height:height/ft,base:0,envelope:surface};
  const site={blocks:[b],east:e,north:n,alt:z0,r:R,groundAt:()=>0};
  const scan=await scanFacades(site,cloud,new AbortController().signal);
  const rows=scan.rows;
  const transform=new T.Matrix4().set(1/ft,0,0,0,0,0,1/ft,-2/ft,0,-1/ft,0,0,0,0,0,1);
  const g=new T.BufferGeometry().setAttribute('position',new T.BufferAttribute(positions.slice(),3));
  g.computeVertexNormals();g.applyMatrix4(transform);paintBuilding(g,{});
  const update=facadeLayer([b],[g],[{positions,props:{},transform}],e,n,1/ft,0,ft,new T.Group())(rows,false);
  const proof=update.blocks[0].architecture;
  const details=proof?.elements??[];
  const model=geometry(update.neighbors);
  const shots={whole:camera(model,clipped?[1,.68,.34]:[.42,.65,1]),close:camera(model,clipped?[1,.15,.25]:[-.3,.24,-1])};
  const result={name,source,id:b.id,distance:selected.distance,holeCoverage,lon,lat,R,ground:z0,points:xyz.length/3,clipped,step,ring,area:area(ring),height,
    walls:scan.walls,returns:scan.returns,probes:scan.rows.flatMap(a=>a.architecture.proof.elements.map(f=>f.kind)),
    proposed:rows.flatMap(r=>r.architecture.proof.elements).filter(f=>isOpening(f.kind)).length,
    lidar:details.filter(f=>f.status==='lidar').map(f=>f.kind),estimated:details.filter(f=>f.status==='estimated').length,
    openings:details.filter(f=>isOpening(f.kind)).length,cut:update.surveyed,
    observedOpenings:details.filter(f=>isOpening(f.kind)&&f.status!=='estimated').length,
    focus:shots.wall,
    ms:Math.round(performance.now()-start)};
  console.log(JSON.stringify({...result,ring:ring.length}));
  if(!process.argv.includes('--measure')){
    await render(model,shots.whole,path.join(dest,name+'.png'));
    if(shots.close)await render(model,shots.close,path.join(dest,name+'-facade.png'));
    views.push(makeView(result,model,shots));
  }
  return result;
}

function makeView(result,model,shots){
  const {name,clipped,walls,observedOpenings,points,lidar,R}=result;
  const palace=name==='Palais';
  const cover=(suffix='')=>'data:image/png;base64,'+fs.readFileSync(path.join(dest,name+suffix+'.png')).toString('base64');
  const tab=palace?'Grand Palais':'Musée Bourdelle';
  const source='IGN BD TOPO et LiDAR HD · extrait de '+(R*2)+' × '+(R*2)+' m';
  const element=lidar.length?[...new Set(lidar)].map(k=>lidar.filter(x=>x===k).length+' '+k+'(s)').join(' · ')+' à vérifier':'aucun';
  const details=[
    source,
    points.toLocaleString('fr-FR')+' points classés bâtiment',
    walls+' pans examinés',
    'Relief candidat · '+element,
    observedOpenings+' baie observée · aucune baie ajoutée'
  ];
  return {
    name:palace?'Grand Palais, extrait':'Musée Bourdelle, volume central',tab,
    note:(clipped?'La toiture est recalculée sur la partie de l’emprise couverte par le relevé. ':'L’emprise IGN isole le bâtiment central. Le toit simplifié provient de l’archive Site. ')+
      'Aucune fenêtre n’a été détectée. Les reliefs éventuels restent à vérifier.',
    info:details.join('\n'),file:cover(),section:shots.whole.target[0],
    parts:[...model.parts].map(([color,vertices])=>[color,vertices.map(n=>+n.toFixed(5))]),
    shots:[{...shots.whole,label:'Ensemble',cover:cover()},...(shots.close?[{...shots.close,label:'Façade',cover:cover('-facade')}]:[])]
  };
}

function interactive(views){
  const read=file=>fs.readFileSync(path.join(import.meta.dirname,'..',file),'utf8');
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
