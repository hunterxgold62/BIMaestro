import { useEffect, useRef, useState } from 'react';
import { districtTargets, type Target } from '../lib/site-street';
import { analyze } from './site-street';
import { cityModels } from '../lib/site-city-models';
import {useCityImport} from './site-city-import';
import {mergeCity} from '../lib/site-city-import';
import {
  isOpening,
  isPassage,
  makeSurvey,
  maxWalls,
  traceFeature,
  type Category,
  type Feature,
  type Level,
} from '../lib/site-architecture';
import type { Survey } from '../lib/site-bays';
import type { Survey as Analysis } from '../lib/site-panorama-detect';
import type { loadSite } from '../lib/site-context';

type Site = Awaited<ReturnType<typeof loadSite>>;
type Candidate = {
  target: Target;
  data: Analysis;
  selection: (Feature & { enabled: boolean })[];
};
type Props = {
  site: Site | null;
  simulateLayout?: boolean;
  offline?: boolean;
  disabled: boolean;
  projectKey?: string;
  sessionKey?: object;
  longSession?: boolean|'quick';
  apply: (rows: Survey[],automatic?:boolean) => Site['blocks'];
};

import { facadeLines } from '../lib/site-facade-lines';
import { facadeArches } from '../lib/site-facade-arches';
import {observedJoinery} from '../lib/site-facade-joinery';
import {estimatedFacades} from '../lib/site-facade-estimate';
import {mergedSurveys, readStreetPreference, streetBatch, streetBudgets, type StreetBudget} from '../lib/site-street-batch';
import {observeWall,photoSurveys,type PhotoObservation} from '../lib/site-facade-photo-auto';
import {streetSession} from '../lib/site-street-session';
import {streetProgress,scanStreet,selectedWalls,progressSummary,type StreetProgress} from '../lib/site-street-progress';
import {decodeSkyline,type Skyline} from '../lib/site-street-skyline';

async function localSkyline(signal:AbortSignal){
  const archive=(window as Window & {siteArchive?:(path:string,opts:{signal:AbortSignal})=>Promise<Response>}).siteArchive;
  if(!archive)return;
  const response=await archive('/local/skyline.bin',{signal});
  if(!response.ok)throw Error('Contexte LiDAR absent');
  return decodeSkyline(await response.arrayBuffer());
}
const categories: Category[] = [
  'fenêtre',
  'porte',
  'vitrine',
  'enseigne',
  'corniche',
  'balcon',
  'pilier',
  'appui',
  'encadrement',
  'garde-corps',
  'colonne',
  'volet',
  'soubassement',
  'moulure',
  'auvent',
];
const licence =
  'https://alliance.numerique.gouv.fr/licence-ouverte-open-licence/';
function key(t: Target) {
  return [
    t.buildingId,
    t.wall.east,
    t.wall.north,
    ...t.views.map((v) => v.id),
  ].join('/');
}
function photoPoint(el: HTMLElement, x: number, y: number) {
  const box = el.getBoundingClientRect();
  return [(x - box.left) / box.width, (y - box.top) / box.height];
}

export function useArchitecture({ site, disabled, apply,projectKey,sessionKey,offline=false,simulateLayout=false,longSession=false }: Props) {
  const [level, setLevel] = useState<Level|0>(0);
  const {controls:cityControls,dataset}=useCityImport(site,disabled);
  const [busy, setBusy] = useState(false);
  const [status, message] = useState('');
  const [radius, setRadius] = useState(100);
  const [ids, setIds] = useState<string[]>([]);
  const [limit, setLimit] = useState(4);
  const [items, setItems] = useState<Candidate[]>([]);
  const [index, setIndex] = useState(0);
  const [installed, setInstalled] = useState<Survey[]>([]);
  const [original, compare] = useState(false);
  const [kind, tool] = useState<Category | ''>('');
  const [depth, setDepth] = useState(10);
  const [rise, setRise] = useState(0);
  const [band, setBand] = useState(0);
  const [court, setCourt] = useState(0);
  const [bars, setBars] = useState(0);
  const [rolling,setRolling]=useState(false);
  const [across, setAcross] = useState(0);
  const [up, setUp] = useState(0);
  const [exit, confirmExit] = useState(false);
  const [start, point] = useState<number[]>();
  const controller = useRef<AbortController | null>(null);
  const finishEarly=useRef<AbortController|null>(null);
  const continuation=useRef<{group:object;state:StreetProgress;skyline?:Skyline}|null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const current = items[index];
  const image = current?.data.texture;
  const wall = current?.target.wall;
  const stop = () => controller.current?.abort();
  useEffect(() => {
    pictureRun.current=null;
    continuation.current=null;
    saveReports(undefined);
    summarize('');
    message('');
    setItems([]);
    setIndex(0);
    setIds([]);
    setInstalled([]);
    setBusy(false);
    setLevel(0);
    setRadius(Math.min(100, site?.r ?? 100));
    compare(false);
    tool('');
    point(undefined);
    return () => {
      controller.current?.abort();
      controller.current = null;
    };
  }, [site?.group]);
  useEffect(() => {
    if (disabled) stop();
  }, [disabled]);
  useEffect(() => {
    if (!canvas.current || !image) return;
    const c = canvas.current;
    c.width = image.width;
    c.height = image.height;
    c.getContext('2d')?.putImageData(
      new ImageData(
        new Uint8ClampedArray(image.pixels),
        image.width,
        image.height,
      ),
      0,
      0,
    );
  }, [image, level, disabled]);
  const photoKey=!offline&&projectKey?'bimaestro:facade-auto:panoramax:'+projectKey:'';
  const estimateKey=!offline&&projectKey?'bimaestro:facade-auto:estimated:'+projectKey:'';
  const scope=projectKey||sessionKey;
  const [preferences,setPreferences]=useState<{
    scope?:string|object;
    pictures:boolean;
    budget:StreetBudget;
    estimates:boolean;
  }>();
  const loaded=preferences!=null&&preferences.scope===scope;
  const pictures=!offline&&loaded&&preferences.pictures;
  const budget=loaded?preferences.budget:6;
  const estimates=loaded?preferences.estimates:true;
  const [retry,restart]=useState(0);
  const pictureRun=useRef<object|null>(null);
  const installRef=useRef(apply);
  const [statistics,summarize]=useState('');
  type Report=ReturnType<typeof photoSurveys>;
  const [reports,saveReports]=useState<{group:object;single:Report;multiple?:Report}>();
  const applied=useRef<{group:object;estimates:boolean;simulateLayout:boolean;reports?:typeof reports;dataset?:typeof dataset}|null>(null);
  useEffect(()=>{installRef.current=apply},[apply]);
  useEffect(()=>{
    let permission:StreetBudget|null=longSession&&!offline?(longSession==='quick'?48:240):null,enabled=true;
    try {
      if(photoKey)permission=readStreetPreference(localStorage.getItem(photoKey));
      if(estimateKey)enabled=localStorage.getItem(estimateKey)!=='no';
    } catch { /* Local analysis remains available without storage. */ }
    setPreferences({scope,pictures:permission!=null,budget:permission??6,estimates:enabled});
    continuation.current=null;
    saveReports(undefined);
    pictureRun.current=null;
    applied.current=null;
  },[scope,photoKey,estimateKey,longSession,offline]);

  // Rebuild solely from the independent observations. A toggle never feeds
  // an estimated row into a later scan and never requests photographs.
  useEffect(()=>{
    if(!site||level!==0){applied.current=null;return}
    if(disabled||!loaded)return;
    const previous=applied.current;
    if(previous?.group===site.group&&previous.estimates===estimates&&previous.simulateLayout===simulateLayout&&previous.reports===reports&&previous.dataset===dataset)return;
    const lidar=site.autoScan.rows;
    const photos=reports?.group===site.group?reports:undefined;
    const single=mergedSurveys(lidar,photos?.single.rows??[]);
    let active=photos?.single;
    let fallback=false;
    const display=()=>{
      if(estimates){
        try {
          active=photos?.multiple??photos?.single;
          const source=mergedSurveys(lidar,active?.rows??[]);
          // Keep the scanner's proof objects independent of the estimate,
          // including the shared references from openings to proof elements.
          const revised=estimatedFacades({
            accesses:site.autoScan.accesses,
            east:site.east,north:site.north,r:site.r,groundAt:site.groundAt,
            blocks:site.blocks.map(b=>({...b})),
          },structuredClone(source),simulateLayout);
          return installRef.current(mergeCity(revised,dataset),true);
        } catch {
          fallback=true;
          active=photos?.single;
        }
      }
      return installRef.current(mergeCity(single,dataset),true);
    };
    const blocks=display();
    applied.current={group:site.group,estimates,simulateLayout,reports,dataset};
    const installedFeatures=blocks.flatMap(b=>b.architecture?.elements??[]);
    const cityCount=installedFeatures.filter(f=>f.status==='map'&&isOpening(f.kind)).length;
    const learned=installedFeatures.filter(f=>f.segmented&&isOpening(f.kind)).length;
    const local=installedFeatures.filter(f=>f.localPair&&isOpening(f.kind)).length;
    const mono=installedFeatures.filter(f=>f.monoDepth!=null&&f.depthStatus==='estimated').length;
    const photographed=new Set(blocks.filter(b=>b.architecture?.sources.length).map(b=>b.id));
    const features=blocks.flatMap(b=>b.architecture?.elements??[])
      .filter(e=>e.status==='photograph');
    const synthetic=blocks.flatMap(b=>b.architecture?.elements??[]).filter(e=>e.status==='estimated');
    const crossings=blocks.filter(b=>b.architecture?.estimatedAccess).length;
    const aligned=blocks.reduce((sum,b)=>sum+(b.architecture?.elements.filter(e=>
      e.kind==='fenêtre'&&e.fittedFrom).length??0),0);
    const observed=features.filter(f=>isOpening(f.kind)).length;
    const contours=synthetic.filter(f=>f.imageContour&&isOpening(f.kind)).length;
    const offered=active?.rows.reduce((n,r)=>n+(r.architecture?.proof.elements.filter(f=>
      (f.status==='photograph'||f.imageContour)&&isOpening(f.kind)).length??0),0)??0;
    const lines=[
      !simulateLayout && !blocks.some(b=>b.detail?.bays.length||b.architecture?.elements.some(f=>isOpening(f.kind))) &&
        (active?'Aucune baie intégrée à la maquette.':'Aucune baie issue du LiDAR.'),
      crossings>0 && (crossings===1?'1 passage estimé par LiDAR':crossings+' passages estimés par LiDAR'),
      estimates && (fallback?'Estimations indisponibles, observations conservées.':
        synthetic.length+' reliefs estimés'),
      active && (photographed.size+' bâtiments sur photos'),
      active && (observed+' baies observées'),
      aligned>0 && (aligned+' fenêtres harmonisées'),
      active && (contours+' baies estimées par contours'),
      learned>0&&('dont '+learned+' par segmentation'),
      local>0&&('dont '+local+' par recalage local'),
      mono>0&&(mono+' profondeurs estimées sur une vue'),
      cityCount>0&&(cityCount+' ouvertures CityJSON'),
      offered>0&&!observed&&!contours&&'Les baies trouvées sur les photos n’ont pas été intégrées à la géométrie.',
      active && (features.filter(f=>isPassage(f.kind)).length+' traversées estimées'),
    ];
    summarize(lines.filter(Boolean).join(' · '));
  },[site?.group,level,disabled,loaded,estimates,simulateLayout,reports,dataset]);

  useEffect(()=>{
    if(!site||level!==0||disabled||!pictures||pictureRun.current===site.group)return;
    const ctrl=new AbortController();
    controller.current=ctrl;
    const limits=streetBudgets[budget];
    // Keep multi-view scoring, live preview and the JPEG cache when the
    // local 100 m file starts with a shorter time budget.
    const long=budget===240||longSession==='quick', startedAt=Date.now();
    const label=budget===240?'Analyse longue':'Analyse automatique';
    const finish=new AbortController();
    finishEarly.current=finish;
    const deadline=AbortSignal.any([finish.signal,AbortSignal.timeout(limits.duration)]);
    const signal=AbortSignal.any([ctrl.signal,deadline]);
    const elapsed=()=>{
      const secs=Math.max(0,Math.floor((Date.now()-startedAt)/1000));
      return Math.floor(secs/60)+' min '+String(secs%60).padStart(2,'0')+' s';
    };
    async function run(s:Site){
      setBusy(true);
      message('Recherche automatique des vues de rue…');
      const quick=longSession==='quick';
      const sessions:ReturnType<typeof streetSession>[]=[];
      let phase='catalogue';
      try{
        if(!s.aboveAt){
          pictureRun.current=s.group;
          message('Hauteurs LiDAR absentes. Le recalage automatique des photos est indisponible sur cette zone.');
          return;
        }
        const catalogue=()=>districtTargets(s,signal,
          (i,n)=>{if(!signal.aborted)message('Panoramax · '+i+' / '+n+' secteurs')},
          {radius:Math.min(limits.radius,s.r),courtyard:true,long,...(quick?{quick:true}:{})});
        const scan=s.autoScan;
        const priors=new Map(scan.rows.map(row=>[row.buildingId,row.architecture?.proof]));
        let last=0,painted=0;
        const install=(observed:readonly PhotoObservation[])=>{
          if(ctrl.signal.aborted||controller.current!==ctrl||!observed.length||(!quick&&observed.length===painted))return;
          const copy=observed.slice();
          const single=photoSurveys(s,copy,scan.rows);
          let multiple:Report|undefined;
          try{multiple=photoSurveys(s,copy,scan.rows,true)}
          catch{ /* Retain paired observations if the optional geometry fails. */ }
          saveReports({group:s.group,single,multiple});
          painted=observed.length;
          last=Date.now();
        };
        if(quick){
          let plan=continuation.current;
          if(!plan||plan.group!==s.group||!plan.state.pending.length){
            const [cat,skyline]=await Promise.all([catalogue(),localSkyline(signal).catch(()=>undefined)]);
            signal.throwIfAborted();
            plan={group:s.group,state:streetProgress(s,cat,scan.rows),skyline};
            continuation.current=plan;
          }
          const {state,skyline}=plan;
          phase='photos';
          const slots=(navigator.hardwareConcurrency??1)>=4?2:1;
          for(let i=0;i<slots;i++)sessions.push(streetSession(skyline,true));
          const context=skyline?'':' · Contexte LiDAR limité';
          let dirty=false;
          const paint=()=>{
            if(!dirty)return;
            install(selectedWalls(state));
            dirty=false;
          };
          await scanStreet(s,state,budget,slots,ctrl.signal,deadline,
            (target,pair,slot,report)=>sessions[slot].analyze(s,target,pair,priors.get(target.buildingId),report),
            (i,n,changed)=>{
              if(ctrl.signal.aborted)return;
              dirty||=changed;
              if(dirty&&(!painted||state.results.size-painted>=4||Date.now()-last>=25000)){
                try{paint()}catch{ /* Try again with the final geometry. */ }
              }
              message(label+' · '+elapsed()+' · '+i+' / '+n+' paires au plus · '+progressSummary(state)+context);
            });
          ctrl.signal.throwIfAborted();
          phase='geometry';
          paint();
          pictureRun.current=s.group;
          message([finish.signal.reason==='stop'?'Analyse arrêtée':deadline.aborted?'Délai atteint':'Analyse terminée',
            elapsed(),progressSummary(state)+context,
            state.pending.length>0&&(state.pending.length===1?'1 paire restante':state.pending.length+' paires restantes')+' dans cet onglet',
          ].filter(Boolean).join(' · '));
          return;
        }
        const {queue,failed}=await catalogue();
        const session=streetSession();
        sessions.push(session);
        phase='photos';
        const batch=await streetBatch<PhotoObservation>(s,queue,scan.rows,budget,ctrl.signal,deadline,
          async (target,pair,i,n)=>{
            if(Date.now()-startedAt>=limits.duration){finish.abort('deadline');return}
            pair.throwIfAborted();
            message(label+' · '+elapsed()+' · paire '+i+' / '+n+
              (long?' au plus · '+painted+' recalées au dernier affichage':''));
            if(long)return session.analyze(s,target,pair,priors.get(target.buildingId));
            const data=await analyze(s,target,pair,4);
            pair.throwIfAborted();
            return observeWall(target,data);
          },long?(observed)=>{
            if(!painted||observed.length-painted>=(budget===240?12:4)||Date.now()-last>=(budget===240?60_000:25_000)){
              try{install(observed)}catch{ /* Keep the last complete geometry until the next pass. */ }
            }
          }:undefined);
        ctrl.signal.throwIfAborted();
        install(batch.observed);
        pictureRun.current=s.group;
        message([
          long&&(label+' · '+elapsed()+'.'),
          !queue.length?'Aucune paire de vues exploitable.':
            batch.observed.length+' paires recalées sur '+batch.attempted+' tentatives.',
          batch.retries>0&&batch.retries+' secondes paires testées.',
          batch.timedOut&&(finish.signal.reason==='stop'?'Analyse arrêtée, résultats partiels conservés.':'Délai atteint, résultats partiels conservés.'),
          !batch.timedOut&&(failed>0||batch.failed>0)&&'Certaines vues sont indisponibles.',
        ].filter(Boolean).join(' '));
      }catch(error){
        if(!ctrl.signal.aborted){
          pictureRun.current=s.group;
          message(finish.signal.reason==='stop'?'Analyse arrêtée. Résultats locaux conservés.':
            phase==='catalogue'?(deadline.aborted||error instanceof Error&&error.name==='TimeoutError'?
              'Catalogue Panoramax hors délai. Aucune photo analysée.':'Catalogue Panoramax indisponible. Aucune photo analysée.'):
            phase==='geometry'?'Intégration des façades impossible. Dernier affichage conservé.':
              'Traitement des vues interrompu. Dernier affichage conservé.');
        }
      }finally{
        for(const session of sessions)session.close();
        if(finishEarly.current===finish)finishEarly.current=null;
        if(controller.current===ctrl){setBusy(false);controller.current=null}
      }
    }
    void run(site);
    return ()=>{ctrl.abort();if(controller.current===ctrl){controller.current=null;setBusy(false)}};
  },[site?.group,level,disabled,pictures,photoKey,budget,retry,longSession]);

  function stopPictures(){
    if(level===0&&finishEarly.current){finishEarly.current.abort('stop');return}
    if(site&&level===0){
      pictureRun.current=site.group;
      message('Analyse des vues arrêtée.');
    }
    stop();
  }

  function downloadProgress(){
    const plan=continuation.current;
    if(!plan||plan.group!==site?.group)return;
    const {state}=plan;
    const blob=new Blob([JSON.stringify({
      version:8,radius:site.r,display:statistics,summary:progressSummary(state),
      photos:state.photos,targets:state.walls,remaining:state.pending.length,
      note:'Centres de murs en mètres par rapport au centre du site. Les tentatives sont comptées avant fusion et découpe.',
      attempts:state.attempts,
    },null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob);
    const link=document.createElement('a');
    link.href=url;link.download='Site-v8-bilan-facades.json';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),30_000);
  }

  function allowPhotos(yes:boolean,limit:StreetBudget) {
    if(!yes){
      stop();
      continuation.current=null;
      saveReports(undefined);
      message('');
    }
    pictureRun.current=null;
    setPreferences({scope,pictures:yes,budget:limit,estimates});
    try{
      if(photoKey)localStorage.setItem(photoKey,!yes?'no':limit===6?'yes':'yes:'+limit);
    }catch{ /* Session only. */ }
  }

  const automaticControls=level===0&&(
    <div className="district-option">
      <label>Reliefs estimés
        <input type="checkbox" checked={estimates} disabled={disabled||!loaded}
          onChange={e=>{
            const yes=e.target.checked;
            setPreferences({scope,pictures,budget,estimates:yes});
            try{if(estimateKey)localStorage.setItem(estimateKey,yes?'yes':'no')}catch{/* session only */}
          }}/>
      </label>
      <small>{simulateLayout?'Les ouvertures simulées ne sont pas un relevé.':estimates?'Les profondeurs et finitions peuvent être estimées sur les éléments repérés. Les façades sans indice restent pleines.':'Seules les observations sont conservées.'}</small>
      {offline?<small>Archives locales · sans vues de rue</small>:<>
      <label>Analyser les vues Panoramax {photoKey?'à chaque chargement':'pour cette session'}
        <input type="checkbox" checked={pictures} disabled={disabled||!loaded}
          onChange={e=>allowPhotos(e.target.checked,budget)}/>
      </label>
      <small>Panoramax reçoit la zone de recherche. Traitement local de {budget} paires au maximum.</small>
      </>}
      {pictures&&budget===240&&<small>Mode long · 45 min maximum. Le quartier reste navigable. Arrêter conserve les résultats obtenus. Garde cet onglet ouvert.</small>}
      {pictures&&longSession==='quick'&&budget!==240&&<small>Photos · {streetBudgets[budget].duration/1000} s maximum. Le quartier reste navigable. Les résultats partiels sont conservés à l’arrêt.</small>}
      {pictures&&<label>Limite par analyse
        <select disabled={busy||disabled} value={budget} onChange={e=>allowPhotos(true,Number(e.target.value) as StreetBudget)}>
          {([6,12,24,48,240] as const).filter(n=>n!==48||longSession==='quick').map(n=><option key={n} value={n}>{n===240?'Long · ':''}{n} paires · {Math.min(streetBudgets[n].radius,site?.r??streetBudgets[n].radius)} m max.</option>)}
        </select>
      </label>}
      {busy&&<button type="button" onClick={stopPictures}>Arrêter l’analyse des vues</button>}
      {pictures&&!busy&&site&&status&&<button type="button" disabled={disabled}
        onClick={()=>{pictureRun.current=null;restart(n=>n+1)}}>
        {continuation.current?.state.pending.length?'Continuer avec les vues restantes':'Relancer l’analyse des vues'}</button>}
      {site&&statistics&&<small role="status">{statistics}</small>}
      {status&&<small role="status">{status}</small>}
      {longSession==='quick'&&pictures&&!busy&&continuation.current&&
        <button type="button" onClick={downloadProgress}>Télécharger le bilan sans photos</button>}
      {cityControls}
    </div>
  );
  function reset(next: Level|0) {
    pictureRun.current=null;
    continuation.current=null;
    saveReports(undefined);
    summarize('');
    if(next!==0)apply([],false);
    setInstalled([]);
    compare(false);
    setLevel(next);
    message('');
    tool('');
    point(undefined);
    confirmExit(false);
    if (next <= 1 || next === 4 || level === 4) {
      setItems([]);
      setIndex(0);
    }
  }
  async function search() {
    if (!site || disabled || controller.current || !level || level === 1) return;
    const ctrl = (controller.current = new AbortController()),
      signal = ctrl.signal;
    let attempts = 0,
      success = 0,
      errors = 0,
      skipped = 0,
      reason = '';
    const known = new Set(items.map((item) => key(item.target)));
    try {
      setBusy(true);
      message('Recherche de panoramas IGN…');
      const scan = await districtTargets(
        site,
        signal,
        (i, n) => message('Panoramax · ' + i + ' / ' + n + ' secteurs'),
        ids.length ? { buildingIds: ids } : { radius },
      );
      signal.throwIfAborted();
      for (const target of scan.queue) {
        if (known.has(key(target))) {
          skipped++;
          continue;
        }
        if (attempts * 2 >= limit || items.length + success >= maxWalls) break;
        message(
          'Recalage · paire ' +
            ++attempts +
            ' sur ' +
            Math.min(limit / 2, scan.queue.length),
        );
        try {
          const data = await analyze(site, target, signal, level);
          signal.throwIfAborted();
          if (!data.texture) {
            reason = data.message;
            continue;
          }
          makeSurvey(target, data, [], 2);
          const selection:Candidate['selection'] = data.openings.map((o) => ({
            ...o,
            kind: 'fenêtre' as const,
            enabled: o.confidence === 'strong',
          }));
          if(level>=3 && data.texture)
            for(const f of observedJoinery(data.texture,target.wall,selection.filter(f=>f.enabled)))
              selection.push({...f,enabled:false});
          if(level>=3 && data.texture)
            for(const f of facadeLines(data.texture,target.wall,data.openings))
              selection.push({...f,enabled:false});
          if(level===4 && data.texture)
            for(const f of facadeArches(data.texture,target.wall))
              selection.push({...f,enabled:false});
          setItems((prev) => [...prev, { target, data, selection }]);
          if (!success) {
            setIndex(items.length);
            point(undefined);
          }
          known.add(key(target));
          success++;
        } catch {
          signal.throwIfAborted();
          errors++;
        }
      }
      message(
        (success
          ? success + ' façade(s) à vérifier.'
          : reason ||
            (errors
              ? 'Photos indisponibles.'
              : skipped
                ? 'Vues déjà examinées.'
                : 'Aucune paire IGN admissible dans cette zone.')) +
          (scan.failed || errors ? ' Recherche partielle.' : ''),
      );
    } catch {
      if (!signal.aborted)
        message('Catalogue indisponible. Le modèle reste accessible.');
    } finally {
      if (controller.current === ctrl) {
        controller.current = null;
        setBusy(false);
        if (signal.aborted)
          message(
            'Recherche arrêtée. Les résultats disponibles sont conservés.',
          );
      }
    }
  }
  function change(selection: Candidate['selection']) {
    setItems((prev) =>
      prev.map((c, i) => (i === index ? { ...c, selection } : c)),
    );
  }
  function install() {
    if(!level)return;
    try {
      const features = current.selection
        .filter((f) => f.enabled)
        .map(({ enabled, ...f }) => isPassage(f.kind)&&f.confidence==='review'
          ? {...f,confirmedExit:exit,courtDistance:court||undefined} : f);
      const row = makeSurvey(current.target, current.data, features, level, true);
      const next = [
        ...installed.filter((r) => r.buildingId !== row.buildingId),
        row,
      ];
      const result = apply(next).find((b) => b.id === row.buildingId);
      if (!result?.architecture) {
        apply(original ? [] : installed);
        message('Mur incompatible avec la coque. Façade précédente conservée.');
        return;
      }
      setInstalled(next);
      compare(false);
      message(
        level === 2
          ? 'Texture appliquée.'
          : result.architecture.elements.length +
              ' / ' +
              features.length +
              ' éléments intégrés. Vérifie les positions en 3D.',
      );
    } catch (e) {
      message(e instanceof Error ? e.message : 'Contour incompatible.');
    }
  }
  const eligible =
    site?.blocks.filter(
      (b) => !b.lidarKind && !b.light && b.id.startsWith('BATIMENT'),
    ) ?? [];
  const active = installed.some(
    (s) => s.buildingId === current?.target.buildingId,
  );
  const catalogues = cityModels(site?.location ?? []);
  const found=site?.autoScan.rows.map(row=>({id:row.buildingId,architecture:row.architecture?.proof}))
    .filter(b=>b.architecture?.method==='IGN LiDAR HD · automatique')??[];
  const features=found.flatMap(b=>b.architecture!.elements).filter(f=>f.status==='lidar');
  const pending=found.filter(b=>b.architecture?.courtCandidate);
  const controls = site && !!eligible.length && (
    <div className="site-architecture">
      <label>
        Niveau de détail
        <select
          aria-label="Enrichissement architectural"
          disabled={disabled || busy}
          value={level}
          onChange={(e) => reset(Number(e.target.value) as Level|0)}
        >
          <option value="0">Automatique · Reliefs 3D</option>
          <option value="1">1 · Standard</option>
          <option value="2">2 · Textures réalistes</option>
          <option value="3">3 · Reconstruction architecturale</option>
          <option value="4">4 · Multivue expérimentale</option>
        </select>
      </label>
      {level===0&&<>
        <small role="status">{site.autoScan.failed?'Analyse LiDAR indisponible.':!site.cloudPoints?
          'Aucune observation LiDAR du bâti disponible.':
          site.autoScan.walls+' pans analysés · '+features.length+' indices LiDAR sur '+found.length+' bâtiments.'}
          {site.autoScan.truncated&&' Budget atteint, couverture partielle.'}
        </small>
        {!!features.length&&<small>
          {features.filter(f=>f.kind==='fronton').length} frontons · {features.filter(f=>f.kind==='corniche').length} corniches · {features.filter(f=>f.kind==='moulure').length} bandeaux.
          Profils indicatifs. Le niveau Standard rétablit les volumes d’origine.
        </small>}
        {pending.slice(0,3).map(b=><small key={b.id}>Axe vers cour à {b.architecture!.courtCandidate!.distance.toFixed(2)} m · {b.id}. Traversée à vérifier.</small>)}
      </>}
      {level > 1 && (
        <>
          {!!catalogues.length && (
            <details>
              <summary>Données 3D de la collectivité</summary>
              <small>
                Catalogues proches du projet. Vérifie la couverture et le
                millésime de chaque dalle. Consultation externe, sans import
                automatique.
                {catalogues.map(({ label, url }) => (
                  <span key={url}>
                    <br />
                    <a href={url} target="_blank" rel="noreferrer">
                      {label}
                    </a>
                  </span>
                ))}
              </small>
            </details>
          )}
          <small>
            Panoramax reçoit la zone au lancement de la recherche. Traitement
            sur cet appareil. Les photos restent dans la session. Changer de
            niveau restaure la scène initiale.
          </small>
          <label>
            Bâtiments
            <select
              aria-label="Bâtiments à analyser"
              multiple
              size={Math.min(4, eligible.length + 1)}
              value={ids.length ? ids : ['']}
              disabled={busy || disabled}
              onChange={(e) =>
                setIds(
                  Array.from(e.target.selectedOptions, (o) => o.value).filter(
                    Boolean,
                  ),
                )
              }
            >
              <option value="">Tous dans le rayon</option>
              {eligible.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.id.slice(8)} · {Math.round(Math.hypot(...b.rings[0][0]))} m
                </option>
              ))}
            </select>
          </label>
          <small>
            Ctrl + clic pour sélectionner plusieurs bâtiments. Un mur par
            bâtiment à la fois.
          </small>
          {!ids.length && (
            <label>
              Rayon · {radius} m
              <input
                aria-label="Rayon en mètres"
                disabled={busy || disabled}
                type="range"
                min={Math.min(10, site.r)}
                max={Math.min(site.r, 250)}
                step={1}
                value={radius}
                onChange={(e) => setRadius(+e.target.value)}
              />
            </label>
          )}
          <label>
            Photos par recherche
            <select
              disabled={busy || disabled}
              value={limit}
              onChange={(e) => setLimit(+e.target.value)}
            >
              {[2, 4, 8, 16].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          {busy ? (
            <button type="button" onClick={stop}>
              Annuler l’analyse
            </button>
          ) : (
            <button
              type="button"
              className="geo-load"
              onClick={search}
              disabled={disabled || items.length >= maxWalls}
            >
              Analyser les façades
            </button>
          )}
          {items.length >= maxWalls && (
            <small>
              Huit façades en mémoire. Reviens en mode Standard pour libérer les
              photos.
            </small>
          )}
          {status && <small role="status">{status}</small>}
          {current && image && wall && (
            <>
              <select
                aria-label="Façade observée"
                value={index}
                onChange={(e) => {
                  setIndex(+e.target.value);
                  confirmExit(false);setCourt(0);
                  point(undefined);
                  tool('');
                  confirmExit(false);
                }}
              >
                {items.map(({ target }, i) => (
                  <option key={key(target)} value={i}>
                    {i + 1} · {target.buildingId.slice(8)} ·{' '}
                    {target.wall.width.toFixed(1)} m
                  </option>
                ))}
              </select>
              <small>
                {Math.round(image.coverage * 100)} % de surface corroborée ·{' '}
                {current.data.matches} correspondances · écart médian entre vues{' '}
                {((current.data.median ?? 0) * 100).toFixed(1)} cm.{' '}
                {image.anchored
                  ? 'Horizon recalé sur le sursol.'
                  : 'Ancrage incertain, contrôle manuel indispensable.'}
              </small>
              <div className="site-ortho">
                <canvas
                  ref={canvas}
                  aria-label="Photographies fusionnées et redressées"
                  style={{ cursor: kind ? 'crosshair' : 'default' }}
                  onClick={(e) => {
                    if (!kind || disabled || busy) return;
                    const p = photoPoint(e.currentTarget, e.clientX, e.clientY);
                    if (!start) {
                      point(p);
                      return;
                    }
                    try {
                      const f = traceFeature(wall, start, p, kind, depth / 100);
                      if(kind==='garde-corps')f.balusters=bars;
                      if(kind==='volet')f.rolling=rolling;
                      if(isOpening(kind)){
                        const spread=(n:number)=>Array.from({length:Math.min(13,Math.max(0,Math.floor(n)))},(_,i)=>(i+1)/(n+1));
                        f.divisions={vertical:spread(across),horizontal:spread(up)};
                      }
                      if(kind==='arche'){
                        if(rise)f.rise=rise/100;
                        if(band)f.archBand=band/100;
                      }
                      if (isPassage(kind)) {
                        if (!exit)
                          throw Error(
                            'Vérifie la sortie avant de tracer la traversée.',
                          );
                        f.confirmedExit = true;
                        if(court)f.courtDistance=court;
                      }
                      change([
                        ...current.selection.map((v) =>
                          (isPassage(kind)&&isOpening(v.kind))||(isOpening(kind)&&isPassage(v.kind)) ? { ...v, enabled: false } : v,
                        ),
                        { ...f, enabled: true },
                      ]);
                      message('Contour ajouté. Vérifie-le avant application.');
                      tool('');
                      confirmExit(false);
                      setRise(0);setBand(0);setBars(0);setAcross(0);setUp(0);setCourt(0);setRolling(false);
                    } catch (err) {
                      message(String(err));
                    }
                    point(undefined);
                  }}
                />
                {start && (
                  <i
                    style={{
                      position: 'absolute',
                      left: start[0] * 100 + '%',
                      top: start[1] * 100 + '%',
                      width: 8,
                      height: 8,
                      background: '#ffe28a',
                      pointerEvents: 'none',
                    }}
                  />
                )}
                {level >= 3 &&
                  current.selection.map((o, i) => {
                    const title =
                      o.kind +
                      ' ' +
                      (i + 1) +
                      ' · ' +
                      o.width.toFixed(2) +
                      ' × ' +
                      o.height.toFixed(2) +
                      ' m';
                    return (
                      <button
                        type="button"
                        key={i}
                        title={title}
                        aria-label={title}
                        aria-pressed={o.enabled}
                        onClick={() =>
                          change(
                            current.selection.map((v, j) =>
                              j === i ? { ...v, enabled: !v.enabled } : v,
                            ),
                          )
                        }
                        style={{
                          pointerEvents: kind ? 'none' : 'auto',
                          left:
                            100 * (0.5 + (o.cx - o.width / 2) / wall.width) +
                            '%',
                          top:
                            100 * (1 - (o.cy + o.height / 2) / wall.height) +
                            '%',
                          width: (100 * o.width) / wall.width + '%',
                          height: (100 * o.height) / wall.height + '%',
                        }}
                      />
                    );
                  })}
              </div>
              <small>
                Panoramax IGN ·{' '}
                <a target="_blank" rel="noreferrer" href={licence}>
                  Licence Ouverte 2.0
                </a>{' '}
                · vues redressées et fusionnées. Les zones masquées gardent la
                teinte du modèle.
                {current.target.views.map((v) => (
                  <span key={v.id}>
                    <br />
                    <a
                      target="_blank"
                      rel="noreferrer"
                      href={
                        v.instance + '/api/pictures/' + encodeURIComponent(v.id)
                      }
                    >
                      {v.author} · {v.date}
                    </a>{' '}
                    · MAJ {v.updated}
                  </span>
                ))}
              </small>
              {level >= 3 && (
                <>
                  <small>
                    {current.selection.filter((f) => f.enabled).length} /{' '}
                    {current.selection.length} éléments sélectionnés en vert.
                    Clique sur les contours pour corriger la sélection. Retrait
                    estimé à 14 cm par défaut.
                  </small>
                  {level===4&&current.selection.some(f=>f.enabled&&isPassage(f.kind)&&f.confidence==='review')&&<>
                    <label>Entrée et sortie de l’arche détectée vérifiées
                      <input type="checkbox" checked={exit} onChange={e=>confirmExit(e.target.checked)}/>
                    </label>
                    <label>Distance à la cour en m (0 hors cour)
                      <input type="number" step={.01} min={0} max={80} value={court} onChange={e=>setCourt(+e.target.value)}/>
                    </label>
                  </>}
                  {level === 4 && (
                    <small>
                      {current.selection.filter((o) => o.stereo).length}{' '}
                      estimation(s) stéréo avant contrôle des profondeurs. La
                      précision absolue reste inconnue.
                    </small>
                  )}
                  <label>
                    Ajouter un contour
                    <select
                      value={kind}
                      onChange={(e) => {
                        tool(e.target.value as Category | '');
                        point(undefined);
                        confirmExit(false);
                      }}
                    >
                      <option value="">Sélection</option>
                      {categories.map((k) => (
                        <option key={k} value={k}>
                          {k === 'balcon' ? 'dalle de balcon' : k}
                        </option>
                      ))}
                      {level === 4 && (
                        <>
                        <option value="arche">arche en plein cintre ou surbaissée</option>
                          <option value="passage">
                            passage à plafond plat
                          </option>
                        </>
                      )}
                    </select>
                  </label>
                  {kind && (
                    <>
                      {isPassage(kind) ? (
                        <>
                          <small>
                            Bâtiment rectangulaire ou aile sur cour. Trace du
                            sol au sommet. Le profil de la traversée est estimé
                            et les baies en retrait sont exclues de ce mur.
                          </small>
                          <label>Distance vérifiée jusqu’au mur côté cour (m), 0 pour un bâtiment rectangulaire
                            <input type="number" min={0} max={80} step={.01} value={court} onChange={(e)=>setCourt(+e.target.value)}/>
                          </label>
                          {kind==='arche'&&<>
                            <label>Flèche en cm (0 pour un plein cintre)
                              <input type="number" min={0} value={rise} onChange={(e)=>setRise(+e.target.value)}/>
                            </label>
                            <label>Largeur de l’archivolte en cm (0 si absente)
                              <input type="number" min={0} max={60} value={band} onChange={(e)=>setBand(+e.target.value)}/>
                            </label>
                          </>}
                          <label>
                            J’ai vérifié l’entrée et la sortie opposée
                            <input
                              type="checkbox"
                              checked={exit}
                              onChange={(e) => confirmExit(e.target.checked)}
                            />
                          </label>
                        </>
                      ) : (
                        !isOpening(kind) && (
                          <label>
                            Saillie estimée (cm)
                            <input
                              type="number"
                              min={2}
                              max={250}
                              value={depth}
                              onChange={(e) => setDepth(+e.target.value)}
                            />
                          </label>
                        )
                      )}
                      {kind==='volet'&&<label>Volet roulant à lames (pas estimé)
                        <input type="checkbox" checked={rolling} onChange={(e)=>setRolling(e.target.checked)}/>
                      </label>}
                      {kind==='garde-corps'&&<label>Barreaux observés
                        <input type="number" min={0} max={60} value={bars} onChange={(e)=>setBars(+e.target.value)}/>
                      </label>}
                      {isOpening(kind)&&<>
                        <label>Montants intérieurs réguliers
                          <input type="number" min={0} max={12} value={across} onChange={(e)=>setAcross(+e.target.value)}/>
                        </label>
                        <label>Traverses intérieures régulières
                          <input type="number" min={0} max={12} value={up} onChange={(e)=>setUp(+e.target.value)}/>
                        </label>
                      </>}
                      <small>
                        {start
                          ? 'Clique sur le coin opposé.'
                          : 'Clique sur le premier coin du rectangle observé.'}
                      </small>
                    </>
                  )}
                  {current.selection.at(-1)?.confidence === 'manual' && (
                    <button
                      type="button"
                      onClick={() => change(current.selection.slice(0, -1))}
                    >
                      Annuler le dernier tracé
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                disabled={busy || disabled}
                onClick={install}
              >
                {active ? 'Actualiser la façade' : 'Appliquer à la maquette'}
              </button>
              {active && (
                <button
                  type="button"
                  disabled={busy || disabled}
                  onClick={() => {
                    const next = installed.filter(
                      (r) => r.buildingId !== current.target.buildingId,
                    );
                    apply(next);
                    setInstalled(next);
                    compare(false);
                    message('Façade retirée.');
                  }}
                >
                  Retirer cette façade
                </button>
              )}
            </>
          )}
          {!!installed.length && (
            <>
              <button
                type="button"
                disabled={disabled || busy}
                onClick={() => {
                  apply(original ? installed : []);
                  compare(!original);
                }}
              >
                {original
                  ? 'Revoir les enrichissements'
                  : 'Comparer avec l’original'}
              </button>
              <small>
                {installed.length} façade(s) en session. L’export Site conserve
                les baies, les sources et les reliefs 3D aux niveaux 3 et 4.
                Les profils sont estimés. Les photos restent dans Site.
              </small>
            </>
          )}
        </>
      )}
    </div>
  );
  return { controls, automaticControls, level, busy, stop:level===0?stopPictures:stop };
}
