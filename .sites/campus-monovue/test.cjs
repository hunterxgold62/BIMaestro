'use strict';
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
const sharp=require('node:module').createRequire(path.resolve(__dirname,'../bimaestro-site-local/package.json'))('sharp');
const {analyse}=require('./detector.cjs');
const {model}=require('./model.cjs');
const site=require('./site.json');
async function main(){
  const time=Date.now();
  const {data,info:{width:w,height:h}}=await sharp(process.argv[2]).removeAlpha().toColourspace('srgb').raw().toBuffer({resolveWithObject:true});
  const access=site.shell.facadeEvidence.estimatedAccess;
  const detect=(src,ac=access,width=w,height=h)=>analyse(src,width,height,ac);
  const a=detect(data);
  assert(a.ok,a.reason);
  const after=model(site,a);
  const {cuts,triangles,boxes}=after;
  assert.equal(cuts.length,6);
  assert.equal(a.upper.length,4);assert.equal(a.lower.length,2);
  assert.equal(triangles.length,32);
  assert(after.gate.present);
  assert.equal(site.shell.facadeEvidence.elements.length,0);
  for(const item of boxes)for(const k of ['w','h','d'])assert(item[k]>1e-6);
  // Orthographic ray at a pane, avoiding its central post. The first surface must be the glass.
  for(const o of cuts){
    const hits=boxes.filter(b=>o.x+o.w*.29>b.x&&o.x+o.w*.29<b.x+b.w&&o.y+.57*o.h>b.y&&o.y+.57*o.h<b.y+b.h)
      .sort((a,b)=>b.z+b.d-a.z-a.d);
    assert.equal(hits[0].type,'Vitrage');
    assert(hits[0].z+hits[0].d<-.12);
    assert(o.w<1.3);
  }
  for(const tri of triangles)assert(!tri.points.every(p=>Math.abs(p[2])<.003));
  assert.deepEqual(triangles.filter(t=>t.type==='Toit'),after.existing.filter(t=>t.type==='Toit'));
  const mirrored={...access,cx:-access.cx};
  const rev=Buffer.alloc(data.length),dim=Buffer.alloc(data.length),mask=Buffer.from(data);
  const halfW=Math.floor(w/2),halfH=Math.floor(h/2),small=Buffer.alloc(halfW*halfH*3);
  for(let i=0;i<w*h;i++){
    const x=i%w,y=Math.floor(i/w);
    for(let k=0;k<3;k++){
      rev[3*(y*w+w-1-x)+k]=data[i*3+k];
      dim[i*3+k]=Math.round(data[i*3+k]*.85);
      if(x<halfW&&y<halfH)small[(y*halfW+x)*3+k]=Math.round(
        [0,1,w,w+1].reduce((s,j)=>s+data[((y*w+x)*2+j)*3+k],0)/4);
      const [l,r,top,bot]=a.upper[1].pixels;
      if(x>=l-4&&x<=r+4&&y>=top-12&&y<=bot+8)mask[3*i+k]=data[(i+Math.round(.09*w))*3+k];
    }
  }
  const tests=[['original',a],['miroir et ancrage inversé',detect(rev,mirrored)],['luminosité réduite',detect(dim)],['demi-résolution',detect(small,access,halfW,halfH)],['une fenêtre masquée',detect(mask)],['image uniforme',detect(Buffer.alloc(data.length,119))],['mauvais côté',detect(rev)],['sans couleur',detect(data.map((_,i)=>data[3*Math.floor(i/3)]))]];
  const result=tests.map(([name,t])=>({name,ok:t.ok,upper:t.upper.length,lower:t.lower.length,gate:t.bars?.length>=2,reason:t.reason}));
  console.table(result);
  assert(tests[1][1].ok);
  for(const [i,t] of tests[1][1].upper.entries()){
    const [l,r]=a.upper[a.upper.length-1-i].pixels;
    assert(Math.abs(t.pixels[0]-(w-r))<8&&Math.abs(t.pixels[1]-(w-l))<8);
  }
  assert.equal(tests[1][1].upper.length,4);
  assert.equal(tests[4][1].upper.length,3);
  for(const [,d] of tests.slice(5))assert(!d.ok);
  const step=fs.readFileSync(path.resolve(__dirname,'Entree.ifc'),'utf8');
  assert.equal((step.match(/IFCEXTRUDEDAREASOLID\(/g)||[]).length,boxes.length);
  const ids=new Set([...step.matchAll(/^#(\d+)\s*=/gm)].map(t=>t[1]));
  for(const m of step.matchAll(/#(\d+)/g))assert(ids.has(m[1]));
  const report={tests:result,cuts:cuts.length,ifcSolids:boxes.length,shellTriangles:triangles.length,elapsedMs:Date.now()-time};
  fs.writeFileSync(path.resolve(__dirname,'tests.json'),JSON.stringify(report,null,2));
  console.log('Contrôle 3D et STEP terminé.');
}
main().catch(e=>{console.error(e);process.exitCode=1});
