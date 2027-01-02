import path from 'node:path';
import fs from 'node:fs';
import {defineConfig} from 'vitest/config';
const html=fs.readFileSync(path.resolve('../campus-monovue/Site-Paris.html'),'utf8');
const range=html.slice(html.indexOf('const mvIndex=bases.'),html.indexOf('const combined = pieces.length'));
if(!range.includes('mvRange')||range.length>650)throw Error('Binding absent');
export default defineConfig({
  plugins:[{name:'instrumentation locale monovue',enforce:'pre',transform(src,id){
    if(!id.replaceAll('\\','/').endsWith('/lib/site-facades.ts'))return;
    return src.replace('const combined = pieces.length',range+'const combined = pieces.length')
      .replace('neighbors.castShadow = true;', 'neighbors.userData.mv9=mvRange; neighbors.castShadow = true;');
  }}],
  test:{environment:'node',include:['scripts/site-250/empreinte-monovue.test.mjs'],testTimeout:110000,pool:'forks',maxWorkers:1},
});
