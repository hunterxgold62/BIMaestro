// Input consists of unedited rectifications and raw detection outputs from
// replay.mjs. No picked points, target IDs or manual profiles.
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {render} from './rendu.mjs';
const file=n=>path.join(path.dirname(fileURLToPath(import.meta.url)),n);
const req=createRequire(path.resolve('package.json')),T=req('three');
const j=req('jiti').createJiti(path.resolve('analysis-offline.cjs'),{fsCache:false});
const {observeWall,photoSurveys}=j('./lib/site-facade-photo-auto.ts');
const {facadeLayer}=j('./lib/site-facades.ts');
const {solidFaces,finish}=j('./lib/site-facade-solids.ts');
const {snapshotSite,buildExchange}=j('./lib/site-exchange.ts');
const {siteIfc}=j('./lib/site-ifc.ts');
const samples=JSON.parse(fs.readFileSync('node_modules/.checks/samples.json','utf8')),results=[],models=[];
const ft=.3048;
for(const {target,data,east,north,block,png,tag} of samples){
 const stat={tag,detected:data.openings.length,strong:data.openings.filter(o=>o.confidence==='strong').length,features:{},applied:0};
 results.push(stat);
 data.texture.pixels=new Uint8ClampedArray(await req('sharp')(Buffer.from(png,'base64')).ensureAlpha().raw().toBuffer());
 const obs=observeWall(target,data);
 if(!obs)continue;
 const {rows}=photoSurveys({east,north,blocks:[block]},[obs],[]);
 if(!rows.length)continue;
 const positions=Float32Array.from(block.envelope.flatMap(([x,y,z])=>[x,y,z===0?0:2+z*ft]));
 const original=new T.BufferGeometry().setAttribute('position',new T.BufferAttribute(positions.slice(),3));
 original.computeVertexNormals();
 const transform=new T.Matrix4().set(1/ft,0,0,0,0,0,1/ft,block.base-2/ft,0,-1/ft,0,0,0,0,0,1);
 original.applyMatrix4(transform);
 const group=new T.Group();
 const layer=facadeLayer([block],[original],[{positions,props:{},transform}],east,north,1/ft,0,ft,group);
 const update=layer(rows,false);
 const proof=update.blocks[0].architecture;
 if(!proof)continue;
 stat.applied=update.surveyed;
 stat.divisions=proof.elements.reduce((n,f)=>n+(f.divisions?.vertical.length??0)+(f.divisions?.horizontal.length??0),0);
 for(const f of proof.elements){
   assert.notEqual(f.confidence,'manual');
   stat.features[f.kind]=(stat.features[f.kind]??0)+1;
 }
 const site={...update,east,north,a:1/ft,b:0,alt:0,r:180,group,terrain:new T.Mesh(new T.PlaneGeometry(360,360,4,4).rotateX(-Math.PI/2),new T.MeshLambertMaterial())};
 const manifest={sourceOrigin:[0,0,0],sourceDocumentId:'essai-hors-projet',sharedCoordinates:{origin:[0,0,0],xAxis:[1,0,0]}};
 const snap=snapshotSite(site,manifest,{id:crypto.randomUUID(),revision:1},180,[],true,'L93',[],false,undefined,true);
 const exchange=buildExchange(snap),b=exchange.buildings[0],solids=b.facadeSolids;
 assert(solids?.length);
 stat.solids=solids.length;
 const slug='Auto-'+tag;
 const body=siteIfc(exchange,snap,true);
 assert.equal(body.split(',$,.T.,(').length-1,solids.length);
 fs.writeFileSync(file(slug+'.ifc'),body);
 fs.writeFileSync(file(slug+'.controle.json'),JSON.stringify({usage:'Contrôle en pieds locaux. Fichier de test sans projet Revit source.',repere:{east,north},building:b},null,1));
 const parts=new Map(),w=target.wall;
 function append(color,points){
   if(!parts.has(color))parts.set(color,[]);
   for(const [x,y,z] of points){
     const u=x*ft-(w.east-east),v=y*ft-(w.north-north);
     parts.get(color).push(+(u*w.ux+v*w.uy).toFixed(5),+((z-block.base)*ft).toFixed(5),+(u*w.uy-v*w.ux).toFixed(5));
   }
 }
 append('dccfba',b.envelope);
 for(const s of solids)append(finish[s.kind],solidFaces(s).flat());
 const rail=proof.elements.find(f=>f.kind==='garde-corps');
 const focus=rail??proof.elements.find(f=>f.kind==='volet'||f.kind==='encadrement')??proof.elements.find(f=>f.kind==='fenêtre')??proof.elements[0];
 const shots=[
 {label:rail?'Garde-corps':'Détail détecté',target:[focus.cx,focus.cy,0],span:rail?2.3:Math.max(4.5,focus.height*2),ratio:1.55,dir:[-.46,.18,1]},
 {label:'Façade',target:[0,w.height*.5,0],span:w.height*1.14,ratio:w.width/w.height,dir:[.10,.04,1]}];
 const model={tab:tag,name:stat.applied+' baies intégrées',note:'Reconstruit à partir de deux panoramas du Grand Lyon, sans pointage. Profils estimés. Les zones sans contour fiable restent lisses.',info:Object.entries(stat.features).map(([k,n])=>k+' × '+n).join(' · ')+'\n'+solids.length+' extrusions',shots,section:focus.cx,parts:[...parts],file:slug+'.ifc'};
 if(rail)model.note='Les lisses se répètent sur deux baies. Saillie estimée à '+Math.round(rail.projection*100)+' cm. Aucune dalle confirmée. Le motif intérieur est trop fin pour être restitué.';
 await render(model,shots[0],file(slug+'.png'));
 model.cover='data:image/png;base64,'+fs.readFileSync(file(slug+'.png')).toString('base64');
 models.push(model);
}
console.log(results);
assert(models.length);
models.sort((a,b)=>b.parts.length-a.parts.length);
fs.writeFileSync(file('Analyse-photos.json'),JSON.stringify(results,null,2));
if(models.length){
 const bundle=req('esbuild').buildSync({stdin:{contents:fs.readFileSync(file('inspecter.js'),'utf8'),resolveDir:process.cwd()},bundle:true,format:'iife',platform:'browser',minify:true,write:false});
 const html=fs.readFileSync(file('inspecter.html.in'),'utf8').replace('__MODELS__',()=>JSON.stringify(models).replaceAll('<','\\u003c')).replace('__SCRIPT__',()=>bundle.outputFiles[0].text.replaceAll('</script','<\\/script'));
 fs.writeFileSync(file('Lyon-automatique.html'),html);
}
