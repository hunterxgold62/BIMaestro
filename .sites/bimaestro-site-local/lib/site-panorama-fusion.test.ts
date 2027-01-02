import { describe, expect, it, vi } from 'vitest';
import { detectPanorama } from './site-panorama-detect';
import { fusePanoramas, supportedOpening } from './site-panorama-fusion';

const wall = { east: 0, north: 0, ux: 1, uy: 0, width: 8, height: 6 };
const first = { d: 8, c: -1, z: 2, pic: { X: 4096 }, anchored: true };
const second = { ...first, c: 1 };
const pitch = 40,
  W = wall.width * pitch,
  H = wall.height * pitch;
const index = (x: number, y: number) => y * W + x;

// A neutral cladding pattern with horizontal and vertical joints, no bays.
function image(shift = 0, exposure = 0, width = W, height = H) {
  const rgb = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const joint = (x + 25 - shift) % 40 <= 3 || y % 20 < 2;
      const gray = (joint ? 90 : y < height / 2 ? 200 : 165) + exposure;
      rgb.fill(gray, 3 * (y * width + x), 3 * (y * width + x + 1));
    }
  return rgb;
}
const a = image();
const fuse = (b: Uint8Array, other = second) =>
  fusePanoramas(wall, [first, other], [a, b], W, H, pitch);

describe('Paired facade textures', () => {
  it('aligns exposure and tolerates a small residual without moving the metric grid', () => {
    const b = image(2, 24),
      copy = b.slice();
    const texture = fuse(b)!;
    expect(texture.coverage).toBeGreaterThan(0.99);
    expect(texture.anchored).toBe(true);
    for (const x of [3, 15, 18, 19, 318])
      for (const y of [5, 120, H - 5]) {
        const k = index(x, y);
        expect(texture.pixels[4 * k]).toBe(a[3 * k]);
        expect(texture.pixels[4 * k + 3]).toBe(255);
      }
    expect(b.every((value, i) => value === copy[i])).toBe(true);
  });

  it('mixes both colours and reports a missing absolute camera anchor', () => {
    const b = image();
    const k = index(W / 2, H / 2 + 5);
    b[3 * k] += 10;
    const texture = fuse(b, { ...second, anchored: false })!;
    expect(texture.pixels[4 * k]).toBe(a[3 * k] + 5);
    expect(texture.anchored).toBe(false);
  });

  it('keeps an occlusion transparent and excludes unsupported geometry', () => {
    const b = image();
    for (let y = 75; y < 165; y++)
      for (let x = 115; x < 205; x++) b.set([20, 120, 55], 3 * index(x, y));
    const texture = fuse(b)!;
    expect(texture.pixels[4 * index(155, 110) + 3]).toBe(0);
    expect(texture.coverage).toBeGreaterThan(0.85);
    expect(texture.coverage).toBeLessThan(0.93);
    const box = {
      cx: 0,
      cy: 3,
      width: 1,
      height: 1.5,
      centerDiff: 0,
      confidence: 'review' as const,
    };
    expect(supportedOpening(texture, wall, box)).toBe(false);
    expect(supportedOpening(texture, wall, { ...box, cx: 2 })).toBe(true);
  });

  it('projects a foreground obstacle from the surface grid even when the colours agree', () => {
    const heights = new Float32Array(400).fill(NaN);
    heights.fill(2.75, 14 * 20, 15 * 20);
    const texture = fusePanoramas(wall, [first, second], [a, a], W, H, pitch, {
      east: 0,
      north: 0,
      size: 20,
      r: 10,
      heights,
    })!;
    expect(texture.pixels[4 * index(145, 30) + 3]).toBe(255);
    expect(texture.pixels[4 * index(145, 165) + 3]).toBe(0);
    expect(texture.coverage).toBeGreaterThan(0.35);
    expect(texture.coverage).toBeLessThan(0.55);
  });

  it('rejects grazing views, undersampling, flat images and large exposure differences', () => {
    expect(fuse(a, { ...second, c: 40 })).toBeUndefined();
    expect(fuse(a, { ...second, d: 55, pic: { X: 1600 } })).toBeUndefined();
    expect(fuse(new Uint8Array(a.length).fill(170))).toBeUndefined();
    expect(fuse(image(0, -55))).toBeUndefined();
  });
});

// Exercise the detector contract independently of the cost and licensing
// of decoding full panoramas. Keep the actual edge and fusion algorithms.
vi.mock('./site-panorama-projection', () => ({
  camera: () => first,
  render: (_pic: unknown, _frame: unknown, w: number, h: number) =>
    image(0, 0, w, h),
}));
vi.mock('./site-panorama-match', () => ({
  match: () => ({
    views: [first, second],
    matches: 20,
    median: 0.05,
    p90: 0.1,
  }),
}));

it('retains a registered wall without openings only on explicit enrichment', () => {
  const shot = {
    id: 'a',
    width: 1600,
    height: 800,
    east: 0,
    north: -8,
    heading: 0,
    pixels: new Uint8ClampedArray(1600 * 800 * 4),
  };
  const views = [shot, { ...shot, id: 'b', east: 2 }];
  const ordinary = detectPanorama(wall, views);
  expect(ordinary.status).toBe('rejected');
  expect(ordinary.texture).toBeUndefined();
  const enriched = detectPanorama(wall, views, undefined, true);
  expect(enriched.status).toBe('review');
  expect(enriched.openings).toEqual([]);
  expect(enriched.preview).toBe(enriched.texture);
  expect(enriched.texture?.coverage).toBe(1);
  expect(enriched.viewIds).toEqual(['a', 'b']);
});
