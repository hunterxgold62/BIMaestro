const {walls}=require('./survey.cjs');
for(const w of walls.flat().filter(a=>a.W>20&&a.pts.length>68||a.photo.length===12)){
 const count=w.pts.length,s=[];
 for(let z=Math.floor(w.height-.4);z>=0;z--){
  const v=w.pts.filter(p=>Math.floor(p[2])===z);
  if(!v.length)continue;
  const buckets=Array.from({length:Math.round(w.W*2)},(_,i)=>v.filter(p=>Math.floor((p[0]+w.W/2)*2)===i).length);
  s.push([z,buckets.map(n=>n?' .oO#'[Math.min(n,4)]:' ').join('')]);
 }
 console.log(w.id,w.height.toFixed(1),w.land.toFixed(1),count);for(const [i,t] of s)console.log(String(i).padStart(2),t);
}