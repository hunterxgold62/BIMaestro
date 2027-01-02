import {surroundings,type Target} from './site-street';
import type {Proof} from './site-architecture';
import type {CompactObservation} from './site-facade-photo-auto';
import {fillSkyline,type Skyline} from './site-street-skyline';
import type {Survey as Analysis} from './site-panorama-detect';

export type StreetIssue=NonNullable<Analysis['reason']>|'download'|'processing'|'timeout';

// Only one pair can be in flight. A timed-out worker is discarded so a late
// message from the previous wall can never be taken for the next one.
export function streetSession(skyline?:Skyline,robust=false) {
  let worker:Worker|undefined, active=false;
  function close(){
    worker?.terminate();
    worker=undefined;
  }
  function analyze(site:Parameters<typeof surroundings>[0]&{alt?:number},target:Target,signal:AbortSignal,prior?:Proof,
    report?:(reason:StreetIssue)=>void){
    return new Promise<CompactObservation|undefined>((resolve,reject)=>{
      signal.throwIfAborted();
      if(active)throw Error('Analyse en cours');
      const surface=surroundings(site,target);
      if(!surface){report?.('geometry');resolve(undefined);return}
      if(skyline&&site.alt!=null)fillSkyline(skyline,surface,{...site,alt:site.alt},target.base);
      const current=worker??=new Worker(new URL('./site-street.worker.ts',import.meta.url),{type:'module'});
      active=true;
      const clear=()=>{
        signal.removeEventListener('abort',cancel);
        current.onmessage=current.onerror=current.onmessageerror=null;
        active=false;
      };
      const cancel=()=>{
        clear();close();reject(Error('Analyse interrompue'));
      };
      signal.addEventListener('abort',cancel,{once:true});
      current.onerror=current.onmessageerror=cancel;
      current.onmessage=({data})=>{
        if(data.reason)report?.(data.reason);
        if(data.error){cancel();return}
        clear();
        resolve(data.observation??undefined);
      };
      try {
        const buffers=[surface.heights.buffer as ArrayBuffer];
        if(surface.ground)buffers.push(surface.ground.buffer as ArrayBuffer);
        current.postMessage({target,surface,prior,level:4,compact:true,robust},buffers);
      }catch{cancel()}
    });
  }
  return {analyze,close};
}
