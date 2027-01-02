'use strict';
// Reconstruct the camera planner's in-memory inputs from two local Site archives.
// No Revit identities, names, street images, or JPEGs are returned.
const path = require('node:path');
const fs = require('node:fs/promises');
const {gunzipSync} = require('node:zlib');
const {createRequire} = require('node:module');
const local = createRequire(path.join(__dirname, '../bimaestro-site-local/package.json'));
const ft = 0.3048;
const docs = path.resolve(__dirname, '../../Site-architecture');
const read = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const round = value => Math.round(value * 1e4) / 1e4;

async function terrain(center) {
  const {fromArrayBuffer} = local('geotiff');
  const html = await fs.readFile(path.join(docs,'Site-250m','Site-v5-Paris.html'),'utf8');
  const archive = html.match(/const data=(\{"\/local\/model\.json".*?\});\s*<\/script>/);
  if (!archive) throw Error('Archive du terrain de Paris absente.');
  const inventory = JSON.parse(archive[1]);
  const unpack = name => gunzipSync(Buffer.from(inventory['/local/'+name][1], 'base64'));
  const {east,north,radius:r} = JSON.parse(unpack('meta.json').toString('utf8'));
  if (!Number.isFinite(r) || r !== 250 || Math.hypot(east-center.east,north-center.north) > .01)
    throw Error('Repères de la maquette et du terrain incompatibles.');
  const size = r * 2;
  async function layer(name, above) {
    const b = unpack(name+'.tif');
    const tiff = await fromArrayBuffer(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));
    const image = await tiff.getImage();
    const [west,south,eastBound,northBound] = image.getBoundingBox();
    const [dx,dy] = image.getResolution();
    const width = image.getWidth();
    if (width !== size*2 || image.getHeight() !== width || dx !== .5 || dy !== -.5 ||
        Math.max(Math.abs(west-east+r),Math.abs(south-north+r),Math.abs(eastBound-east-r),Math.abs(northBound-north-r)) > .01)
      throw Error('Grille de Paris incompatible avec le cadrage attendu.');
    const pixels = await image.readRasters({interleave:true});
    const nodata = image.getGDALNoData();
    const valid = value => Number.isFinite(value) && value !== nodata && value >= -500 && value < 6000;
    // 1 m centres in NW-to-SE row order. The four 0.5 m samples have
    // equal bilinear weights at each output centre. Preserve missing data.
    const values = new Array(size*size);
    for(let i=0;i<values.length;i++) {
      const k = 2*(Math.floor(i/size)*width + i%size);
      const a=pixels[k], b=pixels[k+1], c=pixels[k+width], d=pixels[k+width+1];
      if(!valid(a)||!valid(b)||!valid(c)||!valid(d)) { values[i]=null; continue; }
      const metres = (a+b+c+d)*.25;
      values[i] = above && metres < 0 ? null : round(above ? metres : metres-center.alt);
    }
    return values;
  }
  const ground = await layer('MNT',false);
  const above = await layer('MNH',true);
  return {r,size,ground,above};
}

module.exports = async function siteData() {
  const data = await read(path.join(docs,'Halle-automatique.bimaestro-site.json'));
  const {shell} = await read(path.join(__dirname,'../campus-monovue/site.json'));
  const {origin,xAxis:[c,s],crs} = data.sharedCoordinates;
  const [X,Y,Z] = data.registration.sourceOrigin;
  const east = ft*(origin[0]+c*X-s*Y);
  const north = ft*(origin[1]+s*X+c*Y);
  const alt = ft*(origin[2]+Z);
  if (crs !== 'EPSG:2154' || Math.abs(alt-data.registration.alt) > .01 ||
      Math.abs(c*c+s*s-1) > 1e-6) throw Error('Repère du campus inconnu.');
  const grid = await terrain({east,north,alt});
  const ids = ['BATIMENT0000000241909482-0','BATIMENT0000000241909483-0',
    'BATIMENT0000000241909057-0','BATIMENT0000000356563440-0',shell.id];
  const wanted = new Set(ids);
  const xy = ([x,y])=>[round(ft*(c*(x-X)-s*(y-Y))),round(ft*(s*(x-X)+c*(y-Y)))];
  // All rings participate in visibility; only selected blocks need eave data.
  // Local XY are metres. Site takes base and height in feet, converts them once.
  const blocks = data.buildings.map(entry => {
    const b = entry.id === shell.id ? shell : entry;
    const floor = b.loops[0][0][2], base = floor-Z;
    const rings = b.loops.map(loop=>loop.map(xy));
    if (b === shell) {
      // The portal soffit in the cut shell is not its eave. Recover the host
      // wall height from Site instead of treating the lowest cut as the roof.
      return {id:b.id,rings,base,height:b.facadeEvidence.estimatedAccess.wall.height/ft};
    }
    const block = {id:b.id,rings,base,height:b.height};
    if(wanted.has(b.id) && b.envelope) {
      const unique = new Map();
      for(const point of b.envelope){
        if(point[2]<=floor+.001)continue;
        const p = [...xy(point),round(point[2]-floor)];
        unique.set(p.join(','),p);
      }
      block.envelope = [...unique.values()];
    }
    return block;
  });
  if(wanted.size !== 5 || !ids.every(id=>blocks.filter(b=>b.id===id).length===1))
    throw Error('Emprises du campus incomplètes ou ambiguës.');
  // grid.ground = metres relative to alt; groundAt must return feet.
  // grid.above = metres of height above ground; aboveAt must return metres.
  return {east,north,r:grid.r,blocks,ids,grid};
};
