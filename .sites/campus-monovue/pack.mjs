import fs from 'node:fs/promises';
import path from 'node:path';
import {gunzipSync} from 'node:zlib';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {model} from './model.cjs';
const dir=import.meta.dirname;
const read=async n=>fs.readFile(path.join(dir,n),'utf8');
const site=JSON.parse(await read('site.json')),run=JSON.parse(await read('controle.json'));
const study=model(site,run.analysis);
study.depth=run.access.distance;
const html=await read('../../Site-architecture/Site-250m/Site-v8-Paris-100m.html');
const inventory=JSON.parse(html.match(/const data=(\{"\/local\/model\.json".*?\});\s*<\/script>/)[1]);
const {sourceOrigin}=JSON.parse(gunzipSync(Buffer.from(inventory['/local/model.json'][1],'base64')));
const b64=async name=>'data:image/png;base64,'+(await fs.readFile(path.join(dir,name))).toString('base64');
const after=await b64('Apres.png'),before=await b64('Avant.png');
const panel=(await read('panel.html')).replace('@@after@@',after);
const fallback=`<script>{
  const get=id=>document.getElementById(id);
  const proof=get('proof9'), after=proof.src;
  get('static8').onclick=()=>proof.src='${before}';
  get('static9').onclick=()=>proof.src=after;
  get('dismiss9').onclick=()=>get('wait9').hidden=true;
  const report=()=>{if(!get('wait9').hidden)get('progress9').textContent='3D indisponible · Les deux rendus fixes restent consultables.'};
  window.addEventListener('error',report);window.addEventListener('unhandledrejection',report);
}</script>`;
async function wrap(file){
  const js=(await read(file)).replace("const {randomUUID} = require('node:crypto');","const randomUUID=()=>crypto.randomUUID();");
  assert(!js.includes('</script>'));
  return '(()=>{const module={exports:{}};\n'+js+'\nreturn module.exports;})()';
}
const init=`
const mv9Receive=(()=>{
  ${await read('live.js')}
  const sceneT={Vector3,Matrix4,Group,BufferGeometry,BufferAttribute,Mesh,MeshLambertMaterial,DoubleSide:2,InstancedMesh,BoxGeometry,Color};
  return campusApp(sceneT,${JSON.stringify({shell:site.shell})},${JSON.stringify(study)},${JSON.stringify(sourceOrigin)},
    ${await wrap('detector.cjs')}.analyse,${await wrap('model.cjs')}.model,${await wrap('scene.cjs')}.attachWing,${await wrap('ifc.cjs')});
})();
`;
let page=html.replace(/connect-src [^;]*;/,'connect-src blob: data:;').replaceAll('Site v8 · 100 m','Site · Essai monovue · 100 m');
function patch(marker,code){
  assert.equal(page.split(marker).length,2,marker);
  page=page.replace(marker,()=>code);
}
patch('<body><output id="local-start"','<body>'+panel+fallback+'<output id="local-start"');
const merge='const combined = pieces.length ? mergeGeometries(pieces) : null;';
patch(merge,`
 const mvIndex=bases.findIndex(b=>b.id===${JSON.stringify(site.shell.id)});
 const mvRange=mvIndex<0?null:{start:pieces.slice(0,mvIndex).reduce((n,g)=>n+g.attributes.position.count,0),count:pieces[mvIndex].attributes.position.count};
 ${merge}`);
patch('neighbors.castShadow = true;','neighbors.userData.mv9=mvRange; neighbors.castShadow = true;');
patch('onSite.streetOptIn = true;', 'onSite.streetOptIn = false;');
patch('onSite.longStreetSession = "quick";','onSite.longStreetSession = false;');
const marker='function onSite({ result, error, phase }, host, frame) {';
patch(marker,init+'\n'+marker+'\n if(result&&!error&&mv9Receive(result,phase,host,frame)){framed=true; window.siteClock?.(phase,result); return;}');
patch('Photos en cours de vérification dans Façades.', 'Essai local sur le porche.');
const req=createRequire(path.join(dir,'../bimaestro-site-local/package.json'));
const {parse:parseJS}=req('acorn');
const js=page.slice(page.indexOf('<script type="module">')+'<script type="module">'.length,page.lastIndexOf('</script>'));
parseJS(js,{ecmaVersion:'latest',sourceType:'module'});
await fs.writeFile(path.join(dir,'Site-Paris.html'),page);
console.log('Site-Paris.html',page.length);
