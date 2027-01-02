import {it,expect} from 'vitest';
import {readerHash} from './reader.mjs';
import fs from 'node:fs';
import vm from 'node:vm';
it('accepts only a valid share from the official reader',()=>{
  const hash='#/share/'+'a'.repeat(43),root='https://viewer.bimaestro.fr';
  expect(readerHash(root+'/'+hash)).toBe(hash);
  for(const url of ['invalid',root+'/#/share/x',root+'/other'+hash,root+'.example.org/'+hash,
    'http://viewer.bimaestro.fr/'+hash,'https://user@viewer.bimaestro.fr/'+hash,root+'/'+hash+'/'])
    expect(readerHash(url)).toBeNull();
});

it('keeps archive and share separate and refuses a write before the network',async()=>{
  const dir='../../Site-architecture/Site-250m/';
  const text=fs.readFileSync(dir+'Site-partage.html','utf8');
  const local=fs.readFileSync(dir+'Site-250m.html','utf8');
  expect(text.includes('const data={"/local/model.json"')).toBe(false);
  expect(local.includes('connect-src blob: data:;')).toBe(true);
  expect(local.includes('window.siteReaderHash')).toBe(false);
  expect(local.includes('streetOptIn = true')).toBe(false);
  expect(text.includes('streetOptIn = true')).toBe(true);
  expect(text.includes('https://api.panoramax.xyz https://panoramax.ign.fr')).toBe(true);
  for(const page of [text,local]){
    expect(page.includes('"/assets/')).toBe(false);
    expect(page.includes('data:application/wasm;base64')).toBe(true);
  }
  // Exercise the emitted reader functions with a synthetic response only.
  const functions=['shareToken','assertCurrentShare','shareTokenFromLocation','call','resolveShare'];
  const source=functions.map(name=>{
    const body=text.match(new RegExp('(?:async )?function '+name+'\\([^)]*\\) \\{[\\s\\S]*?\\n\\}'))?.[0];
    if(!body)throw Error('Missing function '+name);
    return body;
  }).join('\n');
  const calls=[],token='b'.repeat(43);
  const context=vm.createContext({
    window:{siteReaderHash:'#/share/'+token},localPreviewEnabled:()=>false,
    functionUrl:'https://test.invalid/',publishableKey:'',
    fetch:async(_,init)=>{
      calls.push(JSON.parse(init.body).action);
      return {ok:true,json:async()=>({role:'editor',publication:{revision:7}})};
    },
  });
  vm.runInContext(source,context,{timeout:1000});
  expect(context.shareTokenFromLocation()).toEqual(token);
  expect((await context.resolveShare(token)).role).toEqual('viewer');
  await expect(context.call({token,action:'markup'})).rejects.toThrow('Lecture seule');
  await expect(context.call({token:'x'.repeat(43),action:'resolve'})).rejects.toThrow('changé');
  expect(calls).toEqual(['resolve']);
});
