// Standalone fallback UI check without a browser, network service or GPU.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
const page=fs.readFileSync(path.join(import.meta.dirname,'Facades.html'),'utf8');
const data=page.match(/<script id="geometry" type="application\/json">([\s\S]*?)<\/script>/)[1];
const models=JSON.parse(data);
const script=page.match(/<script>([\s\S]*?)<\/script>/)[1];
assert(!/<(?:script|img) [^>]*src="http/i.test(page));
class Element{
  constructor(){this.children=[];this.attrs={};this.checked=true}
  setAttribute(name,value){this.attrs[name]=value}
  append(...items){this.children.push(...items)}
  replaceChildren(...items){this.children=items}
}
const parts=new Map(),select=id=>{
  if(!parts.has(id))parts.set(id,new Element());
  return parts.get(id);
};
select('#geometry').textContent=data;
const document={createElement:()=>new Element(),createElementNS:()=>new Element(),
  querySelector:select,querySelectorAll:s=>select(s.split(' ')[0]).children};
const context=vm.createContext({document,window:{addEventListener(){}},console:{warn(){},error(){},log(){}}});
vm.runInContext(script,context,{timeout:5000});
assert.equal(select('#choices').children.length,models.length);
for(const [i,m] of models.entries()){
  select('#choices').children[i].onclick();
  const pic=()=>select('#photo').children[0];
  assert.equal(pic().children.length,m.stats.after+1);
  assert.equal(m.stats.after,m.stats.recessed);
  assert.equal(pic().children[0].attrs.href,m.photo);
  assert(fs.existsSync(path.join(import.meta.dirname,select('#download').href)));
  assert.equal(select('#views').children.length,3);
  for(const [k,b] of select('#views').children.entries()){
    b.onclick();
    assert.equal(select('#preview').src,m.shots[k].image);
    assert(select('#preview').src.startsWith('data:image/png;base64,iVBOR'));
  }
  select('#show').checked=false;select('#show').onchange();
  assert.equal(pic().children.length,1);
  select('#show').checked=true;select('#show').onchange();
  assert.equal(pic().children.length,m.boxes.length+1);
  console.log(m.tab,select('#name').textContent,select('#info').textContent);
}
