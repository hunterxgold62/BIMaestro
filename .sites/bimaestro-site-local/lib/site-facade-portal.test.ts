import { expect, it } from 'vitest';
import { courtAxis } from './site-facade-portal';

const east = 700000,
  north = 6600000;
const wall = { east, north, ux: 1, uy: 0, width: 10 };
const outer = [
  [-5, 0],
  [5, 0],
  [5, 18],
  [-5, 18],
];
const court = [
  [-2, 7],
  [4, 7],
  [4, 11],
  [-2, 11],
];
const lateral = [
  [-4, 2],
  [-3, 2],
  [-3, 5],
  [-4, 5],
];

it('retains the original court index and the observed off-centre axis', () => {
  const rings = [outer, lateral, [...court, court[0]].reverse()];
  const axis = courtAxis(wall, east, north, rings, 0.6)!;
  expect(axis.distance).toBeCloseTo(7);
  expect(axis.court).toBe(2);
  expect(axis.offset).toBeCloseTo(-0.4);
  expect(Object.keys(axis).sort()).toEqual(['court', 'distance', 'offset']);
});

it('respects rotated grid coordinates and both polygon windings', () => {
  const ux = Math.cos(0.58),
    uy = Math.sin(0.58);
  const face = { ...wall, east: east - 24, north: north + 16, ux, uy };
  const rings = [outer, court].map((ring) =>
    ring.map(([a, b]) => [-24 + ux * a - uy * b, 16 + uy * a + ux * b]),
  );
  for (const polygons of [rings, rings.map((r) => [...r].reverse())]) {
    const axis = courtAxis(face, east, north, polygons)!;
    expect(axis.distance).toBeCloseTo(7);
    expect(axis.offset).toBeCloseTo(-1);
  }
});

it('refuses nonparallel faces, exterior notches, grazing corners and partial evidence', () => {
  const notch = [
    outer[0],
    outer[1],
    [5, 3],
    [-1, 3],
    [-1, 5],
    [5, 5],
    outer[2],
    outer[3],
  ];
  const oblique = [
    [-2, 7],
    [4, 8],
    [4, 11],
    [-2, 11],
  ];
  const outside = [
    [-2, 27],
    [4, 27],
    [4, 31],
    [-2, 31],
  ];
  const grazing = [
    [0, 3],
    [3, 2],
    [3, 4],
  ];
  for (const rings of [
    [outer],
    [outer, lateral],
    [outer, oblique],
    [outer, outside],
    [notch, court],
    [outer, grazing, court],
    [outer, court, court],
  ])
    expect(courtAxis(wall, east, north, rings)).toBeUndefined();
  for (const pose of [
    { ux: -1 },
    { width: 8 },
    { uy: 0.1 },
    { north: north + 1 },
  ])
    expect(
      courtAxis({ ...wall, ...pose }, east, north, [outer, court]),
    ).toBeUndefined();
  expect(courtAxis(wall, east, north, [outer, court], -2)).toBeUndefined();
});
