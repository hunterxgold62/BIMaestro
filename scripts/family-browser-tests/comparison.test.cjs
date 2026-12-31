'use strict';
const assert = require('node:assert/strict');
const { compare, match } = require('./compare-previews.cjs');

const shape = Buffer.alloc(96 * 96);
const mirror = Buffer.alloc(shape.length);
for (let y = 0; y < 96; y++) {
  for (let x = 0; x < (y < 40 ? 24 : 96); x++) {
    shape[y * 96 + x] = mirror[y * 96 + 95 - x] = 120;
  }
}
const ref = { mask: shape, span: 900, density: 700, dark: 30, edge: 0, contrast: 35 };
assert.equal(match(shape,shape),100);
assert.equal(match(shape,mirror,'mirror'),100);
assert.equal(match(shape,Buffer.alloc(96*96)),0);
assert.deepEqual(compare(ref,ref).flags,[]);
assert.equal(compare(ref,null),null);
assert.equal(compare({error:'empty'},ref),null);
assert.ok(compare(ref,{...ref,mask:mirror}).flags.includes('Orientation inversée ?'));
assert.deepEqual(compare(ref,{...ref,span:490,dark:740,edge:2,contrast:4}).flags,
  ['Bord touché','Cadrage','Noirs','Contraste faible']);
assert.ok(compare(ref,{...ref, mask:Buffer.alloc(shape.length,10), density:990})
  .flags.includes('Support ou volume en plus ?'));
const rotated = Buffer.alloc(shape.length);
for (let i=0; i<shape.length; i++) rotated[(95-i%96)*96+Math.floor(i/96)] = shape[i];
assert.ok(compare(ref,{...ref, mask:rotated}).flags.includes('Rotation possible'));
const paper = shape.map(v => v || 255);
assert.equal(match(shape,paper),100);
assert.equal(match(shape,Buffer.alloc(shape.length,255)),0);
console.log('OK - 12 comparaisons');
