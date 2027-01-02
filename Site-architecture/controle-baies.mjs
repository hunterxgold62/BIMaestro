// Compare AFTER inference. The pointage file is only loaded by this validator.
import path from 'node:path';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
const file=n=>path.join(path.dirname(fileURLToPath(import.meta.url)),n);
const take=n=>JSON.parse(fs.readFileSync(file(n),'utf8'));
const ref=take('pointages.json').Y_1;
const {wall,elements}=take('Auto-Y_1.controle.json').building.facadeEvidence;
const known=ref.points.filter(([k])=>k==='fenêtre').map(([,l,t,r,b])=>[l,t,r,b]);
const [W,H]=ref.dimensions;
const predictions=elements.filter(f=>f.kind==='fenêtre').map(f=>[
 W*(.5+(f.cx-f.width/2)/wall.width),H*(1-(f.cy+f.height/2)/wall.height),
 W*(.5+(f.cx+f.width/2)/wall.width),H*(1-(f.cy-f.height/2)/wall.height)]);
const area=([l,t,r,b])=>Math.max(0,r-l)*Math.max(0,b-t);
function iou(a,b){
  const inter=area([Math.max(a[0],b[0]),Math.max(a[1],b[1]),Math.min(a[2],b[2]),Math.min(a[3],b[3])]);
  return inter/(area(a)+area(b)-inter);
}
const used=new Set(),matched=[];
for(const box of predictions){
  const candidates=known.map((k,i)=>({i,score:iou(box,k)})).sort((a,b)=>b.score-a.score);
  const c=candidates.find(v=>!used.has(v.i)&&v.score>=.5);
  if(!c)continue;
  const r=known[c.i];
  used.add(c.i);
  const x=(box[0]+box[2]-r[0]-r[2])*.5*wall.width/W,y=(box[1]+box[3]-r[1]-r[3])*.5*wall.height/H;
  matched.push({index:c.i,score:+c.score.toFixed(3),offset:+Math.hypot(x,y).toFixed(3)});
}
const report={reference:known.length,predicted:predictions.length,matched:matched.length,averageOffset:matched.length?+(matched.reduce((a,b)=>a+b.offset,0)/matched.length).toFixed(3):null,detail:matched};
console.log(JSON.stringify(report));
fs.writeFileSync(file('Controle-baies.json'),JSON.stringify(report,null,2));
