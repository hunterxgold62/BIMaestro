'use strict';
// Check that the generated page is portable, points at the matching wing,
// and uses the same scene as the standalone IFC exporter.
const {strict:assert}=require('node:assert'),fs=require('node:fs'),path=require('node:path');
const read=f=>fs.readFileSync(path.join(__dirname,f),'utf8');
const site=JSON.parse(read('site.json')),meta=JSON.parse(read('controle.json'));
const page=read('Site-Paris.html'),ifc=read('Entree.ifc');
const {model}=require('./model.cjs'),study=model(site,meta.analysis);
assert.equal(study.boxes.length,meta.count);
assert.equal((ifc.match(/IFCEXTRUDEDAREASOLID\(/g)||[]).length,meta.count);
assert.equal(page.split('const mv9Receive=').length,2);
assert(page.includes('connect-src blob: data:;'));
assert(page.includes('onSite.streetOptIn = false;'));
assert(!/\b(?:src|href)="https?:\/\//i.test(page.slice(0,page.indexOf('<script>'))));
assert(page.includes('bases.findIndex(b=>b.id==='+JSON.stringify(meta.building)+')'));
assert(page.includes(JSON.stringify(study.boxes)));
assert(page.includes('neighbors.userData.mv9=mvRange;'));
for(const [id] of [...read('live.js').matchAll(/(?:click|el)\('([A-Za-z]+)'/g)].map(t=>[t[1]])){
  assert(page.includes('id="'+id+'9"'),id);
}
console.log('Fichier autonome, rattachement, maillage et IFC cohérents.');

const compare=read('Comparer.html');
const js=compare.split('<script>').pop().split('</script>')[0];
const buttons=[100,25,0].map(pos=>({dataset:{pos},setAttribute(key,v){this[key]=v}}));
const ctrl={'#part':{value:'25'},figure:{style:{setProperty(k,v){this[k]=v}}},'#trait':{},'#g':{},'#d':{}};
const document={querySelector:q=>ctrl[q],querySelectorAll:()=>buttons};
require('node:vm').runInNewContext(js,{document},{timeout:2000});
for(const button of buttons){
  button.onclick();
  assert.equal(ctrl.figure.style['--f'],button.dataset.pos+'%');
  assert.equal(button['aria-pressed'],'true');
}
ctrl['#part'].value='65';ctrl['#part'].oninput();assert.equal(ctrl.figure.style['--f'],'65%');
for(const f of ['Campus-avant.png','Campus-apres.png'])
  assert(compare.includes(fs.readFileSync(path.join(__dirname,f)).toString('base64')));
console.log('Comparatif vérifié.');
