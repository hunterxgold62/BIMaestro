// Recompile le test et son lecteur à partir des API locales, sans installation.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
const dir=path.dirname(fileURLToPath(import.meta.url));
// --photos keeps the first DLL and its existing graph available in an open Revit session.
const photos=process.argv.includes('--photos');
const root=path.resolve(dir,'../..');
const game=path.join(root,'BIMaestro/commands/Jeux vidéos/Maquette jouable');
const revit='C:/Program Files/Autodesk/Revit 2025',dotnet='C:/Program Files/dotnet';
const {tfm}=JSON.parse(fs.readFileSync(revit+'/RevitAPI.runtimeconfig.json','utf8').replace(/^\uFEFF/,'')).runtimeOptions;
const major=Number(tfm.slice(3).split('.')[0]);
function runtime(parent){
  const dirs=fs.readdirSync(parent).filter(n=>/^\d+\.\d+\.\d+$/.test(n)&&Number(n.split('.')[0])===major);
  if(!dirs.length)throw Error('Version .NET introuvable pour '+tfm+' dans '+parent);
  return path.join(parent,dirs.sort((a,b)=>a.localeCompare(b,'en',{numeric:true})).at(-1));
}
const refs=new Map();
for(const name of ['Microsoft.NETCore.App.Ref','Microsoft.WindowsDesktop.App.Ref']){
  const d=path.join(runtime(dotnet+'/packs/'+name),'ref',tfm);
  for(const file of fs.readdirSync(d))if(file.endsWith('.dll'))refs.set(file,path.join(d,file));
}
for(const n of ['RevitAPI.dll','RevitAPIUI.dll','Newtonsoft.Json.dll'])refs.set(n,path.join(revit,n));
const bin=path.join(dir,'2025');
const tmp=path.join(root,'tmp/site-architecture-compile/2025');
for(const d of [bin,tmp])fs.mkdirSync(d,{recursive:true});
const source=['GameSiteImport','GameSiteOverlap','GameSitePhotoCheck','GameSiteLight'].map(n=>path.join(game,n+'.cs'));
const args=['-nologo','-t:library','-platform:x64','-deterministic+','-nostdlib+','-langversion:latest','-utf8output',
  '-nullable:enable','-define:REVIT2025_OR_GREATER;REVIT2025','-out:"'+path.join(bin,process.argv.includes('--reliefs')?'BIMaestro.CampusReliefs.dll':photos?'BIMaestro.CampusPhotos2.dll':'BIMaestro.EssaiCampus.dll')+'"',
  ...[...refs.values()].map(n=>'-r:"'+n+'"'),...[...source,path.join(dir,'EssaiCampus.cs')].map(n=>'"'+n+'"')];
const response=path.join(tmp,process.argv.includes('--reliefs')?'CampusReliefs.rsp':photos?'CampusPhotos2.rsp':'Campus.rsp');
fs.writeFileSync(response,'\uFEFF'+args.join('\r\n'));
execFileSync(dotnet+'/dotnet.exe',[path.join(runtime(dotnet+'/sdk'),'Roslyn/bincore/csc.dll'),'@'+response],
  {cwd:root,windowsHide:true,shell:false,stdio:'inherit'});
await import('./graphe.mjs');
