'use strict';
const fs=require('node:fs/promises'),p=require('node:path');
const local=require('node:module').createRequire(p.join(__dirname,'../bimaestro-site-local/package.json'));
const read=name=>fs.readFile(p.join(__dirname,name),'utf8');
const lib='../bimaestro-site-local/lib/';
function sub(s,from,to){if(!s.includes(from))throw Error('Missing '+from);return s.replace(from,()=>to)}
async function worker(){
  const source=await read(lib+'site-street.worker.ts');
  const jpg=source.slice(source.indexOf('// A single long session'),source.indexOf('self.onmessage'));
  if(!jpg.includes('async function readView('))throw Error('Version du lecteur de JPEG incompatible');
  // Keep the stock Site planner unchanged. For this isolated experiment,
  // keep singletons at the end of the queue, for diagnostics only.
  let planner=await read(lib+'site-street.ts');
  planner=sub(planner,'if (photos.length < 2) return [];','if (!photos.length) return [];');
  planner=sub(planner,'if (shortlist.length < 2) continue;','if (!shortlist.length) continue;');
  planner=sub(planner,'if (!primary) continue;',`if (!primary) {
    sides.push({buildingId:block.id,wall:{...wall},base,views:[shortlist[0].p],score:1000+shortlist[0].cost+range/46});
    continue;
  }`);
  planner=sub(planner,".slice(0, scope?.courtyard ? 12 : 2)",".slice(0, scope?.courtyard ? sides.length : 2)");
  planner=sub(planner,"if (scope?.quick && full)", "if (scope?.long && full)");
  planner=sub(planner,"return (await catalogue(box, deadline)).shots;", "const subpage=await catalogue(box, deadline);if(subpage.full)partial++;return subpage.shots;");
  // Geometry-only IFC export. No terrain tessellator or Node buffer pool
  // is needed in the browser worker.
  let ifc=await read(lib+'site-ifc.ts');
  ifc=ifc.slice(ifc.indexOf("import * as T"));
  ifc=ifc.slice(0,ifc.indexOf("// Sample the same"))+ifc.slice(ifc.indexOf("export function siteIfc"));
  ifc=sub(ifc,'const terrain=buildingsOnly?[]:terrainMesh(data,s);','const terrain=[];');
  const result=await local('esbuild').build({bundle:true,format:'iife',target:'es2022',platform:'browser',minify:true,write:false,
    stdin:{contents:jpg+'\n'+await read('worker.js'),resolveDir:__dirname,loader:'ts'},
    plugins:[{name:'singletons',setup(b){
      b.onLoad({filter:/site-ifc\.ts$/},()=>({contents:ifc,loader:'ts',resolveDir:p.resolve(__dirname,lib)}));
      b.onLoad({filter:/[\\/]site-street\.ts$/},()=>({contents:planner,loader:'ts',resolveDir:p.resolve(__dirname,lib)}));
    }}]});
  return result.outputFiles[0].text;
}
async function build(){
 const {layers,site,geometry,views,summary,trees}=require('node:v8').deserialize(await fs.readFile(p.join(__dirname,'scene.bin')));
 const rear=JSON.parse(await read('rear.json'));
 summary.rear=rear.map(({id,wall})=>({id,wall}));
 const plot=require('./elevations.cjs')(rear);
 await fs.writeFile(p.join(__dirname,'Ateliers-LiDAR.svg'),plot);
 const code=await worker();
 if(code.toLowerCase().includes('</script'))throw Error('Script worker non intégrable');
 const data=JSON.parse(await read('../../Site-architecture/Halle-automatique.bimaestro-site.json'));
 geometry.sourceOrigin=data.registration.sourceOrigin;
 const stats={base:'250 m · 238 volumes et la Halle · Terrain et toits IGN',
 photo:'45 baies antérieures, dont 5 estimées · 1 porche · 107 reliefs voisins estimés sur indices LiDAR',
 essai:'Arbres',cloud:'Nuage IGN · 1 154 197 retours bâtiment · Orange = 312 points dans les bandes mesurées à l’arrière'};
 const clean=g=>g.filter(([k])=>!trees.includes(k));
 let html=await require('../campus-ensemble/view.cjs')({views,stats,
   layers:{base:clean(layers.base),photo:clean(layers.photo),essai:layers.photo.filter(([k])=>trees.includes(k))}});
 const replace=(from,to)=>{html=sub(html,from,to)};
 replace("connect-src 'none';","connect-src https://api.panoramax.xyz https://panoramax.ign.fr https://panoramax-storage-public-fast.s3.gra.perf.cloud.ovh.net; worker-src blob:;");
 replace('Façades du campus','Quartier · 250 m');
 replace('Étude locale · Paris 13ᵉ','Paris 13ᵉ · 250 m');
 const style=await read('../campus-ia/panel.css');
 replace('</style>',style+'\n#diag{padding:10px}#diag svg{width:100%;height:auto;max-height:73vh}#show-diag{margin-top:7px;width:100%}#diag p{font-size:13px}#log{white-space:pre-line} #progress{width:100%;accent-color:#165e50}#ai-panel{max-width:302px;bottom:auto}#ai-panel button{font-size:13px}#eta{font-size:12px}#ifc{margin-top:5px}#aerial{padding:5px;background:#fff;border:0;border-radius:8px;max-width:96vw;max-height:96vh;color:var(--ink)}#aerial img{width:min(90vw,84vh);display:block}#aerial::backdrop{background:#122920cc} #aerial .airow{padding:6px}#ai-panel{position:relative;inset:auto;overflow:auto;max-height:100%;width:min(300px,38%);border-radius:0;box-shadow:none;order:2} #bodyview{display:flex;flex:1;min-height:0}#stage{min-width:0} @media(max-width:850px){#ai-panel{position:absolute;inset:5px 5px auto auto;max-height:calc(100% - 10px);width:min(94%,310px);border-radius:12px}#bodyview{position:relative}nav{flex-wrap:wrap}} </style>');
 replace('<button data-layer="photo">Photos</button>','<button data-layer="photo">Relevés</button>');
 replace('<button data-layer="essai" aria-pressed="true">Hypothèses</button>','<button id="cloud" data-layer="cloud">Nuage IGN</button><button id="trees">Arbres</button><button id="ign">Orthophoto</button><button id="show-ai" aria-expanded="true" aria-controls="ai-panel">Analyse IA</button>');
 replace('<main id="stage"','<div id="bodyview"><main id="stage"');
 replace('</main>','</main>'+await read('panel.html')+'</div><dialog id="diag"><div class="airow"><b>Couverture LiDAR</b><button id="dismiss">Fermer</button></div>'+plot+'<p id="rear-detail">Aucune analyse photo lancée. Les ouvertures ajoutées au modèle apparaîtront en orange.</p></dialog><dialog id="aerial"><div class="airow"><b>IGN · BD ORTHO · Nord en haut</b><button id="close-ortho">Fermer</button></div><img alt="Orthophoto originale du quartier de 500 m de côté" src="data:image/jpeg;base64,'+data.orthophoto.jpeg+'"></dialog>');
 const pics={};
 for(const m of ['photo','base'])for(let i=0;i<views.length;i++){
    const name='vue-'+i+'-'+m+'.png';
    pics[name]='data:image/png;base64,'+(await fs.readFile(p.join(__dirname,name))).toString('base64');
 }
 replace('src="vue-0-essai.png"','');
 replace('const views=info.views;', "const pictures=JSON.parse(el('pictures').textContent);const views=info.views;");
 replace("image.src='vue-'+view+'-'+mode+'.png';","image.src=pictures['vue-'+view+'-'+mode+'.png'];");
 const packet=JSON.parse(await read('cloud.json'));
 if(packet.marks!==rear.reduce((n,r)=>n+r.samples,0))throw Error('Écart sur le relevé des ateliers');
 const tags=Object.entries({'packet-cloud':packet,'ai-input':{site,geometry,summary},pictures:pics}).map(([id,obj])=>
   '<script type="application/json" id="'+id+'">'+JSON.stringify(obj).replaceAll('<','\\u003c')+'</script>').join('');
 replace('</footer>','</footer>'+tags+'<script type="text/plain" id="ai-code">'+code+'</script>');
 replace("photo:'Photos',essai:'Hypothèses'","photo:'Relevés',essai:'Arbres'");
 replace("mode='essai'","mode='photo'");
 replace("function refresh(){","function refresh(){if(still&&mode==='cloud')mode='photo';el('cloud').disabled=still;");
 replace("const mesh=await decode(name,token);", "const mesh=name==='cloud'?await decodeCloud(token):await decode(name,token);");
 replace("const token=++seq;refresh();", "const token=++seq;refresh();setTrees(treePreference);");
 replace("renderer.render(scene,cam);","if(visible?.isPoints)visible.material.size=Math.max(1.3,Math.min(5,.25/s));renderer.render(scene,cam);");
 replace("if(seq!==token)return null;","if(name!=='essai'&&seq!==token)return null;");
 replace("async function decode(name,token){", (await read("cloud-ui.js"))+"\n  async function decode(name,token){");
 replace("status('Lecture des triangles…');","status(name==='cloud'?'Lecture du nuage IGN…':'Lecture des triangles…');");
 replace("function frame(){","function frame(pose){");
 replace("const v=views[view],distance=info.range;","const v=pose?.target instanceof Array?pose:views[view],distance=info.range;activeSpan=v.span;setTrees(v.span>100);");
 replace("const size=views[view].span*.5","const size=(activeSpan||views[view].span)*.5");
 replace('if(!still)resize()','if(!still)frame()');
 replace('toggle.disabled=!ready;',"toggle.disabled=!ready;el('trees').disabled=still||mode==='cloud';");
 replace("async function layer(){","let activeSpan;\n"+await read('../campus-ia/patch.js')+'\nasync function layer(){');
 replace("mesh.name=name;return mesh;","if(name==='photo'&&delta)patch(mesh,delta);mesh.name=name;return mesh;");
 replace('  refresh();\n  try{\n    const T=window.ensembleThree;', '  refresh();\n'+await read('actions.js')+'\n'+await read('scene-ui.js')+'\n  actions(el,applyAI,focusAI,clearAI,choose);\n  try{\n    const T=window.ensembleThree;');
 replace('ready=true;still=false;refresh();frame();layer();', "ready=true;still=false;refresh();frame();layer();loadTrees();");
 await fs.writeFile(p.join(__dirname,'Quartier-250m.html'),html);
 console.log('HTML',html.length,'worker',code.length,'blocs',site.ids.length);
}
build().catch(e=>{console.error(e);process.exitCode=1});