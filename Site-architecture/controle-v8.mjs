// Offline comparison only. Inputs are already reconstructed by the viewer.
// Never pass reference windows to the segmentation or survey routines.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const dir=import.meta.dirname;
const read=async n=>JSON.parse(await fs.readFile(n,'utf8'));
const reference=(await read(path.join(dir,'pointages.json'))).Y_1;
const building=(await read(path.join(dir,'Auto-Y_1.controle.json'))).building;
const {fitted}=await read(path.join(process.argv[2],'Y-48.json'));
const {elements,wall}=fitted.find(r=>r.buildingId===building.id).architecture.proof;
for(const name of ['east','north','ux','uy','width','height'])
  assert(Math.abs(wall[name]-building.facadeEvidence.wall[name])<.001);
const [W,H]=reference.dimensions;
const boxes=reference.points.filter(o=>o[0]==='fenêtre').map(([,l,t,r,b])=>({
  cx:((r+l)/2/W-.5)*wall.width,cy:(1-(t+b)/2/H)*wall.height,
  width:(r-l)/W*wall.width,height:(b-t)/H*wall.height,
}));
const found=elements.filter(f=>f.kind==='fenêtre');
const length=(a,b,w,h)=>Math.max(0,Math.min(a+w/2,b+h/2)-Math.max(a-w/2,b-h/2));
const pairs=[];
for(const a of found)for(const b of boxes){
  const overlap=length(a.cx,b.cx,a.width,b.width)*length(a.cy,b.cy,a.height,b.height);
  const iou=overlap/(a.width*a.height+b.width*b.height-overlap);
  if(iou>=.5)pairs.push({a,b,iou});
}
const checked=new Set(),used=new Set(),results=[];
for(const {a,b,iou} of pairs.sort((a,b)=>b.iou-a.iou)){
  if(checked.has(a)||used.has(b))continue;
  checked.add(a);used.add(b);
  results.push({iou,dx:Math.hypot(a.cx-b.cx,a.cy-b.cy),dw:Math.abs(a.width-b.width),
    dh:Math.abs(a.height-b.height),type:a.status,segmented:!!a.segmented});
}
const mean=k=>results.length?Number((results.reduce((v,r)=>v+r[k],0)/results.length).toFixed(3)):null;
const summary={
  file:'Lyon-v8-4.ifc',building:building.id,
  scope:'Comparaison 2D avec le pointage antérieur des quatre rangées supérieures. Les autres baies ne sont pas annotées. Aucun contrôle de la profondeur sur site.',
  criteria:'Même mur, rectangles appariés un à un, intersection sur union de 0,50 minimum.',
  annotated:boxes.length,matched:results.length,unpairedPredictions:found.length-results.length,
  pairedImageObservations:results.filter(r=>r.type==='photograph').length,
  estimated:results.filter(r=>r.type==='estimated').length,
  fromSegmentation:results.filter(r=>r.segmented).length,
  meanIoU:mean('iou'),meanCenterDifferenceM:mean('dx'),meanAbsoluteWidthDifferenceM:mean('dw'),
  meanAbsoluteHeightDifferenceM:mean('dh'),
};
console.log(summary);
await fs.writeFile(path.join(dir,'Site-250m','Lyon-v8-controle.json'),JSON.stringify(summary,null,2)+'\n');
