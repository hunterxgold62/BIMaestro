import { afterEach, expect, it, vi } from 'vitest';
import { cameras, districtTargets, targets, type Camera } from './site-street';

const ign = 'https://panoramax.ign.fr';
const credit = {
  rel: 'license',
  href: 'https://alliance.numerique.gouv.fr/licence-ouverte-open-licence/',
};
const origin = { rel: 'via', href: ign, instance_name: 'ign' };
const photo = {
  id: '00000000-0000-4000-8000-000000000002',
  collection: '00000000-0000-4000-8000-000000000003',
  geometry: { coordinates: [4.917, 45.697] },
  links: [credit, origin],
  providers: [{ roles: ['producer'], name: 'ecartip' }],
  properties: {
    license: 'etalab-2.0',
    datetime: '2026-11-02T14:30:39+00:00',
    updated: '2026-11-26T09:46:21.259205+00:00',
    'geovisio:visibility': 'anyone',
    'view:azimuth': 171,
    'pers:interior_orientation': { field_of_view: 360 },
    'panoramax:horizontal_pixel_density': 16,
    'quality:horizontal_accuracy': 4,
  },
  assets: {
    hd: {
      href: 'https://panoramax-storage-public-fast.s3.gra.perf.cloud.ovh.net/main-pictures/7a/84/aa/da/1b66-4db5-98f9-25162a407479.jpg',
    },
  },
};
const block = (id: string, x: number, y: number, width = 12, length = 10) => ({
  id: 'BATIMENT' + id,
  base: 0,
  height: 30,
  rings: [
    [
      [x, y],
      [x + width, y],
      [x + width, y + length],
      [x, y + length],
      [x, y],
    ],
  ],
});
const house = block('A', 0, 0),
  other = block('B', 170, -160);
const site = {
  east: 0,
  north: 0,
  r: 250,
  blocks: [house, other],
  groundAt: () => 0,
  aboveAt: undefined,
};
const pair = (view: Camera, x = 0, y = 0) =>
  [4, 8].map((dx) => ({
    ...view,
    east: x + dx,
    north: y - 9,
    id: view.id + dx,
  }));
const [camera] = cameras([photo]);

afterEach(() => vi.unstubAllGlobals());

it('tracks both dates and requires matching rights on the original instance and item', () => {
  expect(camera).toMatchObject({
    instance: ign,
    author: 'ecartip',
    date: '2026-11-02',
    updated: '2026-11-26',
    accuracy: 4,
    pixelsPerDegree: 16,
  });
  const properties = photo.properties;
  for (const invalid of [
    { links: [credit] },
    { links: [credit, { ...origin, href: ign + '.example.org' }] },
    { links: [origin, { ...credit, href: 'https://example.org/' }] },
    { providers: [] },
    { properties: { ...properties, updated: '' } },
    { properties: { ...properties, datetime: '2026-02-31' } },
    { properties: { ...properties, license: 'CC-BY-SA-4.0' } },
    { properties: { ...properties, 'geovisio:visibility': 'private' } },
  ]) {
    const [unverified] = cameras([{ ...photo, ...invalid }]);
    // The existing two-view bay search still handles these inputs as before.
    expect(targets(site, pair(unverified))).toHaveLength(1);
    expect(targets(site, pair(unverified), undefined, {})).toHaveLength(0);
  }
});

it('limits selected walls by building and distance without filtering the occluders', () => {
  const shots = [...pair(camera), ...pair(camera, 170, -160)];
  const ids = (scope: Parameters<typeof targets>[3]) =>
    targets(site, shots, undefined, scope).map((t) => t.buildingId);
  expect(ids({})).toEqual([house.id, other.id]);
  expect(ids({ radius: 15 })).toEqual([house.id]);
  expect(ids({ buildingIds: [other.id] })).toEqual([other.id]);
  expect(ids({ buildingIds: [other.id], radius: 15 })).toEqual([]);
  // The left side of the facade is hidden although both central rays are clear.
  const scene = { ...site, blocks: [house, block('C', 2, -5, 1.2, 1)] };
  expect(targets(scene, pair(camera))).toHaveLength(1);
  expect(
    targets(scene, pair(camera), undefined, { buildingIds: [house.id] }),
  ).toEqual([]);
});

it('prefers newer or better sampled views at equal angle and baseline', () => {
  for (const evidence of [
    { date: '2013-01-01' },
    { pixelsPerDegree: 6 },
    { accuracy: 14 },
  ]) {
    const worse = pair({ ...camera, sequence: 'older', id: 'B', ...evidence });
    const [winner] = targets(site, [...worse, ...pair(camera)], undefined, {});
    expect(winner.views.map((p) => p.sequence)).toEqual([
      camera.sequence,
      camera.sequence,
    ]);
  }
});

it('skips empty selections and confines the query to the selected building plus camera margin', async () => {
  const model = { ...site, east: 842577, north: 6520933 };
  const fetcher = vi.fn(async (_url: string) =>
    Response.json({ features: [] }),
  );
  vi.stubGlobal('fetch', fetcher);
  const search = (buildingIds: string[], radius?: number) =>
    districtTargets(model, new AbortController().signal, () => {}, {
      buildingIds,
      radius,
    });
  await search([]);
  await search([other.id], 100);
  expect(fetcher).not.toHaveBeenCalled();
  await search([house.id]);
  expect(fetcher).toHaveBeenCalledTimes(1);
  const bbox = new URL(fetcher.mock.calls[0][0]).searchParams
    .get('bbox')!
    .split(',')
    .map(Number);
  expect(bbox[2] - bbox[0]).toBeLessThan(0.0012);
  expect(bbox[3] - bbox[1]).toBeLessThan(0.0009);
});
