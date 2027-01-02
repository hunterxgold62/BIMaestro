import { afterEach, expect, it, vi } from 'vitest';
import proj4 from 'proj4';
import { districtTargets } from './site-street';

const site = {
  east: 652900,
  north: 6859500,
  r: 100,
  blocks: [{
    id: 'BATIMENT-1',
    base: 2,
    height: 30,
    rings: [[[-6, 0], [6, 0], [6, 10], [-6, 10], [-6, 0]]],
  }],
  groundAt: () => 0,
  aboveAt: undefined,
};
const geo = proj4(
  '+proj=lcc +lat_1=49 +lat_2=44 +lat_0=46.5 +lon_0=3 +x_0=700000 +y_0=6600000 +ellps=GRS80 +units=m',
  'WGS84',
);
const ign = 'https://panoramax.ign.fr';
const frame = (x: number) => ({
  id: String(x),
  collection: 'street',
  geometry: { coordinates: geo.forward([site.east + x, site.north - 9]) },
  links: [
    { rel: 'via', href: ign },
    { rel: 'license', href: 'https://www.etalab.gouv.fr/licence-ouverte-open-licence/' },
  ],
  properties: {
    license: 'etalab-2.0',
    datetime: '2025-01-01',
    updated: '2025-01-02',
    'geovisio:producer': 'IGN',
    'view:azimuth': 0,
    'pers:interior_orientation': { field_of_view: 360 },
  },
  assets: { hd: { href: ign + '/' + x + '.jpg' } },
});
const query = (quick: boolean, signal = new AbortController().signal) =>
  districtTargets(site, signal, () => {}, { quick, long: true });

afterEach(() => vi.unstubAllGlobals());

it.each([[false, 500], [true, 499]] as const)(
  'keeps one request for quick=%s and %i features',
  async (quick, n) => {
    const fetcher = vi.fn(async () => Response.json({ features: Array(n).fill({}) }));
    vi.stubGlobal('fetch', fetcher);
    await query(quick);
    expect(fetcher).toHaveBeenCalledTimes(1);
  },
);

it('splits only the saturated page, then merges documented shots within 100 m', async () => {
  const boxes: number[][] = [];
  const pages = [
    Array(500).fill({}),
    Array(500).fill(frame(-2)),
    [frame(2), frame(105)],
    [frame(-2)],
    [],
  ];
  vi.stubGlobal('fetch', async (url: string) => {
    const params = new URL(url).searchParams;
    expect(params.get('limit')).toBe('500');
    boxes.push(params.get('bbox')!.split(',').map(Number));
    return Response.json({ features: pages.shift() });
  });
  const result = await districtTargets(
    { ...site, r: 250 }, new AbortController().signal, () => {},
    { quick: true, radius: 250 },
  );
  expect(result.failed).toBe(0);
  expect(result.photos).toBe(2);
  expect(result.queue).toHaveLength(1);
  expect(result.queue[0].views.map((v) => v.id).sort()).toEqual(['-2', '2']);
  const [west, south, east, north] = boxes[0];
  const x = Number(((west + east) / 2).toFixed(5));
  const y = Number(((south + north) / 2).toFixed(5));
  expect(boxes.slice(1)).toEqual([
    [west, south, x, y],
    [x, south, east, y],
    [west, y, x, north],
    [x, y, east, north],
  ]);
});

it('keeps the original shots if a subdivision fails', async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ features: Array(500).fill(frame(-2)) }))
    .mockRejectedValueOnce(Error('Timeout'))
    .mockImplementation(async () => Response.json({ features: [frame(2)] }));
  vi.stubGlobal('fetch', fetcher);
  const result = await query(true);
  expect(result.failed).toBe(1);
  expect(result.photos).toBe(2);
  expect(result.queue).toHaveLength(1);
});

it('propagates cancellation during subdivision', async () => {
  const stop = new AbortController();
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ features: Array(500).fill({}) }))
    .mockImplementation(async () => {
      stop.abort();
      throw stop.signal.reason;
    });
  vi.stubGlobal('fetch', fetcher);
  await expect(query(true, stop.signal)).rejects.toMatchObject({ name: 'AbortError' });
});
