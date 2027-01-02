// Local-only launcher. The model endpoint contains the Revit triangles and
// the original survey transform. All site geometry is recomputed in the client.
import {createServer} from 'node:http';
import {gzipSync} from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import {build} from 'vite';
import tailwind from '@tailwindcss/postcss';
import {makeModel} from '../atelier-preview.mjs';
import assert from 'node:assert/strict';
const here=import.meta.dirname, root=path.resolve(here,'../..');
const base=path.resolve(process.argv[2]), port=Number(process.argv[3])||3047;
const origin='http://127.0.0.1:'+port;
const shared=process.argv[3]==='--reader';
// serve.mjs <archive> <port> --normal <paris|crepy> runs the web viewer.
// serve.mjs <archive> --normal <output.html> <paris|crepy> builds a portable copy.
// --long is a separate, explicitly requested local test. Existing viewers
// retain their previous opt-in and never inherit the extended budget.
const long=process.argv[3]==='--long';
const normal=long||process.argv[3]==='--normal'||process.argv[4]==='--normal';
if(normal)assert(['crepy','paris'].includes(process.argv[5]));
const crepy=normal&&process.argv[5]==='crepy';
const compact=process.argv[6]==='--100m';
if(compact)assert(long&&!crepy,'100 m is a separate Paris preview');
const portable=long||process.argv[3]==='--portable'||shared||process.argv[3]==='--normal';
const publicSources=' https://data.geopf.fr https://api.panoramax.xyz https://panoramax.ign.fr https://panoramax.openstreetmap.fr https://panoramax-storage-public-fast.s3.gra.perf.cloud.ovh.net';
const files=new Map();
function put(name,body,type='application/json'){
  files.set(name,{body:Buffer.isBuffer(body)?body:Buffer.from(typeof body==='string'?body:JSON.stringify(body)),type});
}
if(crepy){
  const {putCrepy}=await import('./crepy-data.mjs');
  await putCrepy(base,put);
}else if(!shared){
const local=rel=>path.join(base,rel);
const read=name=>fs.readFileSync(local(name));
const data=name=>JSON.parse(read(name).toString().replace(/^\uFEFF/,''));
const file=local('atelier-revit/Halle.bma');
const model=JSON.parse(makeModel(file));
const {buildings,east,north,radius,datum,roads}=data('atelier-revit/Halle.bma');
const {sourceDocumentId,sharedCoordinates,orthophoto}=data('detailCampus/Halle-1.bimaestro-site.json');
assert.equal(sourceDocumentId,model.sourceDocumentId);
assert.equal(radius,250);
const {origin:anchor,xAxis:[c,s]}=sharedCoordinates,[x,y,z]=model.sourceOrigin;
assert(Math.hypot((anchor[0]+c*x-s*y)*.3048-east,(anchor[1]+s*x+c*y)*.3048-north,(anchor[2]+z)*.3048-datum)<.02);
put('/local/model.json',{...model,sharedCoordinates});
put('/local/ortho.jpg',Buffer.from(orthophoto.jpeg,'base64'),'image/jpeg');
const world=([dx,dz])=>[east+dx,north-dz];
const collection=features=>({type:'FeatureCollection',numberMatched:features.length,features});
// Where available prefer the original WFS. Outside it, reuse footprint,
// use, levels and heights only. No fitted roofs, details or window positions.
const wfs=data('attached/bat.json').features;
const ids=new Set(wfs.map(f=>f.properties.cleabs));
const footprints=buildings.filter(b=>b.id.startsWith('BATIMENT')&&!ids.has(b.id.replace(/-\d+(-part-\d+)?$/,''))).map(b=>({
  type:'Feature',properties:{cleabs:b.id.replace(/-0$/,''),hauteur:b.height,
    altitude_minimale_sol:b.base+datum,nombre_d_etages:b.levels,nature:b.nature,usage_1:b.usage},
  geometry:{type:'MultiPolygon',coordinates:[b.rings.map(r=>r.map(world))]},
}));
const features=collection(wfs.concat(footprints));
assert(features.features.every(f=>!f.envelope&&!f.facadeEvidence&&!f.facadeSolids));
put('/local/buildings.json',features);
put('/local/roads.json',collection(roads.map(r=>({type:'Feature',geometry:{type:'LineString',coordinates:r.path.map(world)},
  properties:{largeur_de_chaussee:r.width,nature:'Route',etat_de_l_objet:'En service'}}))));
for(const n of ['roofs','ground','trees'])put('/local/'+n+'.bin',read('detailCampus/'+n+'.bin'),'application/octet-stream');
for(const n of ['MNT','MNH'])put('/local/'+n+'.tif',read('court/'+n+'250.tif'),'image/tiff');
// The low resolution first frame normally uses the IGN elevation service.
// Here its 33 x 33 samples are drawn from the archived terrain raster.
const mnt=files.get('/local/MNT.tif').body;
assert.equal(mnt.length,4000513);
const pix=i=>Math.max(0,Math.min(999,Math.round(i*1000/32-.5)));
const elevations=Array.from({length:1089},(_,i)=>mnt.readFloatLE(513+4*(pix(i%33)+1000*pix(Math.floor(i/33)))));
assert(elevations.every(v=>v>0&&v<200));
put('/local/elevation.json',{elevations});
put('/local/meta.json',{east,north,radius,rawWfs:wfs.length,footprints:footprints.length,modelFaces:Buffer.from(model.positions,'base64').length/36});
if(compact)await (await import('./compact.mjs')).compactCampus(files,put,read,data);
// Optional local, explicitly supplied CityJSON tile. No public model lookup
// and no automatic packaging of neighbouring files.
if(compact&&process.argv[7]==='--cityjson'){
  const tile=path.resolve(process.argv[8]);
  const stat=fs.statSync(tile);
  assert(stat.isFile()&&stat.size<=16*1024*1024,'CityJSON limité à 16 Mio');
  const source=JSON.parse(fs.readFileSync(tile,'utf8').replace(/^\uFEFF/,''));
  assert(source.type==='CityJSON','Fichier CityJSON attendu');
  put('/local/city.json',{source,name:path.basename(tile)});
}
console.log('Modèle et fonds locaux',files.get('/local/meta.json').body.toString());
}
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.wasm':'application/wasm','.jpg':'image/jpeg','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2'};
const result=await build({configFile:false,root,publicDir:false,logLevel:'error',
  resolve:{alias:[{find:'@',replacement:root},{find:/^buffer$/,replacement:'buffer/'}]},
  plugins:[{name:'offline-ign',enforce:'pre',load(id){
    if(normal&&id.replaceAll('\\','/').endsWith('/scripts/site-250/start.jsx'))return fs.readFileSync(path.join(here,'normal.jsx'),'utf8');
    if(!shared&&id.replaceAll('\\','/').endsWith('/lib/site-cache.ts'))return "export * from '../scripts/site-250/archive.js'";
  },transform(code,id){
    if(!portable&&!normal)return;
    // Restrict the standalone build to the embedded data and file protocol.
    // The local HTTP app and the regular viewer retain their original guards.
    const name=id.replaceAll('\\','/');
    if(shared){
      // The separate reader uses normal permissions and validation. Its input
      // stays in memory. Never include a share token in the file or URL.
      if(name.endsWith('/lib/share-navigation.ts')||name.endsWith('/lib/mep-api.ts')){
        code=code.replaceAll('shareToken(window.location.hash)','shareToken(window.siteReaderHash || "")');
        if(name.endsWith('/lib/mep-api.ts')){
          assert(code.includes('const response = await fetch(localPreviewEnabled()'));
          assert(code.includes('if (!localPreviewEnabled()) return resolved;'));
          return code.replace('const response = await fetch(localPreviewEnabled()',
            'if(!["resolve","tile","state"].includes(body.action))throw Error("Lecture seule"); const response = await fetch(localPreviewEnabled()')
            .replace('if (!localPreviewEnabled()) return resolved;', 'if (!localPreviewEnabled()) return {...resolved,role:"viewer"};');
        }
        return code;
      }
      if(name.endsWith('/components/mep-viewer.tsx')){
        assert(code.includes('if(viewerPackage?.preview&&observeSite)'));
        return code.replace('if(viewerPackage?.preview&&observeSite){','if(viewerPackage&&observeSite){')
          .replace('return subscribeToScenario(resolved,','if(observeSite)return; return subscribeToScenario(resolved,');
      }
      return;
    }
    if(normal&&name.endsWith('/components/site-context.tsx')){
      assert(code.includes('progressiveSite(manifest,query.crs,query.r'));
      return code.replace('progressiveSite(manifest,query.crs,query.r','window.siteRequestRadius=query.r; progressiveSite(manifest,query.crs,query.r')
        .replace('const [radius,setRadius]=useState(250);','const [radius,setRadius]=useState(window.siteRadius);')
        .replace('[100,250,500,1000,2000]',compact?'[100]':crepy?'[75,100,250,500,1000,2000]':'[100,250,500,1000,2000]');
    }
    if(name.endsWith('/components/mep-viewer.tsx')){
      if(!portable)return code;
      return code.replace("location.hostname === '127.0.0.1' && location.hash === '#/atelier-local'","location.protocol === 'file:' && !!window.siteArchive");
    }
    if(!portable)return;
    if(name.endsWith('/lib/site-local-preview.ts'))return code
      .replace("location.hostname !== '127.0.0.1'","location.protocol !== 'file:' || !window.siteArchive")
      .replace("new URLSearchParams(location.search).get('archives-site')==='1'","true")
      .replace('await fetch(replay?', 'await window.siteArchive(replay?');
    if(name.endsWith('/scripts/site-250/archive.js'))return code.replace("=>fetch('/local/'", "=>window.siteArchive('/local/'");
  }}],
  define:{'process.env.NODE_ENV':'"development"',__SITE_FILE__:JSON.stringify(portable),__SITE_READER__:JSON.stringify(shared),__SITE_LONG__:JSON.stringify(long),__SITE_COMPACT__:JSON.stringify(compact)},
  css:{postcss:{plugins:[tailwind()]}},
  worker:{format:portable?'iife':'es',rollupOptions:{output:{codeSplitting:!portable}}},
  build:{write:false,target:'es2022',assetsInlineLimit:portable?1000000:4096,minify:false,rollupOptions:{input:path.join(here,'index.html'),output:{codeSplitting:!portable}}}});
for(const {output} of [result].flat())for(const item of output){
  const name='/'+item.fileName;
  put(name,item.type==='chunk'?item.code:Buffer.from(item.source),mime[path.extname(name)]||'application/octet-stream');
}
const page=files.get('/scripts/site-250/index.html');
assert(page);
if(normal){
  const place=crepy?'Crépy-en-Valois':'Paris · Arts et Métiers';
  const edition=compact?'Site v8 · 100 m':long?'Site v5 · Analyse longue':'Site v3';
  page.body=Buffer.from(page.body.toString()
    .replace('BIMaestro · Site 250 m · Arts et Métiers',edition+' · '+place+' · BIMaestro')
    .replace('<body>','<body><output id="local-start" role="status" style="position:fixed;left:16px;bottom:16px;z-index:90;padding:10px 14px;background:white;color:#173c31;border-radius:8px;font:14px/1.5 system-ui">'+edition+' · '+place+' · Ouverture…</output>'));
}
if(portable){
  const entries={};
  for(const [name,{body,type}] of files)if(name.startsWith('/local/'))entries[name]=[type,gzipSync(body).toString('base64')];
  const html=page.body.toString().replace('Arts et Métiers',shared?'Lecture du partage':'Arts et Métiers'), css=files.get(html.match(/stylesheet"[^>]*href="([^"]+)/)[1]).body.toString();
  const js=files.get(html.match(/module"[^>]*src="([^"]+)/)[1]).body.toString()
    .replace(/"(\/assets\/[\w.-]+\.worker-[\w-]+\.js)"/g,(_,name)=>{
      const source=files.get(name).body.toString();
      return 'URL.createObjectURL(new Blob(['+JSON.stringify(source)+'],{type:"text/javascript"}))';
    })
    .replace(/(new Worker\(new URL\(\s*\/\* @vite-ignore \*\/\s*URL.createObjectURL\(new Blob\(\[.*\n\s*"" \+ import.meta.url\s*\), \{ type: )"module"/g,'$1"classic"');
  assert(!js.includes('"/assets/mep-prepare.worker-'));
  if(normal){
    const declaration=js.indexOf('const previewHost = siteHost.current');
    assert(declaration>=0&&declaration<js.indexOf('previewHost.streetOptIn')&&!js.includes('live.streetOptIn'),
      'Le branchement du visualiseur de Site est invalide');
  }
  const allowedOrigins = shared ? (process.env.SITE_READER_ORIGINS || '').split(/\s+/).filter(Boolean).map(value => {
    const url = new URL(value);
    if(url.protocol!=='https:' || url.origin!==value) throw Error('Origine HTTPS invalide');
    return ' '+url.origin;
  }).join('') : '';
  const hosts=allowedOrigins+
    (shared||normal?publicSources:'');
  const head='<meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; connect-src blob: data:'+hosts+'; img-src blob: data:; script-src \'unsafe-inline\' \'wasm-unsafe-eval\'; style-src \'unsafe-inline\'; font-src data:; worker-src blob:; form-action \'none\'">';
  const loader=shared?'':`<script>
    const fail=e=>{const box=document.getElementById('issue');box.hidden=false;box.textContent=String(e?.stack||e).slice(0,480)};
    addEventListener('error',e=>fail(e.error||e.message));
    addEventListener('unhandledrejection',e=>fail(e.reason));
    window.siteArchive=async(name,{signal}={})=>{
      signal?.throwIfAborted();
      const rec=data[name];
      if(!rec)return new Response(null,{status:404});
      const bytes=Uint8Array.fromBase64?Uint8Array.fromBase64(rec[1]):Uint8Array.from(atob(rec[1]),s=>s.charCodeAt(0));
      const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      return new Response(stream,{headers:{'Content-Type':rec[0]}});
    };
    const data=${JSON.stringify(entries)};
  </script>`;
  const output=html.replace(/<script type="module"[^>]*><\/script>/,()=>head)
    .replace(/<link rel="stylesheet"[^>]*>/,()=>'<style>'+css+'</style>')
    .replace('</body>',()=>'<output hidden id="issue" style="position:fixed;bottom:15px;left:15px;max-width:70vw;background:#fff0eb;color:#761700;z-index:500;white-space:pre-wrap"></output>'+loader+'<script type="module">'+js.replace(/<\/script/gi,'<\\/script')+'</script></body>');
  const dest=path.resolve(process.argv[4]);
  assert(dest.endsWith('.html'));
  fs.writeFileSync(dest,output);
  console.log(dest,fs.statSync(dest).size);
  process.exit(0);
}
const server=createServer((req,res)=>{
  const url=new URL(req.url,origin);
  const deny=()=>{res.writeHead(404);res.end()};
  if(req.headers.host!=='127.0.0.1:'+port||req.method!=='GET'||req.headers.origin&&req.headers.origin!==origin||
     (req.headers['sec-fetch-site']==='cross-site'&&req.headers['sec-fetch-mode']!=='navigate'))return deny();
  const entry=url.pathname==='/'?page:files.get(url.pathname);
  if(!entry)return deny();
  res.writeHead(200,{'Content-Type':entry.type,'Content-Length':entry.body.length,'Cache-Control':'no-store',
    'Cross-Origin-Resource-Policy':'same-origin','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
    'Content-Security-Policy':"default-src 'self'; connect-src 'self' blob: data:"+(normal?publicSources:"")+"; img-src 'self' blob: data:; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; worker-src 'self' blob:; frame-ancestors 'none'; form-action 'none'"});
  res.end(entry.body);
});
server.listen(port,'127.0.0.1',()=>console.log('Prêt',origin+'/?archives-site=1#/atelier-local'));
if(normal){
  // Session-only, in-memory assets. Retire unattended preview servers.
  const idle=()=>server.close();
  const timeout=setTimeout(idle,2*60*60*1000).unref();
  server.on('request',()=>timeout.refresh());
}
