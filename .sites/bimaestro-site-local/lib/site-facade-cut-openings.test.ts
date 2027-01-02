import { Ray, Vector3 } from 'three';
import { it, expect } from 'vitest';
import { cutOpenings, type Opening } from './site-facade-cut-openings';
import { archCurve } from './site-facade-passage';

const ft = 0.3048,
  base = 0.84724,
  co = 0.6,
  si = 0.8;
const east = 652841.09986,
  north = 6859494.05467;
const shared = { origin: [east / ft, north / ft, 172], xAxis: [co, si, 0] };
const wall = { east, north, width: 12, height: 9, ux: 1, uy: 0 };
const windowBay: Opening = {
  wall,
  cx: 0,
  cy: 5.4,
  width: 1.6,
  height: 2.1,
  depth: 0.19,
};
const entrance: Opening = {
  wall,
  cx: 0,
  cy: 1.6,
  width: 2,
  height: 3.2,
  depth: 0.32,
  rise: 0.76,
};

const rev = (x: number, y: number, z: number) =>
  [(co * x + si * y) / ft, (co * y - si * x) / ft, base + z / ft].map(
    (n) => +n.toFixed(5),
  );
const world = ([x, y, z]: number[]) =>
  new Vector3((co * x - si * y) * ft, (si * x + co * y) * ft, (z - base) * ft);

// Project axes and Lambert axes differ. Split the ground edge at the centre
// so a threshold must span two bottom triangles without leaving a T junction.
function make(depth = 6, width = wall.width, height = wall.height) {
  const half = width / 2;
  const corners = [0, height].flatMap((z) =>
    [
      [-half, 0],
      [half, 0],
      [half, depth],
      [-half, depth],
    ].map(([x, y]) => rev(x, y, z)),
  );
  corners.push(rev(0, 0, 0));
  const indices = [
    0, 8, 5, 8, 1, 5, 0, 5, 4, 0, 3, 2, 0, 2, 8, 8, 2, 1, 1, 2, 6, 1, 6, 5, 2,
    3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7, 4, 5, 6, 4, 6, 7,
  ];
  return {
    loops: [corners.slice(0, 4)],
    envelope: indices.map((i) => corners[i]),
  };
}

function depthAt(mesh: number[][], x: number, z: number) {
  const ray = new Ray(new Vector3(x, -1, z), new Vector3(0, 1, 0));
  const hit = new Vector3();
  let depth = Infinity;
  for (let i = 0; i < mesh.length; i += 3) {
    const [a, b, c] = mesh.slice(i, i + 3).map(world);
    if (ray.intersectTriangle(a, b, c, false, hit))
      depth = Math.min(depth, hit.y);
  }
  return depth;
}

function checkClosure(mesh: number[][]) {
  const sides = new Set<string>(),
    vertices = new Set<string>();
  for (let i = 0; i < mesh.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const a = mesh[i + j].join(','),
        b = mesh[i + ((j + 1) % 3)].join(',');
      vertices.add(a);
      sides.add(a + '/' + b);
    }
  }
  expect(sides.size).toBe(mesh.length);
  const closed = [...sides].every((k) =>
    sides.has(k.split('/').reverse().join('/')),
  );
  expect(closed).toBe(true);
  expect(vertices.size - mesh.length / 6).toBe(2);
}

it('keeps the ground, piers, arch and stored Revit vertices aligned on rotated axes', () => {
  const building = make(),
    before = JSON.stringify(building);
  const profiles = [
    entrance,
    { ...entrance, cx: -3, rise: 0.3 },
    { ...entrance, cx: 3, rise: 0 },
  ];
  const result = cutOpenings(building, shared, profiles);
  expect(result.accepted).toEqual([0, 1, 2]);
  expect(result.rejected).toEqual([]);
  expect(JSON.stringify(building)).toBe(before);
  checkClosure(result.envelope);
  for (const { cx, depth } of profiles) {
    expect(depthAt(result.envelope, cx, 0.01)).toBeCloseTo(depth, 5);
    expect(depthAt(result.envelope, cx, 3.18)).toBeCloseTo(depth, 5);
    expect(depthAt(result.envelope, cx + 1.1, 1.2)).toBeCloseTo(0, 5);
  }
  expect(depthAt(result.envelope, 0.9, 3.1)).toBeCloseTo(0, 5);
  expect(depthAt(result.envelope, 3.9, 3.1)).toBeCloseTo(0.32, 5);
  const points = result.envelope.map(world);
  for (const [x, z] of archCurve(0, 2, 3.2, 0.76)) {
    const target = new Vector3(x, 0, z);
    expect(points.some((p) => p.distanceTo(target) < 0.00001)).toBe(true);
  }
});

it('preserves previous grade cuts when adding upper bays and another wall', () => {
  const building = make();
  const first = cutOpenings(building, shared, [entrance]);
  const right = {
    ...wall,
    east: east + 6,
    north: north + 3,
    ux: 0,
    uy: 1,
    width: 6,
  };
  const result = cutOpenings(
    { ...building, envelope: first.envelope },
    shared,
    [windowBay, { ...windowBay, wall: right }, { ...windowBay, cx: 3 }],
  );
  expect(result.accepted).toEqual([0, 1, 2]);
  expect(depthAt(result.envelope, 0, 1)).toBeCloseTo(0.32, 5);
  for (const x of [0, 3])
    expect(depthAt(result.envelope, x, 5.4)).toBeCloseTo(0.19, 5);
  const side = result.envelope
    .map(world)
    .map((p) => rev(p.y - 3, 6 - p.x, p.z));
  expect(depthAt(side, 0, 5.4)).toBeCloseTo(0.19, 5);
  checkClosure(result.envelope);
});

it('reports rejected indices and prevents overlap, roof collisions and accidental tunnels', () => {
  const building = make(0.5);
  const result = cutOpenings(building, shared, [
    { ...windowBay, depth: 0.51 },
    { ...windowBay, depth: 0.45 },
    { ...windowBay, cx: 0.5 },
    { ...windowBay, cy: 8.3 },
    { ...windowBay, cx: 6 },
    { ...windowBay, depth: NaN },
    { ...windowBay, wall: { ...wall, ux: -1 } },
    { ...windowBay, rise: 1 },
  ]);
  expect(result.accepted).toEqual([1]);
  expect(result.rejected.map((r) => r.index)).toEqual([0, 2, 3, 4, 5, 6, 7]);
  expect(depthAt(result.envelope, 0, 5.4)).toBeCloseTo(0.45, 5);
  checkClosure(result.envelope);
  const duplicate = cutOpenings(
    { ...building, envelope: result.envelope },
    shared,
    [windowBay],
  );
  expect(duplicate.accepted).toEqual([]);
  expect(duplicate.envelope).toBe(result.envelope);
  const broken = building.envelope.slice(3);
  const open = cutOpenings({ ...building, envelope: broken }, shared, [
    windowBay,
  ]);
  expect(open.accepted).toEqual([]);
  expect(open.envelope).toBe(broken);
});

it('caps an overloaded elevation at 24,000 positions without losing accepted arches', () => {
  const wide = { ...wall, width: 32, height: 17 };
  const many = Array.from({ length: 112 }, (_, i) => ({
    wall: wide,
    cx: (i % 16) * 2 - 15,
    cy: 1.3 + 2.35 * Math.floor(i / 16),
    width: 0.8,
    height: 1.5,
    rise: 0.35,
    depth: 0.16,
  }));
  const result = cutOpenings(make(6, wide.width, wide.height), shared, many);
  expect(result.accepted.length).toBe(105);
  expect(result.rejected.length).toBe(7);
  expect(result.rejected.every((r) => r.reason.includes('Budget'))).toBe(true);
  expect(result.envelope.length).toBeLessThanOrEqual(24000);
  expect(result.envelope.length).toBeGreaterThan(23772);
  checkClosure(result.envelope);
});
