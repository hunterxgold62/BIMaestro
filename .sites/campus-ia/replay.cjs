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

const results=[], files=await cameraFiles();
for(const k of process.argv.slice(3).length?process.argv.slice(3):['Y','I','T','K','K2']){
 const {site,photos,name}=await district(k,files);
 const start=performance.now();
 global.fetch=async url=>{
   const u=new URL(url);
   if(u.origin!=='https://api.panoramax.xyz'||u.pathname!=='/api/search')throw Error('Network disabled');
   const [w,s,e,n]=u.searchParams.get('bbox').split(',').map(Number);
   return Response.json({features:photos.filter(f=>{
     const [x,y]=f.geometry.coordinates;
     return x>=w&&x<=e&&y>=s&&y<=n;
   })});
 };
 const {queue,failed,photos:eligible}=await districtTargets(site,new AbortController().signal,()=>{},{radius:site.r,courtyard:true,long:true});
 console.log(k,name,eligible,queue.length,failed);
 const rows=await scan(deps,site,queue,c=>decode(c,files),()=>{},120);
 const v=rows.flatMap(r=>r.views);
 const stats={k,name,eligible,failed,walls:rows.length,views:v.length,aligned:v.filter(o=>o.state==='aligned').length,items:v.flatMap(o=>o.items).length,confirmed:rows.flatMap(r=>r.confirmed).length,seconds:+((performance.now()-start)/1000).toFixed(2)};
 console.log(stats);
 results.push({...stats,rows});
 await writeFile(join(__dirname,'replay.json'),JSON.stringify(results,null,2));
}
}
main().catch(e=>{console.error(e);process.exitCode=1});
