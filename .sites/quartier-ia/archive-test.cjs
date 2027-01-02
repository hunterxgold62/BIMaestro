'use strict';
// Re-run the exact browser worker against a local pair. No network or labels.
// Use the original local control surface centred on the measured facade.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const assert=require('node:assert/strict');
const req=require('node:module').createRequire(path.resolve('package.json')),sharp=req('sharp');
const file=f=>path.join(__dirname,f);
const page=fs.readFileSync(file('Quartier-250m.html'),'utf8');
const code=page.split('id="ai-code">')[1].split('</script>')[0];
async function main(){
 const {target,shots,surface:g,geometry=require('../campus-ia/witness.json')}=require('../campus-ia/control.json').lyon;
 const rows=[],assets=require(path.resolve(process.argv[2],'street8','Y.json')).features.filter(f=>target.views.some(v=>v.id===f.id));
 const {east,north}=g,ids=[target.buildingId],blocks=require(path.resolve(process.argv[2],'pilot12','Y-model.json'));
 const array=k=>new Float32Array(Uint8Array.from(Buffer.from(g[k],'base64')).buffer);
 const floor=array('ground'),height=array('heights');
 const grid={r:g.r,size:g.size,ground:Array.from(floor,t=>t+target.base),above:Array.from(height,(t,i)=>t-floor[i])};
 const site={east,north,r:250,ids,grid,blocks:blocks.blocks.map(b=>{
   const convert=([x,y,...rest])=>[x+blocks.east-east,y+blocks.north-north,...rest];
   return {...b,rings:b.rings.map(l=>l.map(convert)),envelope:b.envelope?.map(convert)};
 })};
 geometry.sourceOrigin=[0,0,0];
 const input={site,geometry,summary:{campusIds:ids}};
 const events=[],urls=new Map(target.views.map((v,i)=>[v.url,shots[i]]));
 const env={console,URL,Blob,Response,AbortSignal,AbortController,DOMException,atob,TextDecoder,TextEncoder,performance,setTimeout,clearTimeout,crypto:globalThis.crypto,
  self:{postMessage:x=>{events.push(x);if(x.step==='wall')rows.push(x.row)}},
  fetch:async u=>{
    if(urls.has(u))return new Response(Buffer.from(urls.get(u),'base64'),{headers:{'Content-Type':'image/jpeg'}});
    if(!u.startsWith('https://api.panoramax.xyz/api/search?bbox='))throw Error('Network disabled');
    const [w,s,e,n]=new URL(u).searchParams.get('bbox').split(',').map(Number);
    return Response.json({features:assets.filter(v=>{const [x,y]=v.geometry.coordinates;return x>=w&&x<=e&&y>=s&&y<=n})});
  },
  createImageBitmap:async (blob,opt)=>{
    const source=sharp(Buffer.from(await blob.arrayBuffer()));
    if(opt?.resizeWidth)source.resize({width:opt.resizeWidth});
    const {info,data}=await source.ensureAlpha().raw().toBuffer({resolveWithObject:true});
    return {width:info.width,height:info.height,data:new Uint8ClampedArray(data),close(){}};
  },
  OffscreenCanvas:class{getContext(){return {drawImage(pic){this.pic=pic},getImageData(){return this.pic}}}}
 };
 Object.assign(env,{Math,Uint8ClampedArray,Uint8Array,Int32Array,Float64Array,Float32Array,Number,ArrayBuffer,Map,Set});
 const context=vm.createContext(env,{codeGeneration:{strings:false,wasm:false}});
 new vm.Script(code).runInContext(context);
 await env.self.onmessage({data:{task:'start',input}});
 const plan=events.find(m=>m.step==='plan');
 const current=events.filter(m=>m.step==='delta').at(-1);
 console.log('Rejeu 2 JPEG',plan,events.filter(m=>m.step==='error'),rows.map(r=>[r.views.map(v=>v.state),r.pairs[0]?.reason,r.confirmed.length]));
 assert(current?.delta.accepted.length>=12);
 await env.self.onmessage({data:{task:'ifc'}});
 const ifc=events.at(-1);
 if(ifc.step==='error')throw Error(ifc.message);
 const proxies=(ifc.text.match(/IFCBUILDINGELEMENTPROXY/g)||[]).length;
 assert.equal(proxies,current.delta.accepted.length+1);
 console.log('Découpes et export',current.delta.accepted.length,proxies,'proxies IFC');
}
main().catch(e=>{console.error(e.message.slice(0,200),e.stack?.split('\n').slice(-5));process.exitCode=1});