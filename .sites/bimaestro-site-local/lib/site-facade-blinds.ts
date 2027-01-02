type Size = {width: number; height: number};
type Texture = Size & {pixels: Uint8ClampedArray};
type Row = {flat: boolean; textured: boolean; gray: number; strip: number[]};

// An opening is already localized. Read only the inside of its jambs. Masked
// pixels in Panoramax rectifications are missing data, never a dark panel.
function profile(t: Texture, x: number, y: number, width: number): Row {
  const values: number[] = [];
  const strip = [0,0,0,0], n = [0,0,0,0];
  let edges=0, chroma=0, prev=NaN;
  for(let i=0;i<width;i++){
    const k=4*(y*t.width+x+i);
    const p=t.pixels;
    if(p[k+3]<160){prev=NaN;continue}
    const r=p[k],g=p[k+1],b=p[k+2];
    const l=.30*r+.59*g+.11*b;
    const j=Math.floor(i*4/width);
    n[j]++;strip[j]+=l;
    chroma+=Math.max(r,g,b)-Math.min(r,g,b);
    if(Math.abs(l-prev)>10)edges++;
    prev=l;values.push(l);
  }
  if(n.some(c=>c<width*.17))return {flat:false,textured:false,gray:NaN,strip:[]};
  values.sort((a,b)=>a-b);
  const count=values.length;
  const gray=values[Math.floor(count*.5)];
  const spread=values[Math.floor(count*.9)]-values[Math.floor(count*.1)];
  return {
    gray,strip:strip.map((s,i)=>s/n[i]),
    flat:gray>40&&gray<232&&spread<16&&edges<=Math.max(1,count*.055)&&chroma/count<24,
    textured:spread>20||edges>=Math.max(2,count*.08),
  };
}

function grooveCount(rows:Row[],contrast:number){
  let grooves=0;
  for(let j=1;j+1<rows.length;j++){
    const a=rows[j-1],b=rows[j],c=rows[j+1];
    if(!a.strip.length||!b.strip.length||!c.strip.length)continue;
    if(b.strip.every((v,k)=>(a.strip[k]+c.strip[k])/2-v>contrast))grooves++;
  }
  return grooves;
}

// A rolled shutter can disappear into a single smooth patch at long range.
// Require repeated slats for a closed shutter. A partial one must stop at a
// full-width horizontal edge and expose more structured glazing underneath.
export function observedBlind(texture:Texture,wall:Size,opening:Size&{cx:number;cy:number}):number|undefined {
  const {width:w,height:h,pixels}=texture;
  if(![w,h,wall.width,wall.height,opening.width,opening.height].every(v=>Number.isFinite(v)&&v>0)||
    !Number.isInteger(w)||!Number.isInteger(h)||pixels.length!==4*w*h||
    !Number.isFinite(opening.cx)||!Number.isFinite(opening.cy))return;
  const sx=w/wall.width, sy=h/wall.height;
  const x=Math.round(w*.5+(opening.cx-.40*opening.width)*sx);
  const y=Math.round(h-(opening.cy+.5*opening.height)*sy);
  const width=Math.round(.8*opening.width*sx),height=Math.round(opening.height*sy);
  if(width<20||height<38||x<0||y<0||x+width>w||y+height>h)return;
  const rows=Array.from({length:height},(_,i)=>profile(texture,x,y+i,width));
  const tolerance=Math.max(1,Math.floor(height*.02));
  let start=0;
  while(start<height*.24){
    if(!rows[start].flat){start++;continue}
    let end=start;
    for(let i=start+1;i<height&&i-end<=tolerance+1;i++){
      if(rows[i].flat)end=i;
    }
    const length=end-start+1;
    if(length>=Math.max(13,height*.24)&&end>=height*.27){
      const grooves=grooveCount(rows.slice(start,end+1),2.5);
      if(end>height*.82){
        if(grooves>=4)return 1;
      }else{
        const rest=rows.slice(end+1,Math.min(height,end+1+Math.ceil(height*.28)));
        const textureCount=rest.filter(r=>r.textured).length;
        // Slats continuing below the apparent edge mean that the proposed
        // opening or occlusion was split across two materials.
        if(textureCount>=rest.length*.33&&grooveCount(rest,4)<3){
          // A repeated slat pattern can end on glazing of the same mean
          // brightness. Do not mistake its last dark groove for the bottom.
          if(grooves>=4)return +((end+1)/height).toFixed(3);
          const from=Math.max(start,end-Math.ceil(height*.10));
          for(let j=end+Math.ceil(height*.06);j>=from;j--){
            const a=rows[Math.min(end,j-2)], b=rows[j+1];
            if(!a?.flat||!b?.strip.length)continue;
            const sign=Math.sign(a.gray-b.gray);
            if(a.strip.every((v,k)=>sign*(v-b.strip[k])>12))return +((Math.min(j,end)+.5)/height).toFixed(3);
          }
        }
      }
    }
    start=end+1;
  }
}
