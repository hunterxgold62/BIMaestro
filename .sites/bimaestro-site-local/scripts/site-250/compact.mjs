// Assemble the native 100 m survey. Keep all edge building footprints
// from the original IGN request, without importing fitted geometry.
import assert from 'node:assert/strict';
import {fromArrayBuffer} from 'geotiff';

// The detector compares the camera horizon with up to 95 m of skyline.
// Retain the half-metre cells behind the site boundary for registration only.
// serve.mjs gzip-compresses all /local/ entries, including this pair of planes.
export async function encodeSkyline(body,east,north){
  const radius=200,side=4*radius,count=side*side;
  const layers=[];
  for(const name of ['MNT.tif','MNH.tif']){
    const bytes=body(name);
    const img=await (await fromArrayBuffer(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length))).getImage();
    assert.equal(img.getWidth(),1000);
    assert.equal(img.getHeight(),1000);
    const [x0,y0,x1,y1]=img.getBoundingBox();
    assert(Math.max(Math.abs(x0-east+250),Math.abs(y0-north+250),Math.abs(x1-east-250),Math.abs(y1-north-250))<.01);
    const start=(img.getWidth()-side)/2;
    const values=await img.readRasters({interleave:true,window:[start,start,start+side,start+side]});
    assert(values instanceof Float32Array&&values.length===count);
    const missing=img.getGDALNoData();
    if(missing!=null)for(let i=0;i<count;i++)if(values[i]===missing)values[i]=NaN;
    layers.push(values);
  }
  const [ground,above]=layers;
  let low=Infinity;
  for(const z of ground)if(Number.isFinite(z)&&z>=-500&&z<6000)low=Math.min(low,z);
  assert(Number.isFinite(low));
  const origin=Math.floor(low)-5;
  const result=Buffer.alloc(32+4*count);
  result.write('SKY1',0,'ascii');
  result.writeUInt32LE(side,4);
  result.writeDoubleLE(east,8);
  result.writeDoubleLE(north,16);
  result.writeDoubleLE(origin,24);
  const cm=z=>{
    const value=Math.round((z-origin)*100);
    return value>=0&&value<65535?value:65535;
  };
  for(let i=0;i<count;i++){
    const z=ground[i],a=above[i];
    const terrain=cm(z);
    result.writeUInt16LE(terrain,32+2*i);
    result.writeUInt16LE(terrain===65535||a< -5||a>600?65535:cm(z+a),32+2*(count+i));
  }
  return result;
}

export async function compactCampus(files,put,read,data){
  const body=name=>files.get('/local/'+name).body;
  const meta=JSON.parse(body('meta.json'));
  const {east,north}=meta,r=100,width=4*r;
  const model=JSON.parse(body('model.json'));
  const native=data('sheds/Halle-1.bimaestro-site.json');
  assert.equal(native.sourceDocumentId,model.sourceDocumentId);
  assert.deepEqual(native.sharedCoordinates,model.sharedCoordinates);
  assert.equal(native.orthophoto.width*.3048,2*r);
  put('/local/ortho.jpg',Buffer.from(native.orthophoto.jpeg,'base64'),'image/jpeg');
  const buildings=data('attached/bat.json');
  assert.equal(buildings.features.length,57);
  put('/local/buildings.json',buildings);
  const roads=JSON.parse(body('roads.json')).features.filter(({geometry:g})=>{
    const xs=g.coordinates.map(p=>p[0]),ys=g.coordinates.map(p=>p[1]);
    return Math.max(...xs)>=east-r&&Math.min(...xs)<=east+r&&
      Math.max(...ys)>=north-r&&Math.min(...ys)<=north+r;
  });
  put('/local/roads.json',{type:'FeatureCollection',features:roads,numberMatched:roads.length});
  const counts={};
  for(const name of ['ground','roofs','trees']){
    const bytes=body(name+'.bin'),stride=name==='trees'?4:3;
    const a=new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length));
    assert.equal(a.length%stride,0);
    let length=0;
    for(let i=0;i<a.length;i+=stride){
      if(Math.max(Math.abs(a[i]),Math.abs(a[i+1]))>r)continue;
      for(let j=0;j<stride;j++)a[length++]=a[i+j];
    }
    counts[name]=length/stride;
    put('/local/'+name+'.bin',Buffer.from(a.buffer,0,length*4),'application/octet-stream');
  }
  put('/local/skyline.bin',await encodeSkyline(body,east,north),'application/octet-stream');
  for(const layer of ['MNT','MNH']){
    const bytes=read('sheds/'+layer+'.tif');
    const img=await (await fromArrayBuffer(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length))).getImage();
    assert.equal(img.getWidth(),width);
    assert.equal(img.getHeight(),width);
    const [x0,y0,x1,y1]=img.getBoundingBox();
    assert(Math.max(Math.abs(x0-east+r),Math.abs(y0-north+r),Math.abs(x1-east-r),Math.abs(y1-north-r))<.01);
    put('/local/'+layer+'.tif',bytes,'image/tiff');
    if(layer==='MNT'){
      const data=await img.readRasters({interleave:true});
      const pixel=i=>Math.max(0,Math.min(width-1,Math.round(i*width/32-.5)));
      const elevations=Array.from({length:1089},(_,i)=>data[pixel(i%33)+pixel(Math.floor(i/33))*width]);
      assert(elevations.every(z=>z>0&&z<200));
      put('/local/elevation.json',{elevations});
    }
  }
  put('/local/meta.json',{east,north,radius:r,rawWfs:buildings.features.length,footprints:0,
    modelFaces:meta.modelFaces,counts,fixedRadius:true,skyline:true});
}
