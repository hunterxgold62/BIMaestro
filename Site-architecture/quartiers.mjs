// Depuis la racine du dépôt : node Site-architecture/quartiers.mjs <dossier-work>
// Les catalogues STAC et les JPEG déjà présents remplacent les téléchargements.
// Ni listes de murs, ni pointages, ni exemples de détails ne sont lus.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { serialize, deserialize } from 'node:v8';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

const root = path.resolve(import.meta.dirname, '../.sites/bimaestro-site-local');
const req = createRequire(path.join(root, 'package.json'));
const load = req('jiti').createJiti(path.join(root, 'offline.cjs'), { fsCache: false });
const T = req('three');
const sharp = req('sharp');
const { cameras, targets, surroundings } = load('./lib/site-street.ts');
const { facadeInfo } = load('./lib/site-windows.ts');
const { sampler } = load('./lib/site-lidar.ts');
const { detectPanorama } = load('./lib/site-panorama-detect.ts');
const { observeWall, photoSurveys } = load('./lib/site-facade-photo-auto.ts');

const source = process.argv[2];
if (!source) throw Error('Indiquer le dossier local contenant pilot12, street8, urban7 et cannes10.');
const output = path.join(import.meta.dirname, 'Quartiers');
const cache = path.join(output, 'cache');
fs.mkdirSync(cache, { recursive: true });
const read = file => fs.readFileSync(path.join(source, file));
const json = file => JSON.parse(read(file));
const save = (name, value) => fs.writeFileSync(path.join(output, name + '.json'), JSON.stringify(value, null, 2));
const ft = 0.3048;
globalThis.fetch = () => { throw Error('Accès réseau désactivé pour ce contrôle'); };

// Le cache s'arrête aux observations brutes. Les critères de lecture des
// reliefs et les décisions de modélisation sont réévalués à chaque essai.
const detector = createHash('sha256').update('v1:4096:' + sharp.versions.sharp);
for (const name of fs.readdirSync(path.join(root, 'lib')).sort()) {
  if (/^site-(panorama-[a-z-]+|facade-depth|lidar|street)\.ts$/.test(name))
    detector.update(fs.readFileSync(path.join(root, 'lib', name)));
}
const jpg = v => 'pilot12/' + v.id + '.jpg';
async function decode(v) {
  const {data, info} = await sharp(read(jpg(v))).resize({width:4096})
    .ensureAlpha().raw().toBuffer({resolveWithObject:true});
  assert(Math.abs(info.width - info.height * 2) <= 4, 'Panorama incomplet');
  return {...v, width:info.width, height:info.height, pixels:new Uint8ClampedArray(data.buffer, data.byteOffset, data.length)};
}

async function district(key) {
  const south = key.startsWith('K');
  const files = (south ? 'cannes10/' : 'urban7/') + key + '-';
  const ref = json(files + 'reference.json');
  const {east, north, r, blocks} = json('pilot12/' + key + '-model.json');
  const signature = detector.copy().update(JSON.stringify([east, north, r, ref.alt, blocks]));
  async function raster(ext) {
    const bytes = read(files + ext + '.tif');
    signature.update(bytes);
    const tif = await req('geotiff').fromArrayBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const image = await tif.getImage();
    return sampler(await image.readRasters({interleave:true}), image.getWidth(), r, image.getGDALNoData());
  }
  const ground = await raster('mnt');
  const aboveAt = await raster('mnh');
  const properties = new Map(json(files + 'buildings.json').features.map(f=>[f.properties.cleabs, f.properties]));
  for (const block of blocks) {
    const props = properties.get(block.id.replace(/-\d+$/, ''));
    assert(props, 'Propriétés BD TOPO absentes pour ' + block.id);
    Object.assign(block, facadeInfo(props), {levels:props.nombre_d_etages ?? undefined});
  }
  const site = {east, north, r, blocks, alt:ref.alt, aboveAt, groundAt:(x,y)=>((ground(x,y) ?? ref.alt)-ref.alt)/ft};
  const items = json((south ? 'cannes10/' : 'street8/') + key + '.json').features;
  const shots = cameras(items).filter(v => /^[a-f0-9-]{36}$/i.test(v.id) && fs.existsSync(path.join(source, jpg(v))));
  const hashes = new Map(shots.map(v=>[v.id,createHash('sha256').update(read(jpg(v))).digest()]));
  const queue = targets(site, shots, undefined, {});
  const observations = [], attempts = [];
  console.log(key, blocks.length, 'bâtiments,', shots.length, 'panoramas locaux,', queue.length, 'murs');
  for (const [i, t] of queue.entries()) {
    // Le score de classement dépend de l'âge des photos et varie à chaque lecture.
    const h = signature.copy().update(JSON.stringify([t.wall, t.views, t.base]));
    for (const v of t.views) h.update(hashes.get(v.id));
    const digest = h.digest('hex');
    const file = path.join(cache, key + '-' + i + '.bin');
    let data;
    if (fs.existsSync(file)) {
      const buf = fs.readFileSync(file);
      if (buf.subarray(0,64).toString() === digest) data = deserialize(inflateRawSync(buf.subarray(64)));
    }
    if (!data) {
      const views = await Promise.all(t.views.map(decode));
      data = detectPanorama(t.wall, views, surroundings(site, t), true, true);
      delete data.preview;
      fs.writeFileSync(file, Buffer.concat([Buffer.from(digest), deflateRawSync(serialize(data), {level:1})]));
      console.log(key, i+1, '/', queue.length, data.openings.length, data.message);
    }
    const observation = observeWall(t, data);
    if (observation) observations.push(observation);
    attempts.push({building:t.buildingId, wall:t.wall, views:t.views.map(v=>v.id),
      status:data.status, message:data.message, openings:data.openings.length,
      coverage:data.texture?.coverage, accepted:!!observation});
  }
  const stats = {key, district:ref.site.name, blocks:blocks.length, localViews:shots.length,
    targets:queue.length, observations:observations.length};
  save(key + '-observations', {stats, shots, attempts});
  return {site, stats, observations};
}

const datasets = [];
for (const key of ['Y', 'I', 'K', 'K2']) datasets.push(await district(key));
assert(datasets.some(d=>d.observations.length), 'Aucune observation exploitable');

const {facadeLayer} = load('./lib/site-facades.ts');
const {paintBuilding} = load('./lib/site-detail.ts');
const {snapshotSite,buildExchange} = load('./lib/site-exchange.ts');

// Reconstitue les coques du cache dans le repère du moteur de façades.
// Les enveloppes stockées ont des altitudes en pieds, les emprises en mètres.
function shell(block) {
  const shape = ring => ring.map(([x,y])=>new T.Vector2(x,y));
  let g;
  if (block.envelope?.length) {
    const xyz = block.envelope.flatMap(([x,y,z])=>[x,y,z===0?0:2+z*ft]);
    g = new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(xyz,3));
    g.computeVertexNormals();
  } else {
    const outline = new T.Shape(shape(block.rings[0]));
    outline.holes = block.rings.slice(1).map(ring=>new T.Path(shape(ring)));
    g = new T.ExtrudeGeometry(outline,{depth:block.height*ft+2, bevelEnabled:false});
    g.deleteAttribute('uv');
  }
  const positions = new Float32Array(g.attributes.position.array);
  const transform = new T.Matrix4().set(1/ft,0,0,0,0,0,1/ft,block.base-2/ft,0,-1/ft,0,0,0,0,0,1);
  g.applyMatrix4(transform);
  paintBuilding(g, {});
  return {g, original:{positions, props:{}, transform}};
}

function exchangeFor(site, rows) {
  const {east,north,r,blocks} = site;
  const meshes = blocks.map(shell);
  const group = new T.Group();
  const layer = facadeLayer(blocks, meshes.map(m=>m.g), meshes.map(m=>m.original),
    east,north,1/ft,0,ft,group);
  const update = layer(rows, false);
  assert(update.neighbors, 'Assemblage des coques impossible');
  const g = new T.PlaneGeometry(2*r,2*r,64,64).rotateX(-Math.PI/2);
  const pos = g.attributes.position;
  for(let i=0;i<pos.count;i++) pos.setY(i, site.groundAt(pos.getX(i),-pos.getZ(i)));
  const terrain = new T.Mesh(g,new T.MeshLambertMaterial());
  const model = {...site,...update,a:1/ft,b:0,group,terrain};
  const manifest = {sourceOrigin:[0,0,0], sourceDocumentId:'essai-hors-projet', sharedCoordinates:{origin:[0,0,0], xAxis:[1,0,0]}};
  const snap = snapshotSite(model, manifest, {id:crypto.randomUUID(), revision:1}, r, [], true, 'L93', [], false, undefined, true);
  const exchange = buildExchange(snap);
  return {update, exchange};
}

const {estimatedFacades} = load('./lib/site-facade-estimate.ts');
const summary = [];
function counts(rows) {
  const count = {};
  for (const f of rows) {
    assert.notEqual(f.confidence, 'manual');
    count[f.kind] = (count[f.kind] ?? 0) + 1;
  }
  return count;
}
for (const {site, stats, observations} of datasets) {
  const photo = photoSurveys(site, observations, [], true);
  const rows = estimatedFacades(site, photo.rows);
  const {update, exchange} = exchangeFor(site, rows);
  const selected = exchange.buildings.filter(b=>b.facadeSolids?.length);
  const features = selected.flatMap(b=>b.facadeEvidence.elements);
  const record = {
    ...stats, photoBuildings: photo.rows.length,
    photoFeatures: counts(photo.rows.flatMap(row=>row.architecture.proof.elements)),
    proposedBuildings: rows.length,
    recessedBays: update.surveyed, exportedBuildings: exchange.buildings.length,
    detailedBuildings: selected.length, exportedFeatures: counts(features),
    exportedFromImages: counts(features.filter(f=>f.status==='photograph')),
    exportedEstimated: counts(features.filter(f=>f.status==='estimated')),
    solids: selected.reduce((n,b)=>n+b.facadeSolids.length, 0)
  };
  assert(record.solids<=12000);
  console.log(record);
  summary.push(record);
  fs.writeFileSync(path.join(output, stats.key+'.bimaestro-site.json'), JSON.stringify(exchange));
}
assert(summary.some(s=>s.solids>0), 'Aucun solide généré');
save('Analyse', summary);
