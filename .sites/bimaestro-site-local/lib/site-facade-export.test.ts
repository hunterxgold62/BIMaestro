import assert from 'node:assert/strict';
import { it } from 'vitest';
import * as T from 'three';
import { buildExchange, snapshotSite } from './site-exchange';
import { facadeLayer } from './site-facades';
import { photoFacade, photoShell } from './site-facade-export';
import { facadeSolids } from './site-facade-solids';
import type { Proof } from './site-architecture';
import type { loadSite } from './site-context';
import type { ViewerPackage } from './mep-contract';

const foot = 0.3048,
  east = 700000,
  north = 6600000,
  co = 0.6,
  si = 0.8;
const a = co / foot,
  b = si / foot;
const wall = { east, north, width: 10, height: 6, ux: 1, uy: 0 };
const manifest = {
  sourceOrigin: [10, 20, 30],
  sourceDocumentId: 'model',
  sharedCoordinates: {
    origin: [
      east / foot - 10 * co + 20 * si,
      north / foot - 10 * si - 20 * co,
      0,
    ],
    xAxis: [co, si, 0],
  },
} as unknown as ViewerPackage['manifest'];
const publication = { id: '00000000-0000-4000-8000-000000000001', revision: 4 };
type Feature = Proof['elements'][number];
const bay: Feature = {
  kind: 'fenêtre',
  confidence: 'strong',
  status: 'photograph',
  cx: 0,
  cy: 3,
  width: 1.6,
  height: 2,
  depth: 0.24,
  depthStatus: 'photogrammetry',
  stereo: { depth: 0.24, uncertainty: 0.04, support: 6 },
};
const sill: Feature = {
  ...bay,
  kind: 'appui',
  cy: 1.95,
  width: 1.8,
  height: 0.1,
  depth: 0.09,
  projection: 0.09,
  depthStatus: 'estimated',
  stereo: undefined,
};
const block = {
  id: 'one',
  base: -1,
  height: 6 / foot,
  rings: [
    [
      [-5, 0],
      [5, 0],
      [5, 8],
      [-5, 8],
    ],
  ],
};
function survey(elements: Feature[] = [sill, bay]): Proof {
  return {
    method: 'Panoramax · deux vues redressées',
    status: 'photograph',
    matches: 32,
    median: 0.03,
    p90: 0.08,
    anchored: true,
    coverage: 0.9,
    automatic: true,
    wall,
    solidView: true,
    sectionStatus: 'estimated',
    sources: ['a', 'b'].map((id) => ({
      id,
      author: 'test',
      date: '2023-01-02',
      updated: '2023-01-03',
      license: 'etalab-2.0',
      url: 'https://panoramax.ign.fr/api/pictures/' + id,
    })),
    elements,
  };
}

function assemble(proof: Proof) {
  const part = new T.BoxGeometry(10, 8, 8).toNonIndexed().translate(0, 4, 4);
  const positions = new Float32Array(part.attributes.position.array);
  const transform = new T.Matrix4(),
    group = new T.Group();
  group.position.y = 12;
  const layer = facadeLayer(
    [block],
    [part],
    [{ positions, props: {}, transform }],
    east,
    north,
    a,
    b,
    foot,
    group,
  );
  const row = layer([
    {
      buildingId: block.id,
      originL93: [east, north],
      axisL93: [1, 0],
      wallWidth: 10,
      openings: proof.elements.filter((f) => f.kind === 'fenêtre'),
      architecture: { proof },
    },
  ]);
  const terrain = new T.Mesh(
    new T.PlaneGeometry(200, 200, 4, 4).rotateX(-Math.PI / 2),
    new T.MeshLambertMaterial(),
  );
  const site = {
    ...row,
    terrain,
    group,
    a,
    b,
    east,
    north,
    r: 100,
  } as unknown as Awaited<ReturnType<typeof loadSite>>;
  const snap = snapshotSite(
    site,
    manifest,
    publication,
    50,
    [],
    true,
    'L93',
    [],
    false,
    undefined,
    true,
  );
  return structuredClone(snap);
}
const local = ([x, y, z]: number[]) => [
  (co * (x - 10) - si * (y - 20)) * foot,
  (si * (x - 10) + co * (y - 20)) * foot,
  (z - 41) * foot,
];

it('exports strong Panoramax windows once from an uncut shell, keeping survey and trim indices', () => {
  const proof = survey([{ ...bay, rise: 0.54 }, sill]);
  const snap = assemble(proof);
  const packet = buildExchange(snap),
    item = packet.buildings[0];
  assert.ok(item);
  assert.deepEqual(item.facadeEvidence, proof);
  assert.equal(item.windows, undefined);
  assert.ok(!('photoShell' in item));
  const parts = item.facadeSolids!;
  assert.ok(parts.some((p) => p.kind === 'sill' && p.feature === 1));
  assert.equal(
    parts.filter((p) => p.kind === 'glass' && p.feature === 0).length,
    3,
  );
  assert.ok(parts.some((p) => p.kind === 'frame' && p.feature === 0));
  const mesh = item.envelope!.map(local);
  assert.ok(
    mesh.some(
      ([x, y, z]) =>
        Math.abs(x) < 0.00001 &&
        Math.abs(z - 4) < 0.00001 &&
        Math.abs(y - 0.24) < 0.00001,
    ),
  );
  assert.ok(Math.abs(Math.min(...mesh.map((p) => p[2]))) < 0.00001);
  assert.ok(Math.abs(Math.max(...mesh.map((p) => p[2])) - 6) < 0.00001);
  const panes = parts
    .filter((p) => p.kind === 'glass')
    .flatMap((p) => p.loop.map(local));
  assert.ok(panes.every(([, y]) => Math.abs(y - 0.23) < 0.00001));
  assert.deepEqual(buildExchange(snap).buildings[0], item);
});

it('keeps the existing rectangular frames and observed divisions for a mixed survey', () => {
  const measured = {
    ...bay,
    cx: 2.5,
    divisions: { vertical: [0.35], horizontal: [0.67] },
  };
  const item = buildExchange(assemble(survey([bay, measured, sill])))
    .buildings[0];
  const parts = item.facadeSolids!;
  assert.equal(parts.filter((p) => p.kind === 'glass').length, 2);
  assert.equal(
    parts.filter((p) => p.kind === 'frame' && p.feature === 1).length,
    7,
  );
  assert.equal(
    parts.filter((p) => p.kind === 'sill' && p.feature === 2).length,
    1,
  );
  assert.deepEqual(
    item.facadeEvidence?.elements[1].divisions,
    measured.divisions,
  );
});

it('preserves the photographed arch and the precise bar positions in the exchange packet',()=>{
  const proof=survey([sill,{...bay,rise:.45,divisions:{vertical:[.37],horizontal:[.62]}}]);
  const packet=buildExchange(assemble(proof)).buildings[0];
  const expected=facadeSolids(proof);
  const actual=packet.facadeSolids!;
  assert.equal(actual.length,expected.length);
  expected.forEach((s,i)=>{
    const part=actual[i];
    assert.equal(part.feature,s.feature);
    assert.equal(part.kind,s.kind);
    assert.equal(part.loop.length,s.loop.length);
    s.loop.forEach(([u,v,d],j)=>{
      const [x,y,z]=local(part.loop[j]);
      assert.ok(Math.hypot(x-u,y+d,z-v)<.00001);
    });
  });
  assert.equal(actual.filter(s=>s.kind==='sill').length,1);
});

it('exports only documented openings on legacy texture-only elevations',()=>{
  const source=assemble(survey()).site.blocks[0].photoShell!;
  const plain={...source,proof:{...source.proof,solidView:false}};
  const result=photoFacade(plain,block,{east,north},(x,y,z)=>[x,y,z],true,4000);
  assert.ok(result);
  assert.equal(result.facadeSolids.length,5);
  assert.ok(result.facadeSolids.every(p=>p.feature===1));
});

it('retains the original export when geometry or budget fails, and never recuts a passage', () => {
  const proof = survey();
  const snap = assemble(proof);
  const source = snap.site.blocks[0].photoShell!;
  assert.ok(source);
  const rev = (x: number, y: number, z: number) => [x, y, z];
  assert.equal(
    photoFacade(source, block, { east, north }, rev, true, 1),
    undefined,
  );
  assert.equal(
    photoFacade(
      { ...source, proof: { ...proof, solidView: false } },
      block,
      { east, north },
      rev,
      false,
      4000,
    ),
    undefined,
  );
  source.positions = source.positions.slice(9);
  const fallback = buildExchange(snap).buildings[0];
  delete snap.site.blocks[0].photoShell;
  assert.deepEqual(fallback, buildExchange(snap).buildings[0]);
  for (const disabled of [
    { ...proof, anchored: false },
    survey([{ ...bay, confidence: 'review' }]),
    survey([{ ...bay, kind: 'arche', confirmedExit: true }, bay]),
  ])
    assert.equal(photoShell(source.positions, disabled, disabled), undefined);
});
