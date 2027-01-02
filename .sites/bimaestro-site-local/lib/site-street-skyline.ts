import type {PanoramaSurface} from './site-panorama-projection';

// SKY1 stores two row-major Lambert-93 planes at the native 50 cm pitch.
// Rows run north to south. Both values are absolute elevations in centimetres
// above the same local origin; 65535 marks missing data, including at a seam.
const side=800, cells=side*side, extent=200, header=32;
export type Skyline={
  east:number;
  north:number;
  origin:number;
  ground:Uint16Array;
  heights:Uint16Array;
};

export function decodeSkyline(bytes:ArrayBuffer):Skyline{
  const view=new DataView(bytes);
  if(bytes.byteLength!==header+4*cells||view.getUint32(0)!==0x534b5931||view.getUint32(4,true)!==side)
    throw Error('Format de la grille de calage LiDAR invalide.');
  const east=view.getFloat64(8,true),north=view.getFloat64(16,true),origin=view.getFloat64(24,true);
  if(!Number.isFinite(east+north+origin)||origin< -505||origin>=6000)
    throw Error('Repère de calage LiDAR invalide.');
  const ground=new Uint16Array(cells),heights=new Uint16Array(cells);
  for(let i=0;i<cells;i++){
    ground[i]=view.getUint16(header+2*i,true);
    heights[i]=view.getUint16(header+2*(cells+i),true);
  }
  return {east,north,origin,ground,heights};
}

function interpolate(values:Uint16Array,i:number,u:number,v:number){
  const a=values[i],b=values[i+1],c=values[i+side],d=values[i+side+1];
  if(Math.max(a,b,c,d)===65535)return NaN;
  return ((a*(1-u)+b*u)*(1-v)+(c*(1-u)+d*u)*v)/100;
}

// The normal Site patch is authoritative. Complete only its missing samples
// in the temporary panorama frame; do not extend the terrain or model itself.
export function fillSkyline(
  skyline:Skyline,
  surface:PanoramaSurface,
  site:{east:number;north:number;r:number;alt:number},
  base:number,
):void{
  const {size:n,r,heights}=surface;
  if(!Number.isFinite(base+site.alt+site.east+site.north+surface.east+surface.north)||
     !(site.r>0&&site.r<=100&&n>0&&r>0)||heights.length!==n*n||
     Math.hypot(site.east-skyline.east,site.north-skyline.north)>.01)return;
  const ground=surface.ground??=new Float32Array(n*n).fill(NaN);
  if(ground.length!==heights.length)return;
  const dx=surface.east-skyline.east,dy=surface.north-skyline.north;
  const step=2*r/n,datum=skyline.origin-site.alt-base;
  for(let k=0;k<heights.length;k++){
    if(Number.isFinite(ground[k])&&Number.isFinite(heights[k]))continue;
    const x=dx+(k%n+.5)*step-r,y=dy+r-(Math.floor(k/n)+.5)*step;
    if(Math.max(Math.abs(x),Math.abs(y))>extent)continue;
    const u=Math.max(0,Math.min(side-1,(x+extent)*2-.5));
    const v=Math.max(0,Math.min(side-1,(extent-y)*2-.5));
    const col=Math.min(side-2,Math.floor(u)),row=Math.min(side-2,Math.floor(v));
    const i=row*side+col;
    const z=datum+interpolate(skyline.ground,i,u-col,v-row);
    if(!Number.isFinite(z))continue;
    if(!Number.isFinite(ground[k]))ground[k]=z;
    if(Number.isFinite(heights[k]))continue;
    const top=datum+interpolate(skyline.heights,i,u-col,v-row);
    if(Number.isFinite(top)&&top>=z)heights[k]=ground[k]+(top-z);
  }
}
