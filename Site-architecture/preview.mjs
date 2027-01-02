// Bundle an offline, read-only review of the real Site geometries.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
const here=path.dirname(fileURLToPath(import.meta.url));
const req=createRequire(path.resolve('package.json'));
const samples=JSON.parse(fs.readFileSync('node_modules/.checks/samples.json','utf8'));
const labels=JSON.parse(fs.readFileSync(path.join(here,'pointages.json'),'utf8'));
for(const sample of samples)sample.manual=labels[sample.tag];
samples.sort((a,b)=>Number(b.tag==='Y_1')-Number(a.tag==='Y_1'));
const dataset=JSON.stringify(samples);
const page=fs.readFileSync(path.join(here,'comparaison.html.in'),'utf8');
const output=req('esbuild').buildSync({bundle:true,format:'iife',platform:'browser',write:false,minify:true,legalComments:'inline',
  stdin:{contents:fs.readFileSync(path.join(here,'comparaison.js'),'utf8'),loader:'js',resolveDir:process.cwd()}});
const notices=['three','cdt2d'].map(name=>fs.readFileSync('node_modules/'+name+'/LICENSE','utf8')).join('\n');
const html=page.replace('/*MODEL*/',()=>dataset.replaceAll('<','\\u003c')).replace('/*CODE*/',()=>output.outputFiles[0].text.replaceAll('</script','<\\/script'));
fs.writeFileSync(path.join(here,'Facades-Lyon.html'),html+'\n<!--\n'+notices+'\n-->');
