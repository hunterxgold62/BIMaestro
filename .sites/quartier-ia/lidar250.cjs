'use strict';
// Re-run the local Site facade evidence scan on the larger class-6 archive.
// Ground evidence is the original class-2 sample in the ±150 m square only.
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib');
const req=require('node:module').createRequire(path.join(__dirname,'../bimaestro-site-local/package.json'));
const j=req('jiti').createJiti(path.join(__dirname,'../bimaestro-site-local/package.json'),{fsCache:false});
const {scanFacades,eaves}=j('./lib/site-facade-auto.ts');
const {detectAccess}=j('./lib/site-facade-access.ts');
const {roofIndex}=j('./lib/site-cloud-index.ts');
const {buildDistrict}=require('./geometry.cjs');
const read=f=>fs.readFileSync(path.resolve(__dirname,f),'utf8');
const xyz=b=>new Float32Array(b.buffer,b.byteOffset,b.byteLength/4);
const round=x=>Math.round(x*1000)/1000;
const ft=.3048;
async function go(){
 const {site,stats}=await buildDistrict();
 const ref=JSON.parse(read('../../Site-architecture/Halle-automatique.bimaestro-site.json'));
 const arch=read('../../Site-architecture/Site-250m/Site-v5-Paris.html');
 const inv=JSON.parse(arch.match(/const data=(\{"\/local\/model\.json".*?\});\s*<\/script>/)[1]);
 const ground=xyz(zlib.gunzipSync(Buffer.from(inv['/local/ground.bin'][1],'base64')));
 const points=xyz(fs.readFileSync(process.argv[2]));
 if(points.length!==1517037*3||Math.hypot(site.east-652967.956,site.north-6859507.867)>.001)throw Error('Archive ou centre incompatibles');
 const {east,north}=site;
 let within=0;
 for(let k=0;k<points.length;k+=3){
    points[k]+=652967.956-east;points[k+1]+=6859507.867-north;
    if(Math.hypot(points[k],points[k+1])<=250)within++;
 }
 const cloud=roofIndex([points]);
 const ids=new Set(site.ids);
 const blocks=site.blocks.filter(b=>ids.has(b.id));
 const alt=ref.registration.alt;
 const scan={rows:[],walls:0,returns:0,truncated:false};
 for(let i=0;i<blocks.length;i+=40){
    const chunk=await scanFacades({...site,alt,blocks:blocks.slice(i,i+40)},cloud,new AbortController().signal);
    scan.truncated||=chunk.truncated;scan.rows.push(...chunk.rows);
    scan.walls+=chunk.walls;scan.returns+=chunk.returns;
 }
 const access=[...detectAccess(blocks,east,north,ground,points)];
 const old=ref.buildings.filter(b=>b.facadeEvidence?.elements?.length);
 // Compare the actual 3D span. A detailed outline can split a longer
 // cadastral wall into subsegments with different local coordinate origins.
 const overlap=(e,f,w,v)=>{
   const x=w.east-v.east+e.cx*w.ux-f.cx*v.ux,y=w.north-v.north+e.cx*w.uy-f.cx*v.uy;
   return Math.abs(w.ux*v.ux+w.uy*v.uy)>.99&&Math.abs(x*w.uy-y*w.ux)<.4&&
     Math.abs(x*w.ux+y*w.uy)<(e.width+f.width)/2+.2&&Math.abs(e.cy-f.cy)<.6;
 };
 const extra=[];
 let n=0;
 for(const {buildingId,architecture:{proof}} of scan.rows){
   const prior=old.find(b=>b.id===buildingId)?.facadeEvidence;
   for(const e of proof.elements){
     n++;const wall=e.hostWall??proof.wall;
     if(!prior?.elements.some(u=>overlap(e,u,wall,u.hostWall??prior.wall)))
       extra.push({buildingId,wall,element:e});
   }
 }
 // Audit vertical sampling. Exclude the last metre below the eave and
 // the first metre above ground. An empty cell is never proof of a window.
 const samples=[];
 for(const b of blocks){
   const eave=eaves(b),base=alt+b.base*ft;
   for(const ring of b.rings)for(let i=0;i<ring.length;i++){
     const [a,c]=ring[i],[d,e]=ring[(i+1)%ring.length],x=(a+d)*.5,y=(c+e)*.5;
     const w=Math.hypot(d-a,e-c),h=Math.min(eave([a,c]),eave([d,e]));
     if(w<5||h<5||Math.hypot(x,y)>250)continue;
     const ux=(d-a)/w,uy=(e-c)/w;
     const pts=[],cells=new Set();let ext=0;
     cloud.visit(Math.min(a,d)-.6,Math.min(c,e)-.6,Math.max(a,d)+.6,Math.max(c,e)+.6,(u,v,z)=>{
        const along=(u-a)*ux+(v-c)*uy,depth=(u-a)*uy-(v-c)*ux,height=z-base;
        if(Math.abs(depth)>.45||along<.5||along>w-.5||height<1||height>h-1)return;
        pts.push([along,height,depth]);cells.add(Math.floor((along-.5)*2)*1000+Math.floor((height-1)*2));
        if(Math.abs(u)>150||Math.abs(v)>150)ext++;
     });
     const total=Math.ceil((w-1)*2)*Math.ceil((h-2)*2);
     samples.push({id:b.id,center:[round(x),round(y)],width:round(w),height:round(h),points:pts.length,outsideSmall:ext,cells:cells.size,total,coverage:round(cells.size/total)});
   }
 }
 samples.sort((a,b)=>b.coverage-a.coverage);
 const summary={radius:site.r,blocks:blocks.length,class6:points.length/3,within,class2:ground.length/3,groundExtent:'±150 m, carré',scanWalls:scan.walls,stripReturns:scan.returns,scanTruncated:scan.truncated,buildingsWithRelief:scan.rows.length,reliefs:n,additional:extra.length,accesses:access.length,
 samplingWalls:samples.length,withAny:samples.filter(s=>s.points).length,overHalf:samples.filter(s=>s.coverage>=.5).length,overQuarter:samples.filter(s=>s.coverage>=.25).length,median:samples[Math.floor(samples.length/2)].coverage,max:samples[0].coverage};
 console.log(summary);console.log('Passages',access.map(([id])=>id));console.log('Suppléments',extra.map(t=>[t.buildingId,t.element.kind]).slice(0,20));
 fs.writeFileSync(path.join(__dirname,'lidar250.json'),JSON.stringify({summary,east,north,campus:stats.campusIds,access,extra,rows:scan.rows,samples},null,2));
}
go().catch(e=>{console.error(e);process.exitCode=1});
