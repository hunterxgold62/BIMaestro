import { afterEach, expect, it, vi } from 'vitest';
import proj4 from 'proj4';
import { districtTargets, targets, type Camera } from './site-street';

const ign = 'https://panoramax.ign.fr';
const house = (x = 0, y = 0) => ({
  id: 'BATIMENT-1',
  base: 2,
  height: 30,
  rings: [
    [
      [x - 6, y],
      [x + 6, y],
      [x + 6, y + 10],
      [x - 6, y + 10],
      [x - 6, y],
    ],
  ],
});
const site = {
  east: 0,
  north: 0,
  r: 250,
  blocks: [house()],
  groundAt: () => 0,
  aboveAt: undefined,
};
const long = { long: true, courtyard: true };
const camera = (
  x: number,
  id: string,
  sequence = 'main',
  north = -9,
): Camera => ({
  id,
  east: x,
  north,
  heading: 0,
  sequence,
  url: ign + '/' + id + '.jpg',
  instance: ign,
  author: 'IGN',
  license: 'etalab-2.0',
  date: '2025-01-01',
  updated: '2025-01-02',
  pixelsPerDegree: 16,
  accuracy: 3,
});
const first = [camera(-2, 'a'), camera(2, 'b')];
const second = [camera(-4, 'c', 'other'), camera(4, 'd', 'other')];
const shots = [...first, ...second];
afterEach(() => vi.unstubAllGlobals());

it('offers one independent stereo pair on the same wall in long mode only', () => {
  expect(targets(site, shots, undefined, {})[0].alternate).toBeUndefined();
  const [t] = targets(
    site,
    [...shots, camera(-5, 'e'), camera(5, 'f')],
    undefined,
    long,
  );
  expect(t.views).toEqual(first);
  expect(t.alternate).toEqual({
    buildingId: t.buildingId,
    wall: t.wall,
    base: t.base,
    views: second,
    score: expect.any(Number),
  });
  expect(t.alternate?.alternate).toBeUndefined();
  // A second pass down the same street is also useful within a single survey.
  const oneSequence = shots.map((p) => ({ ...p, sequence: 'one' }));
  const [other] = targets(site, oneSequence, undefined, long);
  expect(
    new Set([...other.views, ...other.alternate!.views].map((p) => p.id)).size,
  ).toBe(4);
});

it('rejects repeated poses, image aliases, undocumented or poorly sampled retries', () => {
  for (const bad of [
    { ...second[0], id: first[0].id },
    { ...second[0], url: first[0].url + '?version=2' },
    { ...second[0], east: first[0].east - 0.1 },
    { ...second[0], east: first[0].east * 2, north: first[0].north * 2 },
    { ...second[0], author: '' },
    { ...second[0], accuracy: 15 },
    { ...second[0], pixelsPerDegree: 2 },
    { ...second[0], sequence: 'unrelated' },
    { ...second[0], east: 3.5 },
  ]) {
    const [t] = targets(site, [...first, bad, second[1]], undefined, long);
    expect(t.views).toEqual(first);
    expect(t.alternate).toBeUndefined();
  }
});

it('retains a visible pair after a long burst and rejects the occluded retry', () => {
  const baseline = [
    camera(0, 'start'),
    camera(0.25, 'next'),
    camera(1.7, 'end'),
  ];
  const [pair] = targets(site, baseline, undefined, long);
  expect(pair.views.map((v) => v.id)).toEqual(['start', 'end']);
  const burst = Array.from({ length: 24 }, (_, i) =>
    camera(i / 1000, 'burst' + i, 'burst'),
  );
  expect(targets(site, [...burst, ...shots], undefined, {})).toHaveLength(0);
  const [t] = targets(site, [...burst, ...shots], undefined, long);
  expect(t.alternate?.views).toEqual(second);
  const obstacle = {
    ...house(),
    id: 'BATIMENT-2',
    rings: [
      [
        [-4.3, -8],
        [-3.8, -8],
        [-3.8, -7.7],
        [-4.3, -7.7],
      ],
    ],
  };
  const [visible] = targets(
    { ...site, blocks: [house(), obstacle] },
    shots,
    undefined,
    { ...long, buildingIds: [house().id] },
  );
  expect(visible.views).toEqual(first);
  expect(visible.alternate).toBeUndefined();
});

it('checks intermediate sightlines against unselected narrow obstacles', () => {
  // Halfway to the centre, x = -0.4 corresponds to the ray from -2 to +1.2.
  const obstacle = {
    ...house(),
    id: 'BATIMENT-2',
    rings: [
      [
        [-0.48, -4.55],
        [-0.32, -4.55],
        [-0.32, -4.45],
        [-0.48, -4.45],
      ],
    ],
  };
  const scene = { ...site, blocks: [house(), obstacle] };
  expect(targets(scene, first, undefined, {})).toHaveLength(1);
  expect(
    targets(scene, first, undefined, { ...long, buildingIds: [house().id] }),
  ).toEqual([]);
});

it('limits wall centres and both pairs to the smaller of the site, requested radius and 250 m', () => {
  const at = (x: number, y: number, r: number, radius: number) =>
    targets(
      { ...site, r, blocks: [house(x, y)] },
      shots.map((p) => ({
        ...p,
        east: p.east + x,
        north: p.north + y,
      })),
      undefined,
      { ...long, radius },
    );
  expect(at(0, 0, 75, 0)).toEqual([]);
  expect(at(0, 76, 75, 250)).toEqual([]);
  expect(at(0, 101, 250, 100)).toEqual([]);
  expect(at(180, 180, 500, 500)).toEqual([]);
  expect(at(0, 250, 500, 500)[0].alternate).toBeDefined();
  expect(at(0, -242, 500, 500)).toEqual([]);
  expect(at(0, 0, 75, 9.5)[0].alternate).toBeUndefined();
});

it('combines sectors before pairing and counts each documented capture and wall once', async () => {
  const geo = proj4(
    '+proj=lcc +lat_1=49 +lat_2=44 +lat_0=46.5 +lon_0=3 +x_0=700000 +y_0=6600000 +ellps=GRS80 +units=m',
    'WGS84',
  );
  const local = { ...site, east: 652900, north: 6859500, blocks: [house(80)] };
  const features = shots.map((p) => ({
    id: p.id,
    collection: p.sequence,
    geometry: {
      coordinates: geo.forward([
        local.east + 80 + p.east,
        local.north + p.north,
      ]),
    },
    links: [
      { rel: 'via', href: ign },
      {
        rel: 'license',
        href: 'https://www.etalab.gouv.fr/licence-ouverte-open-licence/',
      },
    ],
    properties: {
      license: p.license,
      datetime: p.date,
      updated: p.updated,
      'geovisio:producer': p.author,
      'view:azimuth': 0,
      'pers:interior_orientation': { field_of_view: 360 },
    },
    assets: { hd: { href: p.url } },
  }));
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ features: [features[0], features[2]] }),
    )
    .mockResolvedValueOnce(
      Response.json({ features: [features[1], features[2], features[3]] }),
    );
  vi.stubGlobal('fetch', fetcher);
  const result = await districtTargets(
    local,
    new AbortController().signal,
    () => {},
    long,
  );
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(result.failed).toBe(0);
  expect(result.photos).toBe(4);
  expect(result.queue).toHaveLength(1);
  expect(result.queue[0].alternate).toBeDefined();
});
