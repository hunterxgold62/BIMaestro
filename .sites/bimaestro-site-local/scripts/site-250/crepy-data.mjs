import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {writeArrayBuffer} from 'geotiff';

// Replay the original IGN inputs. Never import buildings or fitted details
// from a previous reconstruction. The capture has rasters but no point cloud.
export async function putCrepy(base,put) {
  const read=suffix=>readFile(path.join(base,'quartier','Crepy'+suffix));
  const json=async suffix=>JSON.parse(await read(suffix));
  const [{e:east,n:north,R:radius},buildings,ortho,site]=await Promise.all([
    json('.json'),json('batiment.json'),read('.jpg'),json('.site.json'),
  ]);
  const {sourceDocumentId,sharedCoordinates}=site;
  const [x,y,z]=sharedCoordinates.origin.map(v=>v*.3048);
  assert.equal(radius,75);
  assert.equal(sharedCoordinates.crs,'L93');
  assert(Math.hypot(x-east,y-north)<.01 && Number.isFinite(z));
  assert(buildings.features.length && buildings.features.every(f=>f.geometry.type==='MultiPolygon'));

  // The local viewer requires at least one triangle (viewer Y up, in feet).
  // This survey marker is below grade and does not model a project footprint.
  const marker=new Float32Array([-.05,-3,-.05, .05,-3,-.05, 0,-3,.05]);
  put('/local/model.json',{
    title:'Crépy-en-Valois',sourceOrigin:[0,0,0],
    sourceDocumentId,sharedCoordinates,positions:Buffer.from(marker.buffer).toString('base64'),
  });
  put('/local/ortho.jpg',ortho,'image/jpeg');
  put('/local/buildings.json',buildings);
  // No road vectors were captured here. The streets are visible on the ortho.
  put('/local/roads.json',{type:'FeatureCollection',numberMatched:0,features:[]});
  const width=radius*4;
  for(const layer of ['MNT','MNH']){
    const bytes=await read(layer+'.bin');
    assert.equal(bytes.length,width*width*4);
    const values=new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length));
    const tif=writeArrayBuffer(values,{
      width,height:width,ModelPixelScale:[.5,.5,0],ModelTiepoint:[0,0,0,east-radius,north+radius,0],
      GTModelTypeGeoKey:1,GTRasterTypeGeoKey:1,ProjectedCSTypeGeoKey:2154,
    });
    put('/local/'+layer+'.tif',Buffer.from(tif),'image/tiff');
    if(layer==='MNT'){
      const pixel=i=>Math.max(0,Math.min(width-1,Math.round(i*width/32-.5)));
      const elevations=Array.from({length:33*33},(_,i)=>values[pixel(i%33)+width*pixel(Math.floor(i/33))]);
      assert(elevations.every(v=>Number.isFinite(v)&&v>0&&v<200));
      put('/local/elevation.json',{elevations});
    }
  }
  put('/local/meta.json',{east,north,radius,rawWfs:buildings.features.length,
    footprints:0,modelFaces:1,noCloud:true,orthoWidth:960});
}
