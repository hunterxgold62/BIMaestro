import {it,expect} from 'vitest';
import {streetProgress,scanStreet,progressSummary} from './site-street-progress';
import type {Target} from './site-street';
import type {CompactObservation} from './site-facade-photo-auto';

const site={east:0,north:0,blocks:[]};
const signal=new AbortController().signal;
const ignore=()=>{};

it('visits 20 different walls before spending more than 4 of the first 24 attempts on retries',async()=>{
  const plan=start(...Array.from({length:43},(_,i)=>({
    ...pair('A'+i,String(i)),alternate:pair('B'+i,String(i)),
  })));
  const seen=new Set<string>();
  await scanStreet(site,plan,24,2,signal,signal,async t=>{
    seen.add(t.buildingId);
    return undefined;
  },ignore);
  expect(seen.size).toBe(20);
  expect(plan.retries).toBe(4);
  expect(plan.attempts).toHaveLength(24);
  expect(plan.attempts.filter(a=>a.second)).toHaveLength(4);
  expect(plan.attempts.every(a=>a.outcome==='matching'&&!a.segmented)).toBe(true);
  expect(JSON.stringify(plan.attempts)).not.toMatch(/https:|viewIds|pixels|jpeg/);
});
function pair(id:string,buildingId='b'):Target{
  return {buildingId,base:0,score:1,wall:{east:0,north:0,ux:1,uy:0,width:12,height:10},
    views:[{id:id+'a'},{id:id+'b'}]} as Target;
}
function row(target:Target,opening=false){
  return {target,arches:[],bands:[],features:{single:{elements:[],estimated:[]},
    multiple:{elements:opening?[{kind:'fenêtre'}]:[],estimated:[]}}} as unknown as CompactObservation;
}
function start(...queue:Target[]){
  return streetProgress(site,{queue,photos:10,failed:0},[]);
}

it('retries a registered but blank wall and replaces it with the independent observation',async()=>{
  const second=pair('2'), first={...pair('1'),alternate:second};
  const plan=start(first);
  await scanStreet(site,plan,24,2,signal,signal,async t=>row(t,t===second),ignore);
  expect(plan).toMatchObject({completed:2,registered:2,retries:1,empty:1});
  expect([...plan.results.values()].map(r=>r.target)).toEqual([second]);
});

it('does not retry a successful opening or a pair with a shared photograph',async()=>{
  const same=pair('1');
  same.views[0]=pair('2').views[0];
  const plan=start({...pair('1'),alternate:same},{...pair('3','c'),alternate:pair('4','c')});
  await scanStreet(site,plan,6,2,signal,signal,async(t,_,__,report)=>{
    if(t.buildingId==='c')return row(t,true);
    report('anchor');
  },ignore);
  expect(plan).toMatchObject({completed:2,retries:0,issues:{anchor:1}});
  expect(progressSummary(plan)).toContain('sans ancrage LiDAR');
});

it('resumes untested targets without losing geometry or exceeding the per-pass pair budget',async()=>{
  const plan=start(...Array.from({length:10},(_,i)=>pair(String(i),String(i))));
  const seen:string[]=[];
  let running=0,peak=0;
  const observe=async(t:Target)=>{
    seen.push(t.buildingId);
    peak=Math.max(peak,++running);
    await Promise.resolve();
    running--;
    return row(t,true);
  };
  await scanStreet(site,plan,6,2,signal,signal,observe,ignore);
  expect(peak).toBe(2);
  expect(plan.results.size).toBe(6);
  expect(plan.pending).toHaveLength(4);
  await scanStreet(site,plan,6,2,signal,signal,observe,ignore);
  expect(plan.results.size).toBe(10);
  expect(new Set(seen).size).toBe(10);
  expect(seen).toHaveLength(10);
});

it('puts an interrupted pair back, then distinguishes download failure from a negative detection',async()=>{
  const stop=new AbortController(),plan=start({...pair('1'),alternate:pair('2')});
  await scanStreet(site,plan,6,1,signal,stop.signal,async()=>{stop.abort();throw Error()},ignore);
  expect(plan.completed).toBe(0);
  expect(plan.pending).toHaveLength(1);
  await scanStreet(site,plan,6,1,signal,signal,async(t,_,__,report)=>{
    if(t.views[0].id==='2a')return row(t,true);
    report('download');throw Error();
  },ignore);
  expect(plan).toMatchObject({completed:2,retries:1,empty:0,issues:{download:1,processing:0}});
  expect(progressSummary(plan)).toContain('inaccessible');
  expect(plan.results.size).toBe(1);
});
