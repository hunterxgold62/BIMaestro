import * as T from 'three';
import { expect, it } from 'vitest';
import { makeSurvey, traceFeature, type Feature } from './site-architecture';
import { facadeLayer } from './site-facades';
import { wallMap } from './site-facade-map';
import { readSurvey } from './site-bays';
import type { Survey } from './site-panorama-detect';

const wall = {
  east: 700000,
  north: 6600000,
  ux: 1,
  uy: 0,
  width: 8,
  height: 8,
};
const camera = {
  id: 'a',
  east: 0,
  north: 0,
  heading: 0,
  author: 'essai',
  date: '2025-01-01',
  updated: '2025-03-01',
  license: 'etalab-2.0',
  instance: 'https://panoramax.ign.fr',
  url: '',
  sequence: 'seq',
};
const target = {
  buildingId: 'BATIMENT1-0',
  wall,
  base: 0,
  views: [camera, { ...camera, id: 'b' }],
  score: 0,
};
const texture = {
  pixels: new Uint8ClampedArray(32 * 32 * 4).fill(255),
  width: 32,
  height: 32,
  coverage: 1,
  anchored: true,
};
const data: Survey = {
  texture,
  status: 'review',
  matches: 20,
  median: 0.03,
  p90: 0.05,
  message: '',
  openings: [],
  viewIds: ['a', 'b'],
};
const feature: Feature = {
  cx: -1,
  cy: 3,
  width: 1.1,
  height: 1.6,
  kind: 'fenêtre',
  confidence: 'strong',
};
function setup() {
  const g = new T.BoxGeometry(8, 6, 10).toNonIndexed().translate(0, 3, 5);
  const positions = new Float32Array(g.attributes.position.array),
    group = new T.Group();
  const a = 0,
    b = 1 / 0.3048,
    ft = 0.3048;
  const transform = new T.Matrix4().set(
    a,
    b,
    0,
    0,
    0,
    0,
    1 / ft,
    -2 / ft,
    b,
    -a,
    0,
    0,
    0,
    0,
    0,
    1,
  );
  g.applyMatrix4(transform);
  const apply = facadeLayer(
    [
      {
        id: target.buildingId,
        rings: [
          [
            [-4, 0],
            [4, 0],
            [4, 6],
            [-4, 6],
          ],
        ],
        base: 0,
        height: 8 / ft,
      },
    ],
    [g],
    [{ positions, props: {}, transform }],
    wall.east,
    wall.north,
    a,
    b,
    ft,
    group,
  );
  return { apply, positions, group };
}
function area(g: T.BufferGeometry) {
  const pos = g.attributes.position;
  let sum = 0;
  for (let i = 0; i < pos.count; i += 3) {
    const [a, b, c] = [0, 1, 2].map((j) =>
      new T.Vector3().fromBufferAttribute(pos, i + j),
    );
    sum += new T.Triangle(a, b, c).getArea();
  }
  return sum;
}
it('maps only the observed facade, top row at the eaves, and rejects the opposite normal', () => {
  const { positions } = setup();
  const g = wallMap(positions, wall, wall.east, wall.north)!;
  expect(area(g)).toBeCloseTo(64, 5);
  for (let i = 0; i < g.attributes.position.count; i++) {
    const p = g.attributes.position;
    expect(p.getY(i)).toBe(0);
    expect(g.attributes.uv.getY(i)).toBeCloseTo(1 - (p.getZ(i) - 2) / 8);
    expect(g.attributes.uv.getX(i)).toBeCloseTo(0.5 + p.getX(i) / 8);
  }
  expect(
    wallMap(positions, { ...wall, ux: -1 }, wall.east, wall.north),
  ).toBeUndefined();
});
it('keeps texture-only envelopes untouched and disposes photo maps when returning to standard', () => {
  const { apply, positions, group } = setup(),
    original = positions.slice();
  const result = apply([makeSurvey(target, data, [feature], 2)]);
  expect(result.surveyed).toBe(0);
  expect(result.blocks[0].envelope).toBeUndefined();
  expect(result.windows).toBeNull();
  const surface = result.neighbors!.children[0] as T.Mesh<
    T.BufferGeometry,
    T.MeshLambertMaterial
  >;
  let disposed = 0;
  surface.material.map!.addEventListener('dispose', () => disposed++);
  expect(area(surface.geometry) * 0.3048 ** 2).toBeCloseTo(64, 4);
  expect(JSON.stringify(result.blocks)).not.toContain('pixels');
  expect(apply([]).neighbors!.children).toHaveLength(0);
  expect(group.children).toHaveLength(1);
  expect(disposed).toBe(1);
  expect(positions).toEqual(original);
});
it('excludes the observed openings from UV coverage and keeps true metric recess depths', () => {
  const { apply } = setup();
  const features = [
    { ...feature, stereo: { depth: 0.23, uncertainty: 0.02, support: 8 } },
    { ...feature, cx: 2, kind: 'porte' as const, cy: 1.15, height: 2.1 },
  ];
  const row = makeSurvey(target, data, features, 4);
  const result = apply([row], false);
  expect(result.surveyed).toBe(2);
  const layer = result.neighbors!.children.find(
    (x) => x.userData.architecture,
  ) as T.Mesh;
  expect(area(layer.geometry) * 0.3048 ** 2).toBeCloseTo(
    64 - 1.1 * (1.6 + 2.1),
    4,
  );
  const glazing = layer.getObjectByName('Vitrages observés') as T.Mesh;
  expect(glazing.geometry.attributes.position.count).toBe(12);
  expect(glazing.geometry.attributes.position.getX(0) * 0.3048).toBeCloseTo(
    0.23 - 0.023,
    5,
  );
  const m = new T.Matrix4();
  result.windows!.getMatrixAt(0, m);
  expect(m.elements[12] * 0.3048).toBeCloseTo(0.23 - 0.012, 5);
  expect(m.elements[14] * 0.3048).toBeCloseTo(-1, 5);
  expect(
    result.blocks[0].architecture?.elements.map((x) => x.depthStatus),
  ).toEqual(['photogrammetry', 'estimated']);
  expect(readSurvey([row])[0].openings[0].depth).toBeUndefined();
  expect(makeSurvey(target, data, features, 3).openings[0].depth).toBe(0.14);
});
it('requires real evidence and rejects missing attribution, duplicate views and impossible contours', () => {
  expect(() =>
    makeSurvey(target, { ...data, texture: undefined }, [], 2),
  ).toThrow();
  expect(() =>
    makeSurvey(target, { ...data, viewIds: ['a', 'a'] }, [], 2),
  ).toThrow();
  expect(() =>
    makeSurvey(
      { ...target, views: [camera, { ...camera, id: 'b', author: '' }] },
      data,
      [],
      2,
    ),
  ).toThrow();
  expect(() => makeSurvey(target, data, [feature, feature], 3)).toThrow();
  expect(() =>
    traceFeature(wall, [-0.1, 0], [0.5, 0.4], 'corniche', 0.1),
  ).toThrow();
});
it.each([
  'enseigne',
  'balcon',
  'pilier',
  'moulure',
  'corniche',
  'auvent',
] as const)(
  'builds a traced %s with an explicitly estimated projection',
  (kind) => {
    const { apply } = setup();
    const f = traceFeature(wall, [0.3, 0.4], [0.65, 0.45], kind, 0.35);
    expect(f.width).toBeCloseTo(2.8);
    expect(f.cy).toBeCloseTo(4.6);
    const r = apply([makeSurvey(target, data, [f], 3)]);
    const shape = r.neighbors!.children[0].children[0] as T.Mesh;
    expect(
      new T.Box3().setFromObject(shape).getSize(new T.Vector3()).x * 0.3048,
    ).toBeCloseTo(0.35);
    expect(shape.userData.observation.depthStatus).toBe('estimated');
    if (kind === 'enseigne') {
      const { uv } = shape.geometry.attributes;
      expect(uv.getX(0)).toBeCloseTo(uv.getX(1), 6);
      expect(uv.getX(0)).toBeCloseTo(0.65, 6);
    }
  },
);

it('cuts only confirmed through-passages, leaves the roof in place, and restores the original on demand', () => {
  const { apply } = setup();
  const hole = traceFeature(wall, [0.35, 0.99], [0.65, 0.5], 'arche', 0);
  expect(() => makeSurvey(target, data, [hole], 4)).toThrow();
  const confirmed = { ...hole, confirmedExit: true };
  expect(() => makeSurvey(target, data, [confirmed], 3)).toThrow();
  const result = apply([makeSurvey(target, data, [confirmed], 4)]);
  expect(result.blocks[0].architecture?.elements[0].depth).toBeCloseTo(6);
  expect(result.blocks[0].envelope).toBeDefined();
  const through = new T.Raycaster(
    new T.Vector3(-3, 4, 0),
    new T.Vector3(1, 0, 0),
  );
  expect(through.intersectObject(result.neighbors!, true)).toHaveLength(0);
  expect(
    through.intersectObject(apply([]).neighbors!, true).length,
  ).toBeGreaterThan(0);
});

it('rejects a fabricated stereo depth and ignores a simultaneous incompatible projection', () => {
  const missing = { ...data, texture: { ...texture, anchored: false } };
  const guessed = {
    ...feature,
    stereo: { depth: 0.23, uncertainty: 0.01, support: 7 },
  };
  expect(makeSurvey(target, missing, [guessed], 4).openings[0].depth).toBe(
    0.14,
  );
  const rejected = { ...feature, kind: 'balcon' as const, projection: 4.5 };
  expect(() => makeSurvey(target, data, [rejected], 4)).toThrow();
});
