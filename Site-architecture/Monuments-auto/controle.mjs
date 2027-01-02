// Standalone checks for the local HTML and the WebGL-free viewer fallback.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const read=file=>fs.readFileSync(path.join(import.meta.dirname,file));
const html=read('Monuments.html').toString();
assert.doesNotMatch(html,/<(?:img|link|script)[^>]+(href|src)="(?!data:)/i);
const scripts=[...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
assert.equal(scripts.length,2);
const models=JSON.parse(scripts[0]);
const results=JSON.parse(read('mesures.json'));
assert.equal(results.length,models.length);
assert.equal(models.length,2);

const nodes=new Map();
const element=()=>({
  children:[],style:{},setAttribute(){},
  append(a){this.children.push(a);},
  replaceChildren(...a){this.children=a;}
});
const document={
  querySelector(q){
    if(!nodes.has(q))nodes.set(q,element());
    return nodes.get(q);
  },
  querySelectorAll(q){return this.querySelector(q.split(' ')[0]).children;},
  createElement:element,createElementNS:element
};
const find=q=>document.querySelector(q);
find('#geometry').textContent=scripts[0];
new vm.Script(scripts[1]).runInNewContext({
  document,window:{addEventListener(){}},console:{warn(){},error(){},log(){}}
},{timeout:5000});
assert.match(find('#caption').textContent,/Aperçu fixe/);

for(const [i,m] of models.entries()){
  const result=results[results.length-1-i];
  assert.equal(result.observedOpenings,0);
  assert.equal(result.openings,result.cut);
  assert.ok(result.openings<=result.proposed);
  assert.equal(result.openings,0);
  assert.ok(result.id.startsWith("BATIMENT"));
  assert.ok(result.distance<result.R);
  assert.ok(result.area>0);
  assert.ok(m.parts.length);
  for(const [color,vertices] of m.parts){
    assert.match(color,/^[0-9a-f]{6}$/i);
    assert.equal(vertices.length%9,0);
    assert.ok(vertices.every(Number.isFinite));
  }
  find('#choices').children[i].onclick();
  assert.equal(find('#name').textContent,m.name);
  assert.equal(m.shots.length,2);
  for(const [j,shot] of m.shots.entries()){
    find('#views').children[j].onclick();
    assert.equal(find('#preview').src,shot.cover);
    const png=Buffer.from(shot.cover.split(',')[1],'base64');
    assert.ok(png.equals(read(result.name+(j?'-facade':'')+'.png')));
    assert.equal(png.readUInt32BE(16),1440);
    assert.ok([...shot.dir,...shot.target,shot.span,shot.ratio].every(Number.isFinite));
  }
  console.log(m.name,m.parts.reduce((n,[,v])=>n+v.length/9,0),'triangles,',result.cut,'baies estimées');
}
