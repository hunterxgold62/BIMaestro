// Contrôle indépendant du fichier d'échange effectivement lu par Revit.
// Les retraits contrôlés sont les profondeurs modélisées, pas des mesures terrain.
import {createRequire} from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const req=createRequire(path.resolve('package.json'));
const {Vector3,Ray}=req('three');
const read=name=>JSON.parse(fs.readFileSync(new URL(name,import.meta.url),'utf8'));
const {buildings,sharedCoordinates}=read('Halle-photos.bimaestro-site.json');
const {openings,summary}=read('Mesures-boulevard.json');
const b=buildings.find(b=>b.envelopeFinishes&&b.facadeEvidence?.courtCandidate);
const ft=.3048,base=b.loops[0][0][2];
const [e,n]=sharedCoordinates.origin.map(x=>x*ft),[c,s]=sharedCoordinates.xAxis;
const world=([x,y,z])=>new Vector3((c*x-s*y)*ft,(s*x+c*y)*ft,(z-base)*ft);
const vertices=b.envelope.map(world);
const original=read('Halle-automatique.bimaestro-site.json').buildings.find(o=>o.id===b.id).envelope.map(world);
assert.equal(b.envelopeFinishes.length*3,vertices.length);
assert.match(b.envelopeFinishes,/^[012]+$/);
assert.equal(b.facadeSolids.length,summary.solidCount);
const edge=new Set(),points=new Set();
for(let i=0;i<vertices.length;i+=3)for(let k=0;k<3;k++){
  const a=b.envelope[i+k].join(','),d=b.envelope[i+(k+1)%3].join(',');
  assert.ok(!edge.has(a+'/'+d));
  edge.add(a+'/'+d);points.add(a);
}
for(const side of edge)assert.ok(edge.has(side.split('/').reverse().join('/')));
assert.equal(points.size-edge.size/2+vertices.length/3,2-2*(b.loops.length-1));
let rays=0,maxError=0;
const hit=new Vector3();
function check(w,u,z,expected){
  const ray=new Ray(new Vector3(w.east-e+w.ux*u+w.uy*.08,w.north-n+w.uy*u-w.ux*.08,z),
    new Vector3(-w.uy,w.ux,0));
  // The footprint is only an approximate vertical plane. Measure the
  // change against the actual, slightly offset IGN wall at this pixel.
  function distance(mesh){
    let d=Infinity;
    for(let i=0;i<mesh.length;i+=3){
      if(ray.intersectTriangle(mesh[i],mesh[i+1],mesh[i+2],false,hit))
        d=Math.min(d,hit.distanceTo(ray.origin));
    }
    return d;
  }
  const d=distance(vertices)-distance(original);
  const error=Math.abs(d-expected);
  assert.ok(error<.0001,'Écart de profondeur au point '+[u,z]+' avec '+d+' m pour '+expected+' m attendus');
  rays++;maxError=Math.max(error,maxError);
}
for(const {wall,cx,cy,width,height,rise,depth} of openings){
  const top=cy+height/2;
  for(const x of [-.35,0,.35])check(wall,cx+x*width,cy,depth);
  check(wall,cx,top-.045,depth);
  check(wall,cx,top+.045,0);
  if(rise>0){
    for(const dir of [-1,1])check(wall,cx+dir*.46*width,top-.1*rise,0);
  }
}
const result={building:b.id,courtyards:b.loops.length-1,openings:openings.length,rays,maxErrorMetres:maxError,
  hostSolids:b.facadeSolids.length,allSolids:buildings.reduce((n,b)=>n+(b.facadeSolids?.length||0),0)};
fs.writeFileSync(new URL('Controle-boulevard.json',import.meta.url),JSON.stringify(result,null,2));
console.log(result);
