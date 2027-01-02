// Optional registration comparison against the native 250 m IGN grids.
// SITE_CAMPUS_ARCHIVE points at the same local input directory as serve.mjs.
import {it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {encodeSkyline} from './compact.mjs';
import {decodeSkyline,fillSkyline} from '../../lib/site-street-skyline';
import {sampler} from '../../lib/site-lidar';
import {fromArrayBuffer} from 'geotiff';

const root=process.env.SITE_CAMPUS_ARCHIVE;
it.skipIf(!root)('continues the native IGN skyline outside the 100 m Site on every side',async()=>{
  const {east,north,datum:alt}=JSON.parse(readFileSync(join(root,'atelier-revit/Halle.bma'),'utf8').replace(/^\uFEFF/,''));
  const site={east,north,alt,r:100},base=.76;
  const source=n=>readFileSync(join(root,'court',n.replace('.tif','250.tif')));
  const bytes=await encodeSkyline(source,east,north);
  const sky=decodeSkyline(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
  const [mnt,mnh]=await Promise.all(['MNT.tif','MNH.tif'].map(async name=>{
    const b=source(name);
    const img=await (await fromArrayBuffer(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength))).getImage();
    return sampler(await img.readRasters({interleave:true}),1000,250,img.getGDALNoData());
  }));
  for(const [dx,dy] of [[85.1,19.1],[-46.2,81],[26.5,-92],[-98,7.53]]){
    const surface={east:east+dx,north:north+dy,r:100,size:200,
      ground:new Float32Array(40000).fill(NaN),heights:new Float32Array(40000).fill(NaN)};
    let missing=0,delta=0;
    for(let i=0;i<40000;i++){
      const x=dx+i%200-99.5,y=dy+99.5-Math.floor(i/200);
      if(Math.max(Math.abs(x),Math.abs(y))>100){missing++;continue}
      surface.ground[i]=mnt(x,y)-alt-base;
      if(mnh(x,y)>=0)surface.heights[i]=surface.ground[i]+mnh(x,y);
    }
    expect(missing).toBeGreaterThan(18000);
    fillSkyline(sky,surface,site,base);
    for(let i=0;i<40000;i++){
      const x=dx+i%200-99.5,y=dy+99.5-Math.floor(i/200),z=mnt(x,y)-alt-base,h=mnh(x,y);
      delta=Math.max(delta,Math.abs(surface.ground[i]-z));
      if(h>.01)delta=Math.max(delta,Math.abs(surface.heights[i]-z-h));
    }
    expect(delta).toBeLessThan(.0051);
  }
});
