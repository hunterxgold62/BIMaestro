'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {gzipSync} = require('node:zlib');
const {createRequire} = require('node:module');

const modes = ['base','photo','essai'];
function packet(layer) {
  const spans=[], chunks=[];
  for(const [color,points] of layer) {
    if(!points.length) continue;
    if(points.length%9 || !/^[0-9a-f]{6}$/i.test(color)) throw Error('Triangles ou couleur invalides');
    const xyz = Float32Array.from(points);
    if(!xyz.every(Number.isFinite)) throw Error('Coordonnée non finie');
    spans.push([color,xyz.length]);chunks.push(Buffer.from(xyz.buffer));
  }
  if(!spans.length) throw Error('Couche vide');
  return {spans,gzip:gzipSync(Buffer.concat(chunks),{level:4}).toString('base64')};
}

// Executed as a classic browser script. No imports, fetch or local server.
function explorer(info) {
  const el=id=>document.getElementById(id);
  const views=info.views;
  const list=el('views'),stage=el('stage'),image=el('still'),toggle=el('switch');
  const buttons=Array.from(document.querySelectorAll('[data-layer]'));
  const names={base:'Volumes',photo:'Photos',essai:'Hypothèses'};
  let view=0,mode='essai',ready=false,still=true,scene,light,cam,orbit,renderer;
  let visible,seq=0,updating=false,dirty=false;
  for(const [i,v] of views.entries())list.add(new Option(v.label,i));
  function status(s){el('status').textContent=s;el('status').hidden=!s}
  function refresh(){
    list.value=String(view);
    for(const b of buttons)b.setAttribute('aria-pressed',String(b.dataset.layer===mode));
    el('proof').textContent=info.stats[mode];
    el('index').textContent=(view+1)+' / '+views.length;
    stage.classList.toggle('still',still);
    el('drive').hidden=still;
    el('help').textContent=still?'Rendu fixe':'Glisser pour tourner · Clic droit pour déplacer · Molette pour zoomer';
    toggle.textContent=still?'Passer en 3D':'Rendu fixe';
    toggle.disabled=!ready;
    if(still){
      image.alt=views[view].label+' · '+names[mode];
      image.src='vue-'+view+'-'+mode+'.png';
    }
  }
  function fallback(msg){
    ready=false;still=true;seq++;refresh();status(msg);
  }
  image.onerror=()=>{if(still)status(ready?'Rendu fixe absent. Ouvre la 3D.':'Rendu absent. Laisse les PNG dans le dossier du fichier HTML.')};
  function render(){
    if(!ready||still||updating||dirty)return;
    dirty=true;
    requestAnimationFrame(()=>{
      dirty=false;
      if(!ready||still||updating)return;
      try{
        const s=(cam.right-cam.left)/cam.zoom/stage.clientWidth;
        const pow=10**Math.floor(Math.log10(115*s));
        const m=[5,2,1].map(n=>n*pow).find(n=>n<=115*s) || pow;
        el('scale').textContent=m.toLocaleString('fr-FR',{maximumFractionDigits:4})+' m';
        el('scale').style.width=m/s+'px';
        renderer.render(scene,cam);
      }catch(e){fallback('Rendu 3D interrompu. Les vues fixes restent accessibles.')}
    });
  }
  function resize(){
    if(!ready||still)return;
    const w=Math.max(1,stage.clientWidth),h=Math.max(1,stage.clientHeight),aspect=w/h;
    const size=views[view].span*.5*Math.max(1,1.9/aspect);
    cam.left=-size*aspect;cam.right=size*aspect;cam.top=size;cam.bottom=-size;
    cam.updateProjectionMatrix();renderer.setSize(w,h,false);render();
  }
  function frame(){
    if(!ready||still)return;
    const v=views[view],distance=info.range;
    updating=true;
    orbit.target.fromArray(v.target);
    cam.position.fromArray(v.dir).normalize().multiplyScalar(distance).add(orbit.target);
    cam.zoom=1;
    cam.near=v.clip>0?Math.max(.05,distance-v.clip):.05;
    cam.far=distance*3;
    light.target.position.copy(orbit.target);
    light.position.set(-.63,1,.48).normalize().multiplyScalar(distance).add(orbit.target);
    const shadow=light.shadow.camera,r=v.span*1.6;
    Object.assign(shadow,{left:-r,right:r,bottom:-r,top:r,near:.1,far:distance*3});
    shadow.updateProjectionMatrix();
    light.shadow.normalBias=Math.min(.058,v.span*.00068);
    renderer.shadowMap.needsUpdate=true;
    light.shadow.needsUpdate=true;
    cam.lookAt(orbit.target);orbit.update();
    updating=false;resize();
  }
  function dispose(mesh){
    if(!mesh)return;
    mesh.removeFromParent();mesh.geometry.dispose();mesh.material.dispose();
  }
  async function decode(name,token){
    const T=window.ensembleThree;
    const packet=JSON.parse(el('packet-'+name).textContent);
    const b=atob(packet.gzip),data=new Uint8Array(b.length);
    for(let i=0;i<b.length;i++)data[i]=b.charCodeAt(i);
    const stream=new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'));
    const a=new Float32Array(await new Response(stream).arrayBuffer());
    if(seq!==token)return null;
    const geometry=new T.BufferGeometry(),colors=new Float32Array(a.length);
    let at=0;
    for(const [hex,n] of packet.spans){
      const c=new T.Color('#'+hex);
      const end=at+n;
      for(;at<end;at+=3){colors[at]=c.r;colors[at+1]=c.g;colors[at+2]=c.b}
    }
    if(at!==a.length)throw Error('Couche incomplète');
    geometry.setAttribute('position',new T.BufferAttribute(a,3));
    geometry.setAttribute('color',new T.BufferAttribute(colors,3));
    geometry.computeVertexNormals();
    const mesh=new T.Mesh(geometry,new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide}));
    mesh.castShadow=mesh.receiveShadow=true;
    mesh.name=name;return mesh;
  }
  async function layer(){
    const token=++seq;refresh();
    if(still||!ready){if(ready)status('');return}
    const name=mode;
    if(visible?.name===name){status('');render();return}
    status('Lecture des triangles…');
    try{
      const mesh=await decode(name,token);
      if(seq!==token){dispose(mesh);return}
      dispose(visible);
      visible=mesh;scene.add(mesh);renderer.shadowMap.needsUpdate=true;light.shadow.needsUpdate=true;
      status('');render();
    }catch(e){if(seq===token)fallback('3D indisponible. Comparaison en rendus fixes.')}
  }
  function choose(i){view=(i+views.length)%views.length;refresh();frame()}
  el('prev').onclick=()=>choose(view-1);el('next').onclick=()=>choose(view+1);
  list.onchange=()=>choose(+list.value);
  for(const b of buttons)b.onclick=()=>{mode=b.dataset.layer;layer()};
  function zoom(factor){cam.zoom=Math.max(.08,Math.min(160,cam.zoom*factor));cam.updateProjectionMatrix();render()}
  el('plus').onclick=()=>zoom(1.33);el('minus').onclick=()=>zoom(.75);el('home').onclick=frame;
  toggle.onclick=()=>{if(!ready)return;still=!still;layer();if(!still)resize()};
  refresh();
  try{
    const T=window.ensembleThree;
    if(!window.DecompressionStream||!T)throw Error('Navigateur incompatible');
    renderer=new T.WebGLRenderer({antialias:true,alpha:true});
    renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));
    renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFShadowMap;
    renderer.shadowMap.autoUpdate=false;
    stage.prepend(renderer.domElement);
    renderer.domElement.addEventListener('webglcontextlost',()=>fallback('La 3D a été interrompue. Comparaison en rendus fixes.'));
    scene=new T.Scene();cam=new T.OrthographicCamera(-1,1,1,-1,.1,info.range*3);
    scene.add(new T.HemisphereLight(0xf5faff,0xe5dbcd,2.0));
    light=new T.DirectionalLight(0xfff0d7,2.36);
    light.castShadow=true;
    light.shadow.mapSize.set(2048,2048);
    light.shadow.bias=-.000015;
    scene.add(light,light.target);
    orbit=new T.OrbitControls(cam,renderer.domElement);
    orbit.minZoom=.08;orbit.maxZoom=160;orbit.maxPolarAngle=Math.PI-.001;
    orbit.zoomToCursor=true;orbit.screenSpacePanning=true;
    orbit.addEventListener('change',render);
    new ResizeObserver(resize).observe(stage);
    ready=true;still=false;refresh();frame();layer();
  }catch(e){fallback('3D indisponible. Comparaison en rendus fixes.')}
}

module.exports=async function build(data){
  const req=createRequire(path.resolve('package.json'));
  const src=path.dirname(req.resolve('three'));
  const [three,orbital,license]=await Promise.all([
    fs.readFile(path.join(src,'three.cjs'),'utf8'),
    fs.readFile(path.resolve(src,'../examples/jsm/controls/OrbitControls.js'),'utf8'),
    fs.readFile(path.resolve(src,'../LICENSE'),'utf8')
  ]);
  const controls=orbital
    .replace(/^import\s*\{([\s\S]*?)\}\s*from 'three';/,'const {$1}=exports;')
    .replace(/export\s*\{\s*OrbitControls\s*\};/,'exports.OrbitControls=OrbitControls;');
  if(!controls.includes('exports.OrbitControls=')||/<\/script/i.test(three+controls))throw Error('Version de Three.js incompatible');
  const {views,stats,layers}=data;
  if(!views.length || views.some(v=>!v.label||!(v.span>0)||v.dir.length!==3||!Math.hypot(...v.dir)||v.target.length!==3))throw Error('Vues invalides');
  const packets=modes.map(mode=>'<script type="application/json" id="packet-'+mode+'">'+JSON.stringify(packet(layers[mode]))+'</script>').join('\n');
  const range=Math.max(600,...views.map(v=>v.span*4));
  const meta=JSON.stringify({views,stats,range}).replaceAll('<','\\u003c');
  return `<!doctype html>
<html lang="fr"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' file: data: blob:; connect-src 'none';">
<title>Arts et Métiers · Façades du campus</title>
<style>
*{box-sizing:border-box}
:root{color-scheme:light;--ink:#193f38;--line:#c8d2cf}
body{margin:0;height:100vh;height:100dvh;background:#f9faf7;color:var(--ink);font:15px/1.35 "Segoe UI",sans-serif;display:flex;flex-direction:column}
[hidden]{display:none!important}
header,footer,nav,.viewset,.legend{display:flex;align-items:center;gap:12px}
header,footer{padding:14px clamp(14px,2.4vw,36px);justify-content:space-between;background:#fafbf8;flex-wrap:wrap}
small{font-size:11px;letter-spacing:.13em;text-transform:uppercase;font-weight:650;color:#5a706b}
h1{font-size:clamp(19px,1.6vw,27px);letter-spacing:-.03em;line-height:1.15;margin:1px 0;font-weight:600}
nav{border:1px solid var(--line);border-radius:11px;background:#eef2ee;padding:3px;gap:3px}
button,select{font:inherit;border:1px solid var(--line);border-radius:8px;cursor:pointer;background:#ffffffec;color:var(--ink);min-height:37px;padding:5px 12px}
nav button{background:transparent;font-weight:600;border:0}
button:hover,select:hover{background:#e2ebe6}
button[aria-pressed=true]{color:white;background:#165e50}
button:disabled{opacity:.55;cursor:default}
button:focus-visible,select:focus-visible{outline:2px solid #19795e;outline-offset:2px}
.viewset{gap:5px}#views{max-width:min(23vw,245px)}#index{font-variant-numeric:tabular-nums;margin:0 6px;font-size:13px}
#stage{position:relative;min-height:165px;flex:1;overflow:hidden;background:linear-gradient(#eff3f4,#dde4e3);border-block:1px solid var(--line)}
#still,canvas{display:block;width:100%;height:100%;position:absolute;inset:0;object-fit:contain}
#stage:not(.still) #still,#stage.still canvas{display:none}
canvas{touch-action:none;cursor:grab}canvas:active{cursor:grabbing}
#drive{position:absolute;right:18px;bottom:15px;display:flex;gap:5px;align-items:center}
#scale{display:inline-block;text-align:center;padding:0 0 2px;background:#ffffffba;border-bottom:2px solid var(--ink);font-size:12px;white-space:nowrap;margin-right:8px}
#status{position:absolute;left:15px;top:15px;max-width:90%;color:#fff;background:#1f433eee;border-radius:8px;padding:8px 13px;font-size:14px}
.legend{gap:16px;flex:1;min-width:0}#switch{white-space:nowrap}
#proof{font-size:15px;font-weight:600;margin:0 0 3px}#help{font-size:13px;color:#51665f;margin:0}
@media(max-width:980px){
  header{gap:9px;padding:10px 12px}#views{max-width:60vw}
  nav button{font-size:14px;padding:5px 8px}footer{padding:9px 12px}
  .viewset{margin-inline:auto}#proof{font-size:13px}
}
@media(max-width:570px){
  header{justify-content:center;gap:6px}.heading{width:100%;display:flex;flex-direction:column;align-items:center}
  .heading small,#help,#index{display:none}header button,header select{min-height:31px}
  #drive{right:7px;bottom:8px}#switch{font-size:13px;padding:5px 7px}
}
</style></head>
<body>
<header>
<div class="heading"><small>Étude locale · Paris 13ᵉ</small><h1>Arts et Métiers</h1></div>
<nav aria-label="Comparaison des façades">
<button data-layer="base">Volumes</button>
<button data-layer="photo">Photos</button>
<button data-layer="essai" aria-pressed="true">Hypothèses</button>
</nav>
<div class="viewset">
<span id="index"></span>
<button id="prev" title="Vue précédente" aria-label="Vue précédente">‹</button>
<select aria-label="Point de vue" id="views"></select>
<button id="next" title="Vue suivante" aria-label="Vue suivante">›</button>
</div>
</header>
<main id="stage" class="still">
<img id="still" src="vue-0-essai.png" alt="Campus des Arts et Métiers">
<div id="status" role="status">Ouverture du campus…</div>
<div id="drive" hidden><span id="scale"></span>
<button id="minus" aria-label="Zoom arrière">−</button>
<button id="plus" aria-label="Zoom avant">+</button>
<button id="home">Recentrer</button>
</div>
</main>
<footer>
<div class="legend"><div><p id="proof" aria-live="polite"></p><p id="help"></p></div></div>
<button id="switch" disabled>Rendu fixe</button>
</footer>
${packets}
<script>
/*
${license}
*/
window.ensembleThree={};
(function(exports){
${three}
})(window.ensembleThree);
(function(exports){
${controls}
})(window.ensembleThree);
</script>
<script>
(${explorer.toString()})(${meta});
</script>
</body></html>`;
};
