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
  const result=await local('esbuild').build({bundle:true,format:'iife',target:'es2022',platform:'browser',minify:true,write:false,
    stdin:{contents:jpg+'\n'+await read('worker.js'),resolveDir:__dirname,loader:'ts'},
    plugins:[{name:'singletons',setup(b){
      b.onLoad({filter:/[\\/]site-street\.ts$/},()=>({contents:planner,loader:'ts',resolveDir:p.resolve(__dirname,lib)}));
    }}]});
  return result.outputFiles[0].text;
}
async function build(){
 let html=await read('../campus-ensemble/Campus.html');
 const [site,geometry,controls,code]=await Promise.all([require('./site-data.cjs')(),require('./mesh-input.cjs').buildInput(),read('control.json').then(JSON.parse),worker()]);
 controls.lyon.geometry=JSON.parse(await read("witness.json"));
 if(site.ids.some(id=>!geometry.buildings.some(b=>b.id===id)))throw Error('Archives incompatibles');
 const replace=(from,to)=>{html=sub(html,from,to)};
 replace("connect-src 'none';","connect-src https://api.panoramax.xyz https://panoramax.ign.fr https://panoramax-storage-public-fast.s3.gra.perf.cloud.ovh.net; worker-src blob:;");
 replace('Façades du campus','Analyse IA locale');
 replace('</style>',(await read('panel.css'))+'</style>');
 replace('</nav>','<button id="show-ai" aria-expanded="true" aria-controls="ai-panel">Analyse IA</button></nav>');
 replace('</main>',(await read('panel.html'))+'</main>');
 const tags=Object.entries({'ai-input':{site,geometry},'ai-lyon':controls.lyon,'ai-paris':controls.paris}).map(([id,obj])=>
   '<script type="application/json" id="'+id+'">'+JSON.stringify(obj).replaceAll('<','\\u003c')+'</script>').join('');
 if(code.toLowerCase().includes('</script'))throw Error('Worker non intégrable');
 replace('</footer>','</footer>'+tags+'<script type="text/plain" id="ai-code">'+code+'</script>');
 replace("mode='essai'","mode='photo'");
 replace("function frame(){","function frame(pose){");
 replace("const v=views[view],distance=info.range;","const v=pose?.target instanceof Array?pose:views[view],distance=info.range;activeSpan=v.span;");
 replace("const size=views[view].span*.5","const size=(activeSpan||views[view].span)*.5");
 replace("async function layer(){","let activeSpan;\n"+await read('patch.js')+'\nasync function layer(){');
 replace("mesh.name=name;return mesh;","if(name==='photo'&&delta)patch(mesh,delta);mesh.name=name;return mesh;");
 replace('  refresh();\n  try{\n    const T=window.ensembleThree;', '  refresh();\n'+ await read('actions.js')+'\n'+(await read('score.cjs')).split('module.exports')[0]+'\n  actions(el,applyAI,focusAI,clearAI,compare);\n  try{\n    const T=window.ensembleThree;');
 await fs.writeFile(p.join(__dirname,'Campus-IA.html'),html);
 console.log('HTML',html.length,'worker',code.length,'blocs',site.blocks.length);
}
build().catch(e=>{console.error(e);process.exitCode=1});
