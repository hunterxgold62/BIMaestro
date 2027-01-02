// Compiled only by serve.mjs. Diagnostic replays stay strictly offline.
import {groundGrid} from '../../lib/site-ground';
import {vegetationGrid} from '../../lib/site-cloud-grid';

const load=(name,signal)=>fetch('/local/'+name,{cache:'no-store',signal});
const floats=async name=>new Float32Array(await (await load(name+'.bin')).arrayBuffer());
const meta=load('meta.json').then(r=>r.json());

export async function readGeo(key) {
  const [type,x,y,r]=key.split('/');
  if(type!=='roof-soil-hydro-v6')return;
  const {east,north,radius,noCloud}=await meta;
  if(Math.hypot(+x-east,+y-north)>.01||+r!==radius)return;
  // No pre-binned cloud. Rebuild the ground sample grid and canopy for each run.
  const [ground,roofs,trees]=noCloud?[[],[],[]]:await Promise.all(['ground','roofs','trees'].map(floats));
  const grid=groundGrid(),veg=vegetationGrid();
  for(let i=0;i<ground.length;i+=3)grid.add(ground[i],ground[i+1],ground[i+2]);
  const crown=new Float32Array(3*trees.length/4);
  let length=0;
  for(let i=0;i<trees.length;i+=4){
    const x=trees[i],y=trees[i+1],z=trees[i+2],k=trees[i+3];
    veg.add(x,y,k);
    if(k>=4){crown[length++]=x;crown[length++]=y;crown[length++]=z}
  }
  const {heights,count}=grid.finish(),{classes,vegetationCount}=veg.snapshot();
  return new Blob([new Uint32Array([vegetationCount,count,length/3,0]),classes,heights,crown.subarray(0,length),roofs]);
}
export async function saveGeo(){}
export async function geoFetch(url,init={}){
  init.signal?.throwIfAborted();
  const u=new URL(url),q=u.searchParams;
  const {east,north,radius,orthoWidth=2048}=await meta;
  // Never reuse an archived elevation grid or orthophoto at another scale.
  // Only the normal launcher sets siteRequestRadius. No model data is sent.
  if(typeof window!=='undefined'&&window.siteRequestRadius&&window.siteRequestRadius!==radius){
    if(u.origin!=='https://data.geopf.fr')return new Response(null,{status:404});
    const saved=window.siteRequestRadius===250&&window.sitePublicData;
    if(saved&&u.pathname.includes('/altimetrie/')&&init.body===saved.body)return Response.json(saved.surface);
    if(saved&&q.get('TYPENAMES')==='BDTOPO_V3:batiment'){
      const requested=q.get('BBOX')?.split(','),known=saved.bbox.split(',');
      // Revit feet round-trip to projected metres with tiny rounding noise.
      if(requested?.length===5&&requested[4]===known[4]&&
        requested.slice(0,4).every((v,i)=>Math.abs(+v-Number(known[i]))<.001))
        return Response.json(saved.blocks);
    }
    return fetch(url,{...init,credentials:'omit',referrerPolicy:'no-referrer',redirect:'error'});
  }
  const box=q.get('BBOX')?.split(',').map(Number);
  if(box&&(Math.abs((box[0]+box[2])/2-east)>.01||Math.abs((box[1]+box[3])/2-north)>.01||box[2]-box[0]>2*radius+.01))
    return new Response(null,{status:404});
  const name=q.get('TYPENAMES')?.split(':').pop(),layer=q.get('LAYERS');
  let file;
  if(u.pathname.includes('/altimetrie/'))file='elevation.json';
  if(name==='batiment')file='buildings.json';
  if(name==='troncon_de_route')file='roads.json';
  if(layer?.includes('ORTHOIMAGERY')&&box&&Math.abs(box[2]-box[0]-2*radius)<.01&&+q.get('WIDTH')===orthoWidth)file='ortho.jpg';
  if(+q.get('WIDTH')===radius*4&&box&&Math.abs(box[2]-box[0]-2*radius)<.01&&layer?.includes('LIDAR-HD_'))file=layer.includes('_MNT_')?'MNT.tif':'MNH.tif';
  return file?load(file,init.signal):new Response(null,{status:404});
}
