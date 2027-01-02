import assert from 'node:assert/strict';
import { it } from 'vitest';
import type { Survey } from './site-bays';
import type { Proof } from './site-architecture';
import { districtTargets, type Target } from './site-street';
import {
  mergedSurveys,
  readStreetPreference,
  streetBatch,
  streetBudgets,
  streetOrder,
} from './site-street-batch';

const district = {
  east: 700000,
  north: 6600000,
  blocks: [
    {
      id: 'A',
      rings: [
        [
          [-5, 0],
          [5, 0],
          [5, 10],
          [-5, 10],
        ],
      ],
    },
    { id: 'B', rings: [] },
  ],
};
function target(id: string, y: number, score: number, reverse = false): Target {
  return {
    buildingId: id,
    base: 0,
    score,
    wall: {
      east: district.east,
      north: district.north + y,
      width: 10,
      height: 6,
      ux: reverse ? -1 : 1,
      uy: 0,
    },
    views: ['a', 'b'].map((key) => ({
      id: key + id + y,
      east: 0,
      north: 0,
      heading: 0,
      sequence: 's',
      url: '',
      license: 'etalab-2.0',
      author: 'test',
      date: '2025-01-01',
    })),
  };
}
const street = target('A', 0, 1.3);
const reverse = target('A', 10, 3, true);
const first = target('B', 1, 0.2);
function scan(id: string): Survey {
  const proof: Proof = {
    wall: street.wall,
    method: 'IGN LiDAR HD · automatique',
    status: 'lidar',
    sources: [],
    median: null,
    p90: null,
    matches: 0,
    anchored: true,
    coverage: 1,
    elements: [],
    courtCandidate: { distance: 10, court: 1, offset: 0 },
  };
  return {
    buildingId: id,
    architecture: { proof },
    openings: [],
    originL93: [district.east, district.north],
    axisL93: [1, 0],
    wallWidth: 10,
  };
}
const signal = () => new AbortController().signal;

it('requires explicit permission and never increases the historical six-pair limit silently', () => {
  for (const entry of [
    null,
    '',
    'no',
    'true',
    'yes:48',
    'YES',
    '1',
    '[object Object]',
  ])
    assert.equal(readStreetPreference(entry), null);
  assert.equal(readStreetPreference('yes'), 6);
  assert.equal(readStreetPreference('yes:12'), 12);
  assert.equal(readStreetPreference('yes:24'), 24);
  assert.equal(streetBudgets[6].radius, 150);
  assert.equal(streetBudgets[24].radius, 250);
  assert.equal(readStreetPreference('yes:240'),240);
  assert.equal(streetBudgets[240].duration,45*60_000);
  assert.equal(streetBudgets[240].radius,250);
});

it('keeps the short 100 m run within 24 attempts or three minutes and retains prior results',async()=>{
  assert.equal(streetBudgets[24].duration,180000);
  const queue=Array.from({length:50},(_,i)=>target('B'+i,0,i));
  const deadline=new AbortController();
  const stop=await streetBatch(district,queue,[],24,signal(),deadline.signal,async(t,_,i)=>{
    if(i===18)deadline.abort();
    return {target:t,arches:[]};
  });
  assert.equal(stop.observed.length,17);
  assert.equal(stop.timedOut,true);
  const all=await streetBatch(district,queue,[],24,signal(),signal(),async t=>({target:t,arches:[]}));
  assert.equal(all.observed.length,24);
  assert.equal(all.attempted,24);
});

it('uses a distinct backup only for a rejected pair and keeps each checkpoint independent',async()=>{
  const alternate={...street,views:street.views.map(v=>({...v,id:v.id+'-other'}))};
  const primary={...street,alternate};
  const checkpoints:(readonly {target:Target}[])[]=[];
  const used:Target[]=[];
  const result=await streetBatch(district,[primary,first],[],240,signal(),signal(),async t=>{
    used.push(t);
    return t===primary?undefined:{target:t,arches:[]};
  },batch=>checkpoints.push(batch));
  assert.deepEqual(used,[first,primary,alternate]);
  assert.equal(result.retries,1);
  assert.equal(result.rejected,1);
  assert.equal(result.observed.length,2);
  assert.deepEqual(checkpoints.map(a=>a.length),[1,2]);
  for(const limit of [6,240] as const){
    const done=await streetBatch(district,[primary],[],limit,signal(),signal(),async t=>({target:t,arches:[]}));
    assert.equal(done.attempted,1);
  }
  const repeated=await streetBatch(district,[{...street,alternate:street}],[],240,signal(),signal(),async()=>undefined);
  assert.equal(repeated.attempted,1);
});

it('caps an extended batch, processes sequentially, and keeps only finished pairs on stop',async()=>{
  const queue=Array.from({length:260},(_,i)=>target('B'+i,0,i));
  let running=false;
  const result=await streetBatch(district,queue,[],240,signal(),signal(),async t=>{
    assert.equal(running,false);running=true;
    await Promise.resolve();
    running=false;
    return {target:t,arches:[]};
  });
  assert.equal(result.attempted,240);
  assert.equal(result.observed.length,240);
  const stop=new AbortController();
  const halted=await streetBatch(district,queue,[],240,signal(),stop.signal,async(t,_,i)=>{
    if(i===17)stop.abort('stop');
    return {target:t,arches:[]};
  });
  assert.equal(halted.timedOut,true);
  assert.equal(halted.observed.length,16);
});

it('prioritises a measured crown and spreads a bounded batch across buildings', async () => {
  const queue = [
    reverse,
    first,
    street,
    target('A', 2, 0.01),
    ...Array.from({ length: 8 }, (_, i) => target('B' + i, 3, 0.4 + i * 0.1)),
  ];
  const rows = [scan('A')];
  const ordered = streetOrder(queue, rows);
  assert.equal(ordered[0], street);
  assert.equal(ordered[1], first);
  const result = await streetBatch(
    district,
    queue,
    rows,
    6,
    signal(),
    signal(),
    async (t) => ({ target: t, arches: [] }),
  );
  assert.equal(result.attempted, 6);
  assert.equal(
    new Set(result.observed.map((o) => o.target.buildingId)).size,
    6,
  );
  assert.equal(queue[0], reverse);
});

it('reserves the next pair for an observed arch on its axis and two different cameras', async () => {
  const wrong = target('A', 5, 0.3, true);
  wrong.wall.east += 20;
  const duplicate = target('A', 9, 0.4, true);
  duplicate.views = street.views;
  const result = await streetBatch(
    district,
    [street, wrong, first, duplicate, reverse],
    [scan('A')],
    6,
    signal(),
    signal(),
    async (target) => ({
      target,
      arches: target === street ? [{ kind: 'arche', cx: 0, width: 2 }] : [],
    }),
  );
  assert.deepEqual(
    result.observed.slice(0, 3).map((o) => o.target),
    [street, reverse, first],
  );
});

it('returns completed pairs at the deadline but never applies a cancelled or revoked batch', async () => {
  const deadline = new AbortController();
  const result = await streetBatch(
    district,
    [first, street, reverse],
    [],
    6,
    signal(),
    deadline.signal,
    async (target, _signal, i) => {
      if (i === 2) {
        deadline.abort();
        throw Error('deadline');
      }
      return { target, arches: [] };
    },
  );
  assert.equal(result.observed.length, 1);
  assert.equal(result.timedOut, true);
  assert.equal(result.attempted, 2);
  const cancelled = new AbortController();
  await assert.rejects(
    streetBatch(
      district,
      [first, street],
      [],
      6,
      cancelled.signal,
      signal(),
      async (target, _pair, i) => {
        if (i === 2) cancelled.abort();
        return { target, arches: [] };
      },
    ),
  );
});

it('preserves independent LiDAR observations and replaces only the photographed building', () => {
  const lidar = [scan('A'), scan('B')],
    photo = scan('B');
  const assembled = mergedSurveys(lidar, [photo]);
  assert.equal(assembled.length, 2);
  assert.equal(assembled[0], lidar[0]);
  assert.equal(assembled[1], photo);
  assert.notEqual(lidar[1], photo);
  assert.deepEqual(mergedSurveys([], []), []);
});

it('includes eligible courtyard sectors and sends no search for an empty exterior scope', async () => {
  const site = {
    ...district,
    r: 100,
    groundAt: () => 0,
    aboveAt: undefined,
    blocks: [
      {
        id: 'BATIMENT42',
        base: 0,
        height: 30,
        rings: [
          [
            [-60, -60],
            [60, -60],
            [60, 60],
            [-60, 60],
          ],
          [
            [-8, -8],
            [-8, 8],
            [8, 8],
            [8, -8],
          ],
        ],
      },
    ],
  };
  const previous = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async () => {
      calls++;
      return Response.json({ features: [] });
    };
    await districtTargets(site, signal(), () => {}, { radius: 40 });
    assert.equal(calls, 0);
    await districtTargets(site, signal(), () => {}, {
      radius: 40,
      courtyard: true,
    });
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = previous;
  }
});
