'use strict';
const {readFile,readdir,stat,writeFile}=require('node:fs/promises');
const {join,resolve}=require('node:path');
const req=require('node:module').createRequire(resolve('package.json')), sharp=req('sharp');
const j=req('jiti').createJiti(resolve('verify-campus.cjs'),{fsCache:false});
const {sampler}=j('./lib/site-lidar.ts'), {camera,render}=j('./lib/site-panorama-projection.ts');
const {districtTargets,surroundings}=j('./lib/site-street.ts');
const deps={camera,render,surroundings,...j('./lib/site-panorama-match.ts'),...j('./lib/site-panorama-edges.ts'),...j('./lib/site-panorama-bays.ts'),...j('./lib/site-panorama-fusion.ts')};
Object.assign(deps,j('./lib/site-mask.ts'),j('./lib/site-facade-arches.ts'));
const assert=require('node:assert/strict');
const {corroborate}=require('./aperture.cjs');
const {changes}=j('../quartier-ia/cut.cjs');
function sample(rise,flat=false,h=2.2){
 const rgb=new Uint8Array(400*240*3).fill(210);
 for(let i=0;i<400;i++)for(let y=0;y<240;y++){
   const x=(i+.5-200)/60,z=(239.5-y)/40;
   if(Math.abs(x)>1||z>h+rise*(flat?(1-Math.abs(x)):Math.sqrt(1-x*x)))continue;
   const k=3*(y*400+i);rgb[k]=rgb[k+1]=rgb[k+2]=35;
 }
 return rgb;
}
const img=sample(1.48),rect=sample(0),tri=sample(1.48,true),mask={width:400,height:240,pixels:new Uint8ClampedArray(400*240*4).fill(255)};
const test=(a,b)=>corroborate(deps,{buildingId:'synthetic',base:0,wall:{width:10,height:6}},[{id:'A'},{id:'B'}],[a,b],mask,[]).portals;
assert.equal(test(img,img).length,1);assert.equal(test(img,img)[0].confirmedExit,false);
assert.equal(test(img,rect).length,0);assert.equal(test(tri,tri).length,0);
const {site,geometry}=require('node:v8').deserialize(require('node:fs').readFileSync(join(__dirname,'scene.bin')));
const parts=require('./plan.cjs').split(site);
const cases=[...parts.hosts.entries()].filter(([k,v])=>k.includes('241909483-0:')&&v.wall.width>55&&v.wall.height>4);
assert(cases.length>=3);
const item=cases[1], [buildingId,e,n]=item[0].split(':');
const row=parts.original({buildingId,wall:{east:+e,north:+n},confirmed:[{...test(img,img)[0],buildingId,base:site.blocks.find(b=>b.id===buildingId).base*.3048}]});
const flat=test(sample(0,false,3.2),sample(0,false,3.23));
assert.equal(flat.length,1);assert.equal(flat[0].method,'lintel-pair');assert.equal(flat[0].confirmedExit,false);
const flatRow=parts.original({buildingId,wall:{east:+e,north:+n},confirmed:[{...flat[0],buildingId,base:row.confirmed[0].base}]});
const straight=changes(geometry,flatRow.confirmed);
assert.equal(straight.accepted.length,1);
console.log('Portail à linteau droit sur atelier',straight.accepted[0].width,straight.accepted[0].height);
const models=[],delta=changes(geometry,row.confirmed,models);
console.log('Arche synthétique sur atelier',delta.accepted.length,'coque',models.length);
assert.equal(delta.accepted.length,1);
const {siteIfc}=j('./lib/site-ifc.ts');
const ifc=siteIfc({crs:'EPSG:2154',trees:[],sharedCoordinates:geometry.shared,buildings:models},{manifest:{sourceOrigin:[0,0,0]}},true);
assert(ifc.includes('Portail probable')&&!ifc.includes('NaN'));

const {scan}=require('./scan.cjs');
const {target,shots,surface}=require('../campus-ia/control.json').lyon;
for(const k of ['heights','ground'])surface[k]=new Float32Array(Uint8Array.from(Buffer.from(surface[k],'base64')).buffer);
async function run(){
 const [q]=await scan({...deps,surroundings:()=>surface},{},[target],async c=>{
   const shot=Buffer.from(shots[target.views.indexOf(c)],'base64');
   const {data,info}=await sharp(shot).resize({width:4096}).ensureAlpha().raw().toBuffer({resolveWithObject:true});
   return {...c,width:info.width,height:info.height,pixels:new Uint8ClampedArray(data.buffer,data.byteOffset,data.byteLength)};
 });
 await writeFile(join(__dirname,'probe.json'),JSON.stringify(q,null,2));
 assert(q.confirmed.length>=15);console.log(q.confirmed.map(o=>[o.method,o.cx,o.cy,o.correlations].join(' ')).join('\n'));
}
run().catch(e=>{console.error(e);process.exitCode=1});
