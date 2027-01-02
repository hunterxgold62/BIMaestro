// Run from the local viewer copy. Offline regression only. Never fetch images.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { performance } from 'node:perf_hooks';
const here=path.dirname(fileURLToPath(import.meta.url));
const req = createRequire(path.resolve('package.json'));
const j = req('jiti').createJiti(path.resolve('offline.cjs'),{fsCache:false});
const sharp=req('sharp');
const T=req('three');
const {cameras,targets}=j('./lib/site-street.ts');
const {detectPanorama}=j('./lib/site-panorama-detect.ts');
const {makeSurvey}=j('./lib/site-architecture.ts');
const {facadeLayer}=j('./lib/site-facades.ts');

const dataRoot=process.argv[2];
if(!dataRoot)throw Error('Indique le répertoire contenant pilot12 et street8.');
const take=file=>JSON.parse(fs.readFileSync(path.join(dataRoot,file),'utf8'));
const modelFile=(prefix,what)=>take('pilot12/'+prefix+'-'+what+'.json');
const fixtures=[],stats=[];
const folder=path.resolve('node_modules/.checks');
fs.mkdirSync(folder,{recursive:true});
for(const k of ['Y','I']){
  const model=modelFile(k,'model');
  const shots=cameras(take('street8/'+k+'.json').features).filter(v=>v.instance&&fs.existsSync(path.join(dataRoot,'pilot12',v.id+'.jpg')));
  const found=targets(model,shots,undefined,{});
  const all=modelFile(k,'list');
  for(const [index,sample] of all.entries()){
    if(!sample.views.every(v=>shots.some(s=>s.id===v.id)))continue;
    const t=found.find(r=>r.buildingId===sample.buildingId && Math.hypot(r.wall.east-sample.wall.east,r.wall.north-sample.wall.north)<.01);
    if(!t)continue;
    const tag=k+'_'+index;
    const times=performance.now();
    const views=[];
    for(const v of t.views){
      const {data,info}=await sharp(path.join(dataRoot,'pilot12',v.id+'.jpg')).resize({width:4096,withoutEnlargement:true}).ensureAlpha().raw().toBuffer({resolveWithObject:true});
      views.push({...v,width:info.width,height:info.height,pixels:new Uint8ClampedArray(data)});
    }
    const s=sample.surface;
    for(const key of ['heights','ground'])s[key]=Float32Array.from(s[key],x=>x??NaN);
    const begin=performance.now();
    const result=detectPanorama(t.wall,views,s,true,true);
    const stat={tag,id:t.buildingId,photos:t.views.map(v=>v.id),decodeMs:Math.round(begin-times),analysisMs:Math.round(performance.now()-begin),message:result.message};
    stats.push(stat);
    if(!result.texture){console.log(tag,result.message);continue}
    const block=model.blocks.find(b=>b.id===t.buildingId);
    const {east,north}=model;
    const features=result.openings.filter(o=>o.confidence==='strong').map(o=>({...o,kind:'fenêtre'}));
    const survey=makeSurvey(t,result,features,4);
    if(!block.envelope?.length){console.log(tag,'Pas de coque');continue}
    const coords=Float32Array.from(block.envelope.flatMap(([x,y,z])=>[x,y,z===0?0:2+z*.3048]));
    const original=new T.BufferGeometry();
    original.setAttribute('position',new T.BufferAttribute(coords.slice(),3));
    original.computeVertexNormals();
    const stage=new T.Group();
    const foot=.3048,transform=new T.Matrix4().set(1/foot,0,0,0,0,0,1/foot,block.base-2/foot,0,-1/foot,0,0,0,0,0,1);
    original.applyMatrix4(transform);
    const layer=facadeLayer([block],[original],[{positions:coords,props:{},transform}],east,north,1/foot,0,foot,stage);
    const update=layer([survey],false);
    const approved=update.blocks[0].architecture;
    stat.geometryMs=Math.round(performance.now()-begin-stat.analysisMs);
    Object.assign(stat,{coverage:result.texture.coverage,anchored:result.texture.anchored,medianM:result.median,p90M:result.p90,observations:result.openings.length,strong:features.length,accepted:update.surveyed,photo:!!approved,stereo:approved?.elements.filter(e=>e.depthStatus==='photogrammetry').length||0});
    const reset=layer([]);
    if(reset.surveyed || reset.blocks[0].envelope!==block.envelope || stage.children.length!==1)throw Error('Original non restauré');
    console.log(tag,stat.observations,stat.strong,stat.accepted,stat.photo);
    if(!approved)continue;
    const {pixels,width,height,...meta}=result.texture;
    const png=await sharp(Buffer.from(pixels),{raw:{width,height,channels:4}}).png().toBuffer();
    fs.writeFileSync(path.join(folder,tag+'.png'),png);
    fixtures.push({tag,k,east,north,block,target:t,data:{...result,texture:{...meta,width,height},preview:undefined},png:png.toString('base64')});
  }
}
fs.writeFileSync(path.join(folder,'samples.json'),JSON.stringify(fixtures));
fs.writeFileSync(path.join(here,'Mesures.json'),JSON.stringify(stats,null,2));
if(!fixtures.length)throw Error('Aucun mur reconnu.');
