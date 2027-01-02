// Execute from .sites/bimaestro-site-local after the long-images replay, with
// its SITE_REPLAY_OUTPUT directory as the argument. No camera or point list.
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import {render} from './rendu.mjs';
import {validate} from './controle-ifc.mjs';

const here=path.dirname(fileURLToPath(import.meta.url));
const out=name=>path.join(here,'Site-250m',name);
const req=createRequire(path.resolve('package.json')),T=req('three');
const load=req('jiti').createJiti(path.resolve('analysis-offline.cjs'),{fsCache:false});
const {facadeLayer}=load('./lib/site-facades.ts');
const {solidFaces,finish}=load('./lib/site-facade-solids.ts');
const {snapshotSite,buildExchange}=load('./lib/site-exchange.ts');
const {siteIfc}=load('./lib/site-ifc.ts');
const {isOpening}=load('./lib/site-architecture.ts');
const read=async n=>JSON.parse(await fs.readFile(path.join(process.argv[2],'Y-'+n+'.json'),'utf8'));
const [short,long]=await Promise.all([read(6),read(240)]);
const {east,north,r,blocks,rows}=long;
assert.equal(east,short.east);
assert.equal(north,short.north);
const previous=new Set(short.rows.map(row=>row.buildingId));
// The replay saved the fitted rows while the original DEM sampler was still
// available. Never correct a sill using the dummy IFC terrain below.
const surveys=long.fitted;
assert(surveys&&long.grades,'Relancer le test photo avec le modèle de terrain.');
const baseline=JSON.parse(await fs.readFile(out('Lyon-v4.json'),'utf8'));
const oldModels=JSON.parse((await fs.readFile(out('Lyon-v4.html'),'utf8'))
  .split('id="geometry" type="application/json">')[1].split('</script>')[0]);
const results=[],models=[],ft=.3048;
const plural=n=>n>1?'s':'';
for(const row of surveys.sort((a,b)=>Number(previous.has(a.buildingId))-Number(previous.has(b.buildingId)))){
  const block=blocks.find(b=>b.id===row.buildingId);
  const positions=Float32Array.from(block.envelope.flatMap(([x,y,z])=>[x,y,z===0?0:2+z*ft]));
  const transform=new T.Matrix4().set(1/ft,0,0,0,0,0,1/ft,block.base-2/ft,0,-1/ft,0,0,0,0,1);
  const original=new T.BufferGeometry().setAttribute('position',new T.BufferAttribute(positions.slice(),3));
  original.computeVertexNormals();
  original.applyMatrix4(transform);
  const group=new T.Group();
  const layer=facadeLayer([block],[original],[{positions,props:{},transform}],east,north,1/ft,0,ft,group);
  const update=layer([row],true,undefined,0,false);
  const proof=update.blocks[0].architecture;
  assert(proof?.automatic&&proof.sources.length>=2);
  assert(!proof.elements.some(f=>f.confidence==='manual'));
  const terrain=new T.Mesh(new T.PlaneGeometry(2*r,2*r,4,4).rotateX(-Math.PI/2),new T.MeshLambertMaterial());
  const site={...update,east,north,a:1/ft,b:0,alt:0,r,group,terrain};
  const manifest={sourceOrigin:[0,0,0],sourceDocumentId:'essai-hors-projet',sharedCoordinates:{origin:[0,0,0],xAxis:[1,0,0]}};
  const snap=snapshotSite(site,manifest,{id:crypto.randomUUID(),revision:1},r,[],true,'L93',[],false,undefined,true,undefined,false,false);
  const exchange=buildExchange(snap),b=exchange.buildings[0],solids=b.facadeSolids;
  assert(solids?.length);
  const body=siteIfc(exchange,snap,true);
  assert.equal(body.split(',$,.T.,(').length-1,solids.length);
  assert(!body.includes('Fenetres indicatives')&&!/NaN|Infinity/.test(body));
  const apertures=proof.elements.filter(f=>isOpening(f.kind));
  const paired=apertures.filter(f=>f.status==='photograph').length;
  const estimated=apertures.filter(f=>f.status==='estimated').length;
  assert.equal(paired+estimated,update.surveyed);
  const added=!previous.has(block.id),n=results.length+1,slug='Lyon-v5-'+n;
  const grade=long.grades[block.id];
  const aligned=apertures.filter(f=>f.kind==='fenêtre'&&f.fittedFrom).length;
  const fittedDetails=proof.elements.filter(f=>f.fittedTo&&!f.fittedFrom).length;
  const before=baseline.results.find(r=>r.building===block.id);
  const old=oldModels.find(m=>m.file===before?.file);
  assert(old&&before.paired===paired&&before.estimated===estimated);
  for(const f of apertures){
    const from=f.fittedFrom??f;
    assert(before.openings.some(g=>g.kind===f.kind&&g.status===f.status&&
      ['cx','cy','width','height'].every(k=>Math.abs(g[k]-from[k])<.001)));
  }
  results.push({file:slug+'.ifc',building:block.id,added,paired,estimated,cut:update.surveyed,aligned,fittedDetails,solids:solids.length,
    sources:proof.sources,grade,openings:apertures.map(({kind,cx,cy,width,height,status,depth,depthStatus,divisions,fittedFrom})=>
      ({kind,cx,cy,width,height,status,depth,depthStatus,divisions,fittedFrom})),
    profiles:proof.elements.filter(f=>!isOpening(f.kind))});
  await fs.writeFile(out(slug+'.ifc'),body);
  results.at(-1).check=validate('Site-250m/'+slug,false,{
    building:b,wall:proof.wall,openings:apertures,repere:{east,north},base:block.base*ft,
  });
  const parts=new Map(),w=proof.wall;
  function append(color,points){
    if(!parts.has(color))parts.set(color,[]);
    for(const [x,y,z] of points){
      const u=x*ft-(w.east-east),v=y*ft-(w.north-north);
      parts.get(color).push(+(u*w.ux+v*w.uy).toFixed(5),+((z-block.base)*ft).toFixed(5),+(u*w.uy-v*w.ux).toFixed(5));
    }
  }
  append('dccfba',b.envelope);
  for(const s of solids)append(finish[s.kind],solidFaces(s).flat());
  // The same LiDAR street profile and camera are used in both previews.
  // Only the building itself belongs to the test IFC.
  const pavement=[],edge=[];
  assert(grade.every(([x,h])=>Number.isFinite(x)&&Number.isFinite(h)));
  const strip=[[grade[0][0]-.55,grade[0][1]],...grade,[grade.at(-1)[0]+.55,grade.at(-1)[1]]];
  for(let i=1;i<strip.length;i++){
    const [a,y]=strip[i-1],[b,z]=strip[i];
    pavement.push(a,y,-.04,a,y,2,b,z,2, a,y,-.04,b,z,2,b,z,-.04);
    edge.push(a,y,2,a,-.16,2,b,-.16,2, a,y,2,b,-.16,2,b,z,2);
  }
  const street=[['b3b0aa',pavement],['98958f',edge]];
  const low=Math.min(...grade.map(g=>g[1])),span=w.height-low;
  const focus=proof.elements.find(f=>f.kind==='garde-corps')??apertures[Math.floor(apertures.length/2)];
  const shots=[
    {label:'Façade',target:[0,low+span*.51,0],span:span*1.12,ratio:Math.max(.66,(w.width+1.4)/span),dir:[.04,.05,1],renderWidth:1260,outputWidth:840},
    {label:'Détail',target:[focus.cx,focus.cy,0],span:Math.max(4,focus.height*2),ratio:1.55,dir:[-.46,.18,1]}];
  const door=apertures.find(f=>f.kind==='porte'&&f.fittedFrom);
  if(door)shots.push({label:'Seuil',target:[door.cx,door.cy,0],span:4.5,ratio:1.4,dir:[-.36,.23,1]});
  const model={tab:'Façade '+n,name:'Façade harmonisée',
    note:aligned+' fenêtres ajustées et '+fittedDetails+' profils complémentaires estimés. Le sol de la rue sert de repère visuel. L’IFC contient uniquement le bâtiment.',
    info:paired+' baie'+plural(paired)+' appariée'+plural(paired)+' entre deux vues\n'+estimated+' baie'+plural(estimated)+
      ' estimée'+plural(estimated)+' par contour\n'+solids.length+' solides de façade\n\nPanoramax · Grand Lyon · Etalab 2.0\n'+proof.sources[0].date,
    shots,section:focus.cx,parts:[...parts,...street],file:slug+'.ifc'};
  const beforeModel={...old,name:'Avant harmonisation',shots,section:focus.cx,
    note:'Même bâtiment, mêmes photos et même profil de rue. Les menuiseries ont été traitées séparément.',parts:[...old.parts,...street]};
  await render(beforeModel,shots[0],out(slug+'-avant.png'));
  beforeModel.cover='data:image/png;base64,'+(await fs.readFile(out(slug+'-avant.png'))).toString('base64');
  model.before=beforeModel;
  await render(model,shots[0],out(slug+'.png'));
  model.cover='data:image/png;base64,'+(await fs.readFile(out(slug+'.png'))).toString('base64');
  models.push(model);
}
assert.equal(models.length,rows.length);
const script=await fs.readFile(path.join(here,'inspecter.js'),'utf8');
const bundle=req('esbuild').buildSync({stdin:{contents:script,resolveDir:process.cwd()},bundle:true,
  format:'iife',platform:'browser',minify:true,write:false});
const html=(await fs.readFile(path.join(here,'inspecter.html.in'),'utf8'))
  .replace('BIMaestro · Reliefs de façade','Site v5 · Lyon · Avant et après')
  .replace('<h1 id="name">','<nav id="compare"><button id="before">Avant</button><button id="after">Après</button></nav><h1 id="name">')
  .replace('Étude locale · Reliefs','Lyon · Croix-Rousse')
  .replace('__MODELS__',()=>JSON.stringify(models).replaceAll('<','\\u003c'))
  .replace('__SCRIPT__',()=>bundle.outputFiles[0].text.replaceAll('</script','<\\/script'));
await fs.writeFile(out('Lyon-v5.html'),html);
await fs.writeFile(out('Lyon-v5.json'),JSON.stringify({short:short.report,long:long.report,results},null,2));
console.log(results.map(({file,added,paired,estimated,cut,solids})=>({file,added,paired,estimated,cut,solids})));
