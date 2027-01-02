import {it,expect} from 'vitest';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {Vector3} from 'three';

const folder='../../Site-architecture/Site-250m/';
// Exercise the emitted startup code, including the observer bootstrap inside
// the viewer effect. A module parse or a geometry-only test cannot catch TDZ.
const files=[['Paris-normal.html',250],['Crepy-Pasteur.html',75]];
if(process.env.SITE_COMPACT==='1')files.push(['Site-v8-Paris-100m.html',100]);
for(const [file,radius] of files){
  const long=process.env.SITE_LONG==='1';
  const entry=radius===100?file:long?(radius===75?'Site-v5-Crepy.html':'Site-v5-Paris.html'):process.env.SITE_V3?(radius===75?'Site-v3-Crepy.html':'Site-v3-Paris.html'):file;
  it('initialises the local viewer and camera in '+entry,async()=>{
    const page=readFileSync(folder+entry,'utf8');
    expect(page.includes(radius===100?'<title>Site v8 · 100 m · ':long?'<title>Site v5 · Analyse longue · ':'<title>Site v3 · ')).toBe(true);
    expect(page).toContain('id="local-start"');
    expect(page).not.toContain('live.streetOptIn');
    const js=page.split('<script type="module">')[1].split('</script>')[0];
    const inventory=JSON.parse(page.match(/const data=(\{"\/local\/model\.json".*?\});\s*<\/script>/)[1]);
    const meta=JSON.parse(gunzipSync(Buffer.from(inventory['/local/meta.json'][1],'base64')));
    expect(meta.radius).toBe(radius);
    if(radius===100){
      expect(meta.fixedRadius).toBe(true);
      expect(meta.rawWfs).toBe(57);
      expect(js).toContain('children: [100].map(');
      expect(js).toContain('longSession === "quick" ? 48 : 240');
      expect(js).toContain('!meta.fixedRadius && meta.radius < 250');
      for(const [name,count] of Object.entries(meta.counts)){
        const bytes=gunzipSync(Buffer.from(inventory['/local/'+name+'.bin'][1],'base64'));
        const points=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.length/4);
        const stride=name==='trees'?4:3;
        expect(points.length).toBe(count*stride);
        let extent=0;
        for(let i=0;i<points.length;i+=stride)extent=Math.max(extent,Math.abs(points[i]),Math.abs(points[i+1]));
        expect(extent).toBeLessThanOrEqual(100);
        expect(extent).toBeGreaterThan(99);
      }
    }
    // Run the actual inline archive decoder with a file-like environment.
    const loader=page.slice(page.indexOf('const fail=e=>'),page.indexOf('</script>',page.indexOf('const fail=e=>')));
    const scope={window:{},Uint8Array,Blob,Response,DecompressionStream,atob,addEventListener(){}};
    vm.runInNewContext(loader,scope,{timeout:5000});
    expect(await (await scope.window.siteArchive('/local/meta.json')).json()).toEqual(meta);
    const model=await (await scope.window.siteArchive('/local/model.json')).json();
    expect(model.sharedCoordinates.origin).toHaveLength(3);
    expect(model.positions.length).toBeGreaterThan(0);
    const start=js.indexOf('if (viewerPackage?.preview && observeSite) {');
    const end=js.indexOf('const updateMepState =',start);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    let framed=0;
    const siteHost={current:{camera:{fov:48}}};
    const controls={target:new Vector3(),update(){framed++}};
    const camera={position:new Vector3(),lookAt(){}};
    const context=vm.createContext({Vector3,window:{siteSmallExtract:radius===75},
      status(){},siteHost,controls,camera,viewerPackage:{preview:{}},cancelTravel(){}});
    const frameStart=js.lastIndexOf('function onSite(');
    const frameEnd=js.indexOf('function showTerrain()',frameStart);
    expect(frameStart).toBeGreaterThan(0);
    expect(frameEnd).toBeGreaterThan(frameStart);
    const code='let framed=false,siteHome;\n'+js.slice(frameStart,frameEnd)+'\nconst observeSite=onSite;\n'+js.slice(start,end);
    vm.runInContext(code,context,{timeout:1500});
    const live=siteHost.current;
    expect(live.streetOptIn).toBe(true);
    if(radius===100)expect(live.longStreetSession).toBe('quick');
    else expect(!!live.longStreetSession).toBe(long);
    expect(typeof live.observe).toBe('function');
    expect(typeof live.capture).toBe('function');
    const result={r:radius,center:98.7,alt:98,group:{position:new Vector3()}};
    live.observe({result:null});
    expect(framed).toBe(0);
    live.observe({result});
    live.observe({result});
    expect(framed).toBe(1);
    expect(camera.position.distanceTo(controls.target)*.3048).toBeGreaterThan(40);
    expect(controls.target.y).toBeGreaterThan(0);
    expect(vm.runInContext('siteHome.position',context)).toEqual(camera.position);
    const launch=js.slice(frameEnd,js.indexOf('async function openSite()',frameEnd));
    let active=false,scheduled;
    const button={disabled:true,getAttribute:()=>String(active),click(){active=true}};
    context.performance={now:()=>100};
    context.launch=0;
    context.document={querySelector:s=>s==='button[aria-label="Terrain"]'?button:null};
    context.requestAnimationFrame=fn=>{scheduled=fn};
    vm.runInContext(launch+'\nshowTerrain();',context,{timeout:1000});
    expect(active).toBe(false);
    button.disabled=false;
    scheduled();
    expect(active).toBe(true);
    expect(js.includes('Simuler des fenêtres sans relevé')).toBe(true);
  });
}
