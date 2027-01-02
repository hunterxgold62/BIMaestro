import { expect, it, vi } from 'vitest';
import { targets, type Camera } from './site-street';

const east = 652900, north = 6859500;
const site = {
  east, north, r: 100,
  blocks: [{
    id: 'BATIMENT-1',
    base: 30,
    height: 36,
    rings: [[[-6, 0], [6, 0], [6, 10], [-6, 10], [-6, 0]]],
  }],
  groundAt: () => 30,
  aboveAt: undefined,
};
const shot = (x: number, sequence: string, y = -9): Camera => ({
  id: String(x), east: east + x, north: north + y, heading: 0,
  sequence, url: 'https://panoramax.ign.fr/' + x + '.jpg',
  instance: 'https://panoramax.ign.fr', author: 'IGN',
  license: 'etalab-2.0', date: '2025-01-01', updated: '2025-01-02',
});
const first = [shot(-2, 'main'), shot(2, 'main')];
const other = [shot(-4, 'side'), shot(4, 'side')];
const photos = [...first, ...other];
const quick = { long: true, quick: true };
const trees = (x: number, y: number) =>
  Math.abs(x) < 2.1 && y > -7.6 && y < -6.4 ? 12 : 0;

it('prefers the less obscured pair only during the quick scan', () => {
  const scene = { ...site, aboveAt: trees };
  expect(targets(scene, photos, undefined, { long:true })[0].views).toEqual(first);
  expect(targets(scene, photos, undefined, quick)[0].views).toEqual(other);
  expect(targets(scene, first, undefined, quick)[0].views).toEqual(first);
});

it('uses terrain and building base in feet and canopy height in metres', () => {
  const scene = { ...site, aboveAt: trees };
  const lower = {
    ...scene, groundAt: () => 0,
    blocks: [{ ...site.blocks[0], base: 0 }],
  };
  const score = targets(scene, first, undefined, quick)[0].score;
  expect(score).toBeCloseTo(targets(lower, first, undefined, quick)[0].score, 6);
  expect(score).toBeGreaterThan(targets(site, first, undefined, quick)[0].score + 0.4);
});

it('ignores missing measurements, the wall itself and objects at the camera', () => {
  const reference = targets(site, photos, undefined, quick)[0];
  for (const aboveAt of [
    () => null, () => NaN, () => 0,
    (x: number, y: number) => y > -1.5 || y < -8.5 ? 20 : 0,
  ]) {
    const [result] = targets({ ...site, aboveAt }, photos, undefined, quick);
    expect(result.views).toEqual(reference.views);
    expect(result.score).toBeCloseTo(reference.score, 7);
  }
});

it('bounds raster queries and retains the shortest accepted camera distance', () => {
  const aboveAt = vi.fn(() => 0);
  const scene = { ...site, aboveAt };
  const near = [shot(-1, 'near', -3), shot(1, 'near', -3)];
  expect(targets(scene, near, undefined, quick)[0].views).toEqual(near);
  expect(aboveAt).not.toHaveBeenCalled();
  targets(scene, photos, undefined, quick);
  expect(aboveAt.mock.calls.length).toBeGreaterThan(0);
  expect(aboveAt.mock.calls.length).toBeLessThanOrEqual(photos.length * 9 * 48);
});
