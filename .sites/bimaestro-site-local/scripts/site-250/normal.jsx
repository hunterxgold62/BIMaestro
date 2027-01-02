// Standalone entry for the regular Site viewer. No diagnostic controls.
import React from 'react';
import {createRoot} from 'react-dom/client';
import {Vector3} from 'three';
import proj4 from 'proj4';
import {lambert93} from '../../lib/site-cover-tiles';
import '../../app/globals.css';
import './style.css';
import {MepViewer} from '../../components/mep-viewer';

// A smaller local extract can be expanded only if both essential public
// layers are available at the requested scale. Keep them in memory only.
async function district(east,north){
  const r=250,bbox=[east-r,north-r,east+r,north+r,'EPSG:2154'].join(',');
  const geo=proj4(lambert93,'WGS84'), lon=[],lat=[];
  for(let j=0;j<=32;j++)for(let i=0;i<=32;i++){
    const [x,y]=geo.forward([east-r+i*2*r/32,north+r-j*2*r/32]);
    lon.push(x.toFixed(7));lat.push(y.toFixed(7));
  }
  const body=JSON.stringify({lon:lon.join('|'),lat:lat.join('|'),resource:'ign_rge_alti_wld',delimiter:'|',zonly:'true'});
  const signal=AbortSignal.timeout(6000);
  async function get(path,params={}){
    const res=await fetch('https://data.geopf.fr/'+path,{...params,signal,credentials:'omit',referrerPolicy:'no-referrer',redirect:'error'});
    if(!res.ok)throw Error('IGN');
    return res.json();
  }
  const [blocks,surface]=await Promise.all([
    get('wfs/ows?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=BDTOPO_V3:batiment&SRSNAME=EPSG:2154&BBOX='+bbox+'&OUTPUTFORMAT=application/json&COUNT=1000'),
    get('altimetrie/1.0/calcul/alti/rest/elevation.json',{method:'POST',headers:{'Content-Type':'application/json'},body}),
  ]);
  if(!blocks.features?.length||surface.elevations?.length!==1089||surface.elevations.some(x=>!Number.isFinite(x)||x< -500))throw Error('Données IGN incomplètes');
  return {blocks,surface,bbox,body};
}

const message=document.getElementById('local-start')??document.createElement('output');
message.setAttribute('role','status');
message.style.cssText='position:fixed;bottom:16px;left:16px;max-width:min(420px,85vw);padding:10px 14px;background:#fff;color:#173c31;border-radius:8px;box-shadow:0 2px 12px #0002;z-index:450;font:14px/1.5 system-ui';
function status(text){
  message.textContent=text?(__SITE_COMPACT__?'Site v8 · 100 m · ':__SITE_LONG__?'Site v5 · Analyse longue · ':'Site v3 · ')+text:'';
  if(text&&!message.isConnected)document.body.appendChild(message);
  if(!text)message.remove();
}
let framed=false,launch=0;
function onSite({result,error,phase},host,frame){
  if(phase&&result&&!error)window.siteClock?.(phase,result);
  if(error&&!result){status(error);return}
  if(!result||framed)return;
  status('');
  framed=true;
  const homes=!!window.siteSmallExtract;
  const aim=new Vector3(0,(result.center-result.alt+(homes?3:6))/.3048+result.group.position.y,0);
  const span=(homes?69:result.r===100?127:183)/.3048;
  const offset=new Vector3(-.44,.86,1).normalize().multiplyScalar(span/2/Math.tan(host.camera.fov*Math.PI/360));
  frame(aim.clone().add(offset),aim);
}
onSite.streetOptIn=true;
onSite.longStreetSession=__SITE_COMPACT__?'quick':__SITE_LONG__;
onSite.rememberFrame=true;
function showTerrain(){
  const button=document.querySelector('button[aria-label="Terrain"]');
  if(document.querySelector('.viewer-message.error')){status('Le modèle local n’a pas pu être lu.');return}
  if(!button||button.disabled){
    if(performance.now()-launch>=90000){
      status('La vue 3D ne répond pas. Ouvre le fichier HTML dans un navigateur compatible WebGL 2.');
      return;
    }
    requestAnimationFrame(showTerrain);return;
  }
  status('Calcul du terrain et des bâtiments sur '+window.siteRadius+' m…');
  if(button.getAttribute('aria-pressed')!=='true')button.click();
}
async function openSite(){
  const root=document.getElementById('root');
  status('Lecture des données locales…');
  const response=await (__SITE_FILE__?window.siteArchive('/local/meta.json'):fetch('/local/meta.json'));
  const meta=await response.json();
  window.siteRadius=meta.radius;
  window.siteSmallExtract=!meta.fixedRadius&&meta.radius<250;
  if(meta.fixedRadius){
    const seconds=()=> (performance.now()/1000).toLocaleString('fr-FR',{maximumFractionDigits:1})+' s';
    let first;
    window.siteClock=(phase,result)=>{
      if(phase==='volumes'||phase==='roofs'||phase==='complete')first??=seconds();
      if(phase!=='complete')return;
      window.siteClock=undefined;
      status('Volumes en '+first+' · Terrain et toits en '+seconds()+' depuis l’ouverture. Photos en cours de vérification dans Façades.');
      setTimeout(()=>status(''),14000);
    };
  }
  if(window.siteSmallExtract){
    status('Recherche du quartier à 250 m auprès de l’IGN…');
    try{
      window.sitePublicData=await district(meta.east,meta.north);
      window.siteRadius=250;
    }catch{
      // Keep the 75 m selector, terrain and all layers at their true scale.
      window.siteRadius=meta.radius;
    }
  }
  launch=performance.now();
  status('Initialisation de la vue 3D…');
  createRoot(root,{onUncaughtError:err=>status('Impossible de démarrer la vue 3D. '+String(err?.message||err).slice(0,220))})
    .render(<MepViewer observeSite={onSite}/>);
  requestAnimationFrame(showTerrain);
}
if(!__SITE_FILE__&&(location.hash!=='#/atelier-local'||new URLSearchParams(location.search).get('archives-site')!=='1')){
  location.replace('/?archives-site=1#/atelier-local');
}else openSite().catch(err=>status('Impossible de lire les données du quartier. '+String(err?.message||err).slice(0,180)));
