// Test-only adapter for the photo worker embedded in an offline Site HTML.
// The input catalogue and JPEGs are local. Only decoding and canvas I/O are
// adapted to Node. Projection, matching and geometry use the emitted code.
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import sharp from 'sharp';

export async function emittedWorker(path,files) {
  const html=await readFile(path,'utf8');
  const end='],{type:"text/javascript"}';
  const script=html.split('URL.createObjectURL(new Blob([').find(s=>
    s.startsWith('"')&&s.slice(0,s.indexOf(end)).includes('function compactObservation('));
  if(!script)throw Error('Worker photo introuvable');
  let returned,reads=0;
  const local=new Map();
  const self={postMessage(value){returned=structuredClone(value)}};
  vm.runInNewContext(JSON.parse(script.slice(0,script.indexOf(end))),{
    self,AbortSignal,Blob,TextDecoder,TextEncoder,URL,console,performance,
    fetch:async(url)=>{
      const file=local.get(url);
      if(!file)throw Error('Image non archivée');
      reads++;
      return new Response(await readFile(file));
    },
    createImageBitmap:async(blob,options)=>{
      const {data,info}=await sharp(Buffer.from(await blob.arrayBuffer()))
        .resize({width:options.resizeWidth}).ensureAlpha().raw().toBuffer({resolveWithObject:true});
      return {width:info.width,height:info.height,close(){},data:new Uint8ClampedArray(data.buffer,data.byteOffset,data.byteLength)};
    },
    OffscreenCanvas:class {
      getContext(){return {drawImage(bmp){this.data=bmp.data},getImageData(){return {data:this.data}}}}
    },
  },{timeout:5000});
  return {
    reads:()=>reads,
    async observe(target,surface){
      for(const v of target.views)local.set(v.url,files.get(v.id));
      returned=null;
      await self.onmessage({data:{target,surface,level:4,compact:true,robust:process.env.SITE_COMPACT==='1'}});
      if(!returned||returned.error)throw Error('Erreur du worker photo embarqué');
      return returned.observation;
    }
  };
}
