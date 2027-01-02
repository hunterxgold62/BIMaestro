// Run from .sites/bimaestro-site-local using the 48-pair replay directory as the argument.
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

const data=JSON.parse(await fs.readFile(path.join(process.argv[2],'Y-48.json'),'utf8'));
const {east,north,r,blocks,rows,fitted,grades,report}=data;
assert(rows&&fitted&&grades,'Replay V8 incomplet');
const results=[],models=[],ft=.3048,missing=[];
const plural=n=>n>1?'s':'';
const joined=new Map(fitted.map(row=>[row.buildingId,row]));
const ids=new Set([...rows,...fitted].map(row=>row.buildingId));
const key=w=>[w.east,w.north,w.ux,w.uy].map(x=>x.toFixed(5)).join('/');
for(const id of ids){
  const row=joined.get(id);
  if(!row){missing.push({id,reason:'Non retenu après ajustement'});continue;}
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
  if(!proof?.elements.length){missing.push({id,reason:'Géométrie rejetée'});continue;}
  assert(proof.automatic&&proof.sources.length>=2);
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

  const n=results.length+1,slug='Lyon-v8-'+n;
  const grade=grades[id];
  const mono=apertures.filter(f=>f.depthStatus==='estimated'&&f.monoDepth!=null).length;
  const depths=apertures.filter(f=>f.depthStatus==='estimated').length;
  const segmented=apertures.filter(f=>f.segmented).length;
  const walls=new Map([proof.wall,...proof.elements.map(f=>f.hostWall).filter(Boolean),
    ...(proof.photoWalls??[]).map(p=>p.wall)].map(w=>[key(w),w]));
  const details=[...walls.values()].map(w=>({wall:w,openings:apertures.filter(f=>key(f.hostWall??proof.wall)===key(w))}));
  await fs.writeFile(out(slug+'.ifc'),body);
  const checks=details.map(({wall,openings})=>validate('Site-250m/'+slug,false,{
    building:b,wall,openings,repere:{east,north},base:block.base*ft,
  }));
  results.push({file:slug+'.ifc',building:id,paired,estimated,segmented,mono,depths,cut:update.surveyed,
    solids:solids.length,sources:proof.sources,grade,details,checks,profiles:proof.elements.filter(f=>!isOpening(f.kind))});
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
  const finiteGrade=grade.filter(([x,h])=>Number.isFinite(x)&&Number.isFinite(h));
  const strip=grade;
  for(let i=1;i<strip.length;i++){
    const [a,y]=strip[i-1],[b,z]=strip[i];
    if(![a,y,b,z].every(Number.isFinite))continue;
    pavement.push(a,y,-.04,a,y,2,b,z,2, a,y,-.04,b,z,2,b,z,-.04);
    edge.push(a,y,2,a,-.16,2,b,-.16,2, a,y,2,b,-.16,2,b,z,2);
  }
  const street=pavement.length?[['b3b0aa',pavement],['98958f',edge]]:[];
  const low=finiteGrade.length?Math.min(...finiteGrade.map(g=>g[1])):0,span=w.height-low;
  const focus=proof.elements.find(f=>f.kind==='garde-corps')??apertures[Math.floor(apertures.length/2)]??proof.elements[0];
  const shots=[
    {label:'Façade',target:[0,low+span*.51,0],span:span*1.12,ratio:Math.max(.66,(w.width+1.4)/span),dir:[.04,.05,1],renderWidth:1260,outputWidth:840},
    {label:'Détail',target:[focus.cx,focus.cy,0],span:Math.max(4,focus.height*2),ratio:1.55,dir:[-.46,.18,1]}];
  const door=apertures.find(f=>f.kind==='porte'&&f.fittedFrom);
  if(door)shots.push({label:'Seuil',target:[door.cx,door.cy,0],span:4.5,ratio:1.4,dir:[-.36,.23,1]});
  const source=[...new Set(proof.sources.map(s=>s.author+' · '+s.date))].join(' / ');
  const model={tab:'Bâtiment '+n,name:'Lyon · Croix-Rousse',
    note:'Façades reconstruites automatiquement. Les tronçons de rue connus servent de repère. L’IFC contient uniquement le bâtiment.',
    info:paired+' baie'+plural(paired)+' appariée'+plural(paired)+' entre deux vues\n'+estimated+' baie'+plural(estimated)+' estimée'+plural(estimated)+'\n'+segmented+' par segmentation\n'+depths+' profondeurs estimées, dont '+mono+' monoculaires\n'+solids.length+' solides de façade\n\nPanoramax · Etalab 2.0\n'+source,
    shots,section:focus.cx,parts:[...parts,...street],file:slug+'.ifc'};
  await render(model,shots[0],out(slug+'.png'));
  model.cover='data:image/png;base64,'+(await fs.readFile(out(slug+'.png'))).toString('base64');
  models.push(model);
}
assert.equal(models.length+missing.length,ids.size);
const totals=Object.fromEntries(['paired','estimated','segmented','mono','depths','cut','solids'].map(k=>[k,results.reduce((a,b)=>a+b[k],0)]));
const untreated=blocks.filter(b=>!ids.has(b.id)).map(b=>b.id);
const candidates=Number(report.summary.match(/(\d+) façades candidates/)?.[1]);
const wallsWithoutModel=Number.isFinite(candidates)?candidates-results.reduce((n,r)=>n+r.details.length,0):null;
const summary={report,totals,models:models.length,wallsWithoutModel,missing,untreated,results};
await fs.writeFile(out('Lyon-v8.json'),JSON.stringify(summary,null,2));
console.log({totals,models:models.length,missing,untreated:untreated.length,report});
if(!models.length)throw Error('Aucun relief 3D produit');
const caption=models.length+' bâtiments exportés'+(wallsWithoutModel!=null?' · '+wallsWithoutModel+' façades candidates sans modèle':'');
const script=await fs.readFile(path.join(here,'inspecter.js'),'utf8');
const bundle=req('esbuild').buildSync({stdin:{contents:script,resolveDir:process.cwd()},bundle:true,
  format:'iife',platform:'browser',minify:true,write:false});
const html=(await fs.readFile(path.join(here,'inspecter.html.in'),'utf8'))
  .replace('BIMaestro · Reliefs de façade','Site v8 · Lyon · Façades automatiques')
  .replace('<p id="note">','<small>'+caption+'</small><p id="note">').replace('</aside>','<a href="Lyon-v8.json" download>Bilan et sources ↓</a></aside>')
  .replace('Étude locale · Reliefs','Site V8 · Test automatique')
  .replace('__MODELS__',()=>JSON.stringify(models).replaceAll('<','\\u003c'))
  .replace('__SCRIPT__',()=>bundle.outputFiles[0].text.replaceAll('</script','<\\/script'));
await fs.writeFile(out('Lyon-v8.html'),html);
