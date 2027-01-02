import {isOpening} from './site-architecture';
import type {Survey} from './site-bays';
import type {CompactObservation} from './site-facade-photo-auto';
import type {Target,districtTargets} from './site-street';
import {reverseIndex,sameWall,streetOrder,type StreetBudget} from './site-street-batch';
import type {StreetIssue} from './site-street-session';

type Catalogue=Awaited<ReturnType<typeof districtTargets>>;
type District=Parameters<typeof reverseIndex>[2];
type Attempt={
  building:string;wall:[number,number];second:boolean;durationMs:number;
  outcome:StreetIssue|'registered'|'empty'|'local';
  bothAnchored:boolean;coverage:number|null;observed:number;estimated:number;segmented:number;
};

// Keep only geometry and camera references, never images. A continuation uses
// the same catalogue and does not repeat completed pairs in this tab.
export function streetProgress(site:District,catalogue:Catalogue,rows:Survey[]){
  const {queue,photos,failed}=catalogue;
  const ranked=queue.map(t=>{
    const distance=Math.hypot(t.wall.east-site.east,t.wall.north-site.north);
    // At 100 m prioritise a clean view over a few metres of proximity.
    return {...t,score:t.score-.8*distance/46};
  });
  return {
    pending:streetOrder(ranked,rows),alternate:new Set<Target>(),
    attempts:[] as Attempt[],
    results:new Map<Target,CompactObservation>(),original:new Map<Target,Target>(),
    photos,failed,walls:queue.length,completed:0,retries:0,registered:0,empty:0,
    issues:{anchor:0,matching:0,coverage:0,geometry:0,download:0,processing:0,timeout:0},
  };
}
export type StreetProgress=ReturnType<typeof streetProgress>;

function hasOpening(obs:CompactObservation){
  const {single,multiple}=obs.features;
  return [single,multiple].some(f=>f.elements.some(e=>isOpening(e.kind))||
    f.estimated.some(e=>isOpening(e.kind)));
}

// Two workers finish in variable order. Merge in selection order so that
// the same façade takes precedence every time the geometry is rebuilt.
export function selectedWalls(state:StreetProgress){
  return [...state.results].sort(([a],[b])=>a.score-b.score||
    a.buildingId.localeCompare(b.buildingId)||a.wall.east-b.wall.east||a.wall.north-b.wall.north)
    .map(([,obs])=>obs);
}

export async function scanStreet(
  site:District,state:StreetProgress,budget:StreetBudget,slots:1|2,
  cancelled:AbortSignal,deadline:AbortSignal,
  observe:(target:Target,signal:AbortSignal,slot:number,report:(reason:StreetIssue)=>void)=>
    Promise<CompactObservation|undefined>,
  update:(started:number,total:number,changed:boolean)=>void,
){
  const {pending,results,alternate,original}=state;
  const total=Math.min(budget,pending.length+pending.filter(t=>t.alternate&&!alternate.has(t)).length);
  let started=0;
  async function run(slot:number){
    while(started<total&&pending.length&&!deadline.aborted){
      cancelled.throwIfAborted();
      // Prioritise different walls. Try a second viewpoint every fifth
      // slot while there are unexamined walls; use all slots afterwards.
      const preferAlternate=(started+1)%5===0;
      const index=pending.findIndex(t=>alternate.has(t)===preferAlternate);
      const target=pending.splice(Math.max(0,index),1)[0];
      const primary=original.get(target)??target;
      const start=Date.now();
      const signal=AbortSignal.any([cancelled,deadline,AbortSignal.timeout(budget===240?50_000:35_000)]);
      let issue:StreetIssue|undefined, obs:CompactObservation|undefined;
      update(++started,total,false);
      try{
        obs=await observe(target,signal,slot,value=>{issue=value});
      }catch{issue??='processing'}
      if(cancelled.aborted||deadline.aborted){
        // The global deadline or Stop interrupted this pair before a verdict.
        pending.unshift(target);
        cancelled.throwIfAborted();
        return;
      }
      state.completed++;
      if(alternate.has(target))state.retries++;
      if(signal.aborted){issue='timeout';obs=undefined}
      const opened=obs&&hasOpening(obs);
      const chosen=obs?.features.multiple;
      const estimated=chosen?.estimated.filter(e=>isOpening(e.kind))??[];
      state.attempts.push({
        building:target.buildingId,wall:[Math.round((target.wall.east-site.east)*10)/10,Math.round((target.wall.north-site.north)*10)/10],
        second:alternate.has(target),durationMs:Date.now()-start,
        outcome:!obs?issue??'matching':!opened?'empty':estimated.some(f=>f.localPair)?'local':'registered',
        bothAnchored:!!obs?.data?.texture.anchored,coverage:obs?.data?.texture.coverage??null,
        observed:chosen?.elements.filter(e=>isOpening(e.kind)).length??0,estimated:estimated.length,
        segmented:estimated.filter(e=>e.segmented).length,
      });
      let changed=false;
      if(obs){
        state.registered++;
        if(!opened)state.empty++;
        const {single,multiple}=obs.features;
        const useful=obs.arches.length||single.elements.length||single.estimated.length||
          multiple.elements.length||multiple.estimated.length;
        if(useful&&(!results.has(primary)||opened)){
          results.set(primary,obs);
          changed=true;
          const reverse=reverseIndex(pending,obs,site);
          if(reverse>0)pending.unshift(...pending.splice(reverse,1));
        }
      }else state.issues[issue??'matching']++;
      // Even a well-registered image can be blocked by trees. Retry once
      // with independent views. Never count the same wall twice.
      const alt=target.alternate;
      if(!opened&&alt&&!alternate.has(target)&&alt.buildingId===target.buildingId&&
        sameWall(alt.wall,target.wall)&&new Set([...target.views,...alt.views].map(v=>v.id)).size===4){
        alternate.add(alt);
        original.set(alt,primary);
        pending.push(alt);
      }
      update(started,total,changed);
    }
  }
  await Promise.all(Array.from({length:slots},(_,i)=>run(i)));
  cancelled.throwIfAborted();
}

export function progressSummary(state:StreetProgress){
  const {photos,walls,completed,registered,empty,retries,issues:i,failed}=state;
  const count=(n:number,single:string,plural:string)=>n+' '+(n===1?single:plural);
  const openings=[...state.results.values()].filter(hasOpening).length;
  return [
    count(photos,'vue éligible','vues éligibles'),walls?count(walls,'façade candidate','façades candidates'):'Aucune paire exploitable',
    failed>0&&'Catalogue incomplet',
    completed>0&&count(registered,'paire recalée','paires recalées')+' sur '+completed,
    completed>0&&count(completed-retries,'façade examinée','façades examinées'),
    retries>0&&count(retries,'seconde paire testée','secondes paires testées'),
    empty>0&&count(empty,'recalée sans baie retenue','recalées sans baie retenue'),
    openings>0&&count(openings,'façade avec baies avant intégration','façades avec baies avant intégration'),
    i.anchor>0&&i.anchor+' sans ancrage LiDAR',
    i.matching>0&&count(i.matching,'recalage refusé','recalages refusés'),
    i.coverage>0&&i.coverage+' avec netteté ou couverture insuffisante',
    i.geometry>0&&count(i.geometry,'géométrie incompatible','géométries incompatibles'),
    i.download>0&&count(i.download,'paire illisible ou inaccessible','paires illisibles ou inaccessibles'),
    i.processing>0&&count(i.processing,'erreur de traitement','erreurs de traitement'),
    i.timeout>0&&i.timeout+' hors délai',
  ].filter(Boolean).join(' · ');
}
