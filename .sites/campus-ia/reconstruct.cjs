'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const req=require('node:module').createRequire(path.resolve('package.json'));
const file=f=>path.join(__dirname,f);
const ft=.3048;
function geometry(site,ids){
  const blocks=site.blocks.filter(b=>ids.includes(b.id)&&b.envelope);
  return {zOrigin:0,shared:{origin:[site.east/ft,site.north/ft,0],xAxis:[1,0]},
    buildings:blocks.map(b=>({
      id:b.id,locked:[],
      loops:b.rings.map(loop=>{
        const ring=loop[0].join()===loop.at(-1).join()?loop.slice(0,-1):loop;
        return ring.map(([x,y])=>[x/ft,y/ft,b.base]);
      }),
      envelope:b.envelope.map(([x,y,z])=>[x/ft,y/ft,b.base+z])
    }))};
}
function compose(geometry,delta){
  const omit=new Set(delta.remove),wall=[],roof=[];
  for(const b of geometry.buildings){
    for(let i=0;i<b.envelope.length;i+=3){
      const t=b.envelope.slice(i,i+3);
      const points=t.flatMap(([x,y,z])=>[-ft*x,ft*z,ft*y]);
      if(omit.delete(Float32Array.from(points).join(',')))continue;
      const isTop=t.every(p=>p[2]>b.loops[0][0][2]+.01);
      (isTop?roof:wall).push(...points);
    }
  }
  if(omit.size)throw Error('Triangle introuvable');
  return {parts:[['cbc2b1',wall],['6b757d',roof],...delta.add]};
}
async function run(){
 const {outputFiles}=req('esbuild').buildSync({entryPoints:[file('mesh-update.cjs')],platform:'browser',format:'iife',globalName:'meshIA',minify:true,bundle:true,write:false});
 const ctx=vm.createContext({console},{codeGeneration:{strings:false,wasm:false}});
 new vm.Script(outputFiles[0].text).runInContext(ctx);
 const {changes}=ctx.meshIA;
 const results=require('./replay.json');
 const {render}=await import('../../Site-architecture/rendu.mjs');
 const audit=[];
 for(const test of results.filter(test=>test.confirmed)){
    const site=JSON.parse(fs.readFileSync(path.join(process.argv[2],'pilot12',test.k+'-model.json'),'utf8'));
    const candidates=test.rows.flatMap(t=>t.confirmed);
    const input=geometry(site,candidates.map(t=>t.buildingId));
    const delta=changes(input,candidates);
    const count=new Set(delta.accepted.map(o=>o.buildingId)).size;
    const model=compose(input,delta);
    console.log(test.k,input.buildings.length,count,delta.accepted.length,candidates.length);
    audit.push({k:test.k,hostCount:count,candidates:candidates.length,accepted:delta.accepted.length,triangles:model.parts.reduce((n,[,v])=>n+v.length/9,0)});
    if(test.k!=='Y')continue;
    const example=JSON.parse(fs.readFileSync('node_modules/.checks/samples.json','utf8')).find(f=>f.tag==='Y_1').target;
    const {wall:w,base}=example;
    const block=geometry(site,[example.buildingId]),bays=candidates.filter(t=>t.buildingId===example.buildingId);
    fs.writeFileSync(file('witness.json'),JSON.stringify(block));
    const one=changes(block,bays);
    console.log('Benchmark',one.accepted.length,bays.length);
    if(!one.accepted.length)continue;
    const shot={target:[-(w.east-site.east),base+w.height*.53,w.north-site.north],span:w.height*1.29,dir:[-w.uy+w.ux*.36,.16,-w.ux+w.uy*.36],ratio:.72,renderWidth:1340,outputWidth:740};
    await render(compose(block,one),shot,file('Lyon-IA.png'));
 }
 fs.writeFileSync(file('geometry-check.json'),JSON.stringify(audit,null,2));
}
module.exports={geometry};
if(require.main===module)run().catch(e=>{console.error(e.message,String(e.stack).slice(-600));process.exitCode=1});