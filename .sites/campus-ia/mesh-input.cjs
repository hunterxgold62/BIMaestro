'use strict';
// Reconstruct exactly the closed envelopes displayed by the Photos layer.
// Keep node-only imports and file names out of the web worker.
const fs = require('node:fs/promises');
const path = require('node:path');
const read = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const docs = file => read(path.resolve(__dirname, '../../Site-architecture',file));

function facesForAnnex(b) {
  // Same orientation and diagonal as in campus-ensemble/fit.cjs.
  if (b.envelope) return b.envelope;
  const ring = b.loops[0], faces = [];
  if (ring.length !== 4 || b.loops.length !== 1) throw Error('Annexe non reconnue');
  const area = ring.reduce((s,[x,y],i) => s+x*ring[(i+1)%4][1]-y*ring[(i+1)%4][0],0);
  const a = area>0 ? ring : ring.slice().reverse();
  const top = a.map(([x,y,z]) => [x,y,z+b.height]);
  for (let i=0;i<4;i++) {
    const k=(i+1)%4;
    faces.push(a[i],a[k],top[k],a[i],top[k],top[i]);
  }
  for (let i=1;i<3;i++) faces.push(a[0],a[i+1],a[i],top[0],top[i],top[i+1]);
  return faces;
}

async function buildInput() {
  const [base,photo,survey,gate] = await Promise.all([
    docs('Halle-automatique.bimaestro-site.json'),docs('Halle-photos.bimaestro-site.json'),
    docs('Mesures-boulevard.json'),read(path.join(__dirname,'../campus-monovue/site.json'))
  ]);
  const {origin,xAxis,crs}=base.sharedCoordinates, zOrigin=base.registration.sourceOrigin[2];
  const idList=['BATIMENT0000000241909482-0','BATIMENT0000000241909483-0',
    'BATIMENT0000000241909057-0','BATIMENT0000000356563440-0'];
  const large=photo.buildings.find(b=>b.envelopeFinishes && b.facadeEvidence?.courtCandidate);
  if (crs!=='EPSG:2154' || !large || large.id!==idList[0] ||
      JSON.stringify(base.sharedCoordinates)!==JSON.stringify(photo.sharedCoordinates))
    throw Error('Repères photos incompatibles.');
  const locked = [...new Map(survey.openings.map(({wall})=>[[wall.east,wall.north].join(),wall])).values()];
  const buildings=idList.map(id=>{
    const b=id===large.id ? large : base.buildings.find(t=>t.id===id);
    return {id,loops:b.loops,envelope:facesForAnnex(b),locked:id===large.id?locked:[]};
  });
  // This small building is an open shell with a customised through-passage.
  // Never apply cuts to its old closed envelope, which is absent from Photos.
  buildings.push({id:gate.shell.id,protected:true,loops:gate.shell.loops});
  return {shared:{origin,xAxis},zOrigin,buildings};
}
module.exports={buildInput};
