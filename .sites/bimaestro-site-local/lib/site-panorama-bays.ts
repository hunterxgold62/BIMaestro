import type {PanoramaTexture} from './site-panorama-fusion';
import type {PanoramaWall} from './site-panorama-projection';
import type {Observation} from './site-panorama-edges';

type Bay=Pick<Observation,'cx'|'cy'|'width'|'height'>;
type Box={x:number;y:number;w:number;h:number;score:number};
const {round,min,abs}=Math;

// A local contrast detector complements the colour-based masonry detector.
// Find four transitions in EACH rectification independently. Never infer a
// missing rectangle from the alignment of the others.
function rectangles(rgb:Uint8Array,W:number,H:number,nx:number,ny:number){
  const stride=nx+1;
  const sum=new Float64Array(stride*(ny+1));
  for(let j=0;j<ny;j++){
    let row=0;
    for(let i=0;i<nx;i++){
      let light=0;
      for(const a of [.25,.75])for(const b of [.25,.75]){
        const k=3*(Math.floor((j+a)*H/ny)*W+Math.floor((i+b)*W/nx));
        light+=(rgb[k]+2*rgb[k+1]+rgb[k+2])/16;
      }
      const k=(j+1)*stride+i+1;
      row+=light;
      sum[k]=sum[k-stride]+row;
    }
  }
  const mean=(x:number,y:number,w:number,h:number)=>{
    const k=stride*y+x,j=k+h*stride;
    return (sum[k]+sum[j+w]-sum[j]-sum[k+w])/(w*h);
  };
  const found:Box[]=[];
  // Grid pitch ~10 cm. Check both jambs over three sections to suppress
  // trees, isolated railings and strong but unrelated horizontal bands.
  for(const w of [7,9,11,13,15,17,19])for(const h of [12,15,18,21,24,27,30]){
    if(h<w*.95||h>w*2.7)continue;
    const section=Math.floor(h/3);
    for(let y=4;y+h<=ny-14;y+=2)for(let x=3;x+w<=nx-3;x++){
      const r=x+w,b=y+h;
      const left=mean(x-3,y,3,h)-mean(x,y,3,h);
      if(left<22)continue;
      const right=mean(r,y,3,h)-mean(r-3,y,3,h);
      if(right<22)continue;
      const top=mean(x,y-3,w,3)-mean(x,y,w,3);
      const bottom=mean(x,b,w,3)-mean(x,b-3,w,3);
      if(min(top,bottom)<17)continue;
      let solid=true;
      for(const v of [y,y+section,b-section]){
        if(mean(x-3,v,3,section)-mean(x,v,3,section)<10||
           mean(r,v,3,section)-mean(r-3,v,3,section)<10){solid=false;break}
      }
      if(!solid)continue;
      const score=(left+right+top+bottom)/4+min(left,right,top,bottom)*.5;
      if(score>=51)found.push({x,y,w,h,score});
    }
  }
  const chosen:Box[]=[];
  for(const b of found.sort((a,b)=>b.score-a.score)){
    if(chosen.some(a=>a.x<b.x+b.w&&b.x<a.x+a.w&&a.y<b.y+b.h&&b.y<a.y+a.h))continue;
    chosen.push(b);
    if(chosen.length===150)break;
  }
  return chosen;
}

function visible(texture:PanoramaTexture,box:Bay,wall:PanoramaWall){
  const {pixels,width,height}=texture;
  // Require distributed support. A good match in the centre alone cannot
  // compensate for an occluded jamb, sill, or lintel.
  let valid=0;
  const sides=[0,0,0,0];
  for(let y=0;y<12;y++)for(let x=0;x<12;x++){
    const i=Math.floor(width*(.5+(box.cx+((x+.5)/12-.5)*box.width)/wall.width));
    const j=Math.floor(height*(1-(box.cy+((y+.5)/12-.5)*box.height)/wall.height));
    if(pixels[(j*width+i)*4+3]<200)continue;
    valid++;
    if(x<3)sides[0]++;
    if(x>=9)sides[1]++;
    if(y<3)sides[2]++;
    if(y>=9)sides[3]++;
  }
  return valid>=90&&min(...sides)>=16;
}

const similar=(a:Bay,b:Bay)=>a!==b&&abs(a.width-b.width)<.28&&abs(a.height-b.height)<.4&&
  ((abs(a.cy-b.cy)<.26&&abs(a.cx-b.cx)>(a.width+b.width)/2+.15)||
   (abs(a.cx-b.cx)<.24&&abs(a.cy-b.cy)>(a.height+b.height)/2+.35));

export function localBays(wall:PanoramaWall,rgb:Uint8Array[],texture:PanoramaTexture,known:Observation[]){
  const {width:W,height:H}=texture;
  const nx=round(wall.width*10),ny=round(wall.height*10);
  if(!texture.anchored||rgb.length!==2||nx>1000||ny>700||W<nx||H<ny||
    rgb.some(a=>a.length!==W*H*3)||texture.pixels.length!==4*W*H)return [];
  const [a,b]=rgb.map(image=>rectangles(image,W,H,nx,ny));
  const boxes:Bay[]=[];
  for(const p of a){
    const q=b.find(t=>abs(t.x-p.x)<=2&&abs(t.y-p.y)<=2&&
      abs(t.x+t.w-p.x-p.w)<=2&&abs(t.y+t.h-p.y-p.h)<=2);
    if(!q)continue;
    const box={
      cx:((p.x+q.x+(p.w+q.w)/2)/(2*nx)-.5)*wall.width,
      cy:(1-(p.y+q.y+(p.h+q.h)/2)/(2*ny))*wall.height,
      width:(p.w+q.w)*wall.width/(2*nx),height:(p.h+q.h)*wall.height/(2*ny),
    };
    if(!visible(texture,box,wall))continue;
    boxes.push(box);
  }
  const peers=[...boxes,...known.filter(o=>o.confidence==='strong')];
  return boxes.filter(o=>peers.some(p=>similar(o,p))&&
    !known.some(p=>abs(p.cx-o.cx)<(p.width+o.width)/2&&abs(p.cy-o.cy)<(p.height+o.height)/2)).slice(0,75);
}

// On a partially visible wall retain only locally corroborated rows.
export function supportedRow(wall:PanoramaWall,texture:PanoramaTexture,boxes:Observation[]){
  const strong=boxes.filter(o=>o.confidence==='strong'&&visible(texture,o,wall));
  return strong.filter(o=>strong.some(p=>similar(o,p)));
}
