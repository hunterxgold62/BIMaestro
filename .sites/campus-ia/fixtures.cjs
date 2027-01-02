'use strict';
const {readFile,readdir,stat,writeFile}=require('node:fs/promises');
const {join,resolve}=require('node:path');
const req=require('node:module').createRequire(resolve('package.json')), sharp=req('sharp');
const j=req('jiti').createJiti(resolve('verify-campus.cjs'),{fsCache:false});
const {sampler}=j('./lib/site-lidar.ts'), {camera,render}=j('./lib/site-panorama-projection.ts');
const {districtTargets,surroundings}=j('./lib/site-street.ts');
const deps={camera,render,surroundings,...j('./lib/site-panorama-match.ts'),...j('./lib/site-panorama-edges.ts'),...j('./lib/site-panorama-bays.ts'),...j('./lib/site-panorama-fusion.ts')};
const {scan}=require('./core.cjs');
const root=process.argv[2];
async function main(){
const {fromArrayBuffer}=await import(require('node:url').pathToFileURL(req.resolve('geotiff')).href);
const json=async (...parts)=>JSON.parse(await readFile(join(root,...parts),'utf8'));
async function cameraFiles(){
  const files=new Map();
  for(const folder of ['pilot12','pilot14']){
    const dir=join(root,folder);
    for(const name of await readdir(dir)){
      if(!/^[a-f0-9-]{36}\.jpg$/i.test(name))continue;
      const path=join(dir,name);
      if((await stat(path)).size<=20*1024*1024)files.set(name.slice(0,-4),path);
    }
  }
  return files;
}
async function district(k,files){
  const south=k.startsWith('K');
  const folder=south?'cannes10':'urban7';
  const ref=await json(folder,k+'-reference.json');
  const {east,north,r,blocks}=await json('pilot12',k+'-model.json');
  if(Math.hypot(east-ref.x,north-ref.y)>.01)throw Error('Repère incorrect');
  const imagery=await json(south?folder:'street8',k+'.json');
  const photos=imagery.features.filter(f=>files.has(f.id));
  const raster=async name=>{
    const b=await readFile(join(root,folder,k+'-'+name+'.tif'));
    const img=await (await fromArrayBuffer(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength))).getImage();
    return sampler(await img.readRasters({interleave:true}),img.getWidth(),r,img.getGDALNoData());
  };
  const [ground,aboveAt]=await Promise.all(['mnt','mnh'].map(raster));
  const site={east,north,r,blocks,aboveAt,groundAt:(x,y)=>((ground(x,y)??NaN)-ref.alt)/.3048};
  return {site,photos,name:ref.site.name};
}
async function decode(camera,files){
  const {data,info}=await sharp(files.get(camera.id)).resize({width:4096}).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  if(Math.abs(info.width-2*info.height)>4)throw Error('Non-spherical image');
  return {...camera,width:info.width,height:info.height,pixels:new Uint8ClampedArray(data.buffer,data.byteOffset,data.byteLength)};
}

const rootFile=resolve(__dirname,'control.json');
const files=await cameraFiles();
const {site,photos}=await district('Y',files);
const {target, png}=JSON.parse(await readFile('node_modules/.checks/samples.json','utf8')).find(f=>f.tag==='Y_1');
const ref=JSON.parse(await readFile('../../Site-architecture/pointages.json','utf8')).Y_1;
const surface=surroundings(site,target);
for(const k of ['heights','ground'])surface[k]=Buffer.from(surface[k].buffer).toString('base64');
const shots=[];
for(const v of target.views)shots.push((await readFile(files.get(v.id))).toString('base64'));
const gate=JSON.parse(await readFile('../campus-monovue/controle.json','utf8')).analysis;
const gateWall=JSON.parse(await readFile('../campus-monovue/site.json','utf8')).shell.facadeEvidence.estimatedAccess.wall;
const comparison=[...gate.upper.map(u=>u.pixels),...gate.lower].map(([l,r,t,b])=>[l,t,r,b]);
const photo=(await readFile(process.argv[3])).toString('base64');
const lyon={image:png,reference:ref.points.filter(t=>t[0]==='fenêtre').map(t=>t.slice(1)),target,shots,surface};
const paris={image:photo,width:gateWall.width,reference:comparison};
await writeFile(rootFile,JSON.stringify({lyon,paris}));
console.log('Pack de tests locaux prêt');
}
main().catch(e=>{console.error(e);process.exitCode=1});
