import { expect, it, vi } from 'vitest';
import { match } from './site-panorama-match';
import type { Camera } from './site-panorama-projection';

// Two offset samples of a periodic grid give two equally good global
// translations. Only the reciprocal, full-resolution patch stage may see
// the optional non-repeating fine detail. No matches are injected.
vi.mock('./site-panorama-projection', () => ({
  render: (pic: Camera['pic'], _frame: unknown, w: number, h: number) => {
    const image = new Uint8Array(w * h);
    const pitch = w / 12;
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const x = (i + 0.5) / pitch + pic.heading;
        const y = (j + 0.5) / pitch;
        const motif = 31 * Math.sin(x * Math.PI) + 32 * Math.cos(2 * x * Math.PI + y * y) +
          20 * Math.sin(y * 6 + x * 3 * Math.PI);
        const detail = pic.raw[0] && pitch === 30 ?
          85 * Math.sin(0.53 * (i + pic.heading * pitch) ** 2 + j * 0.76 + Math.cos(j * 3.2)) : 0;
        image[j * w + i] = Math.max(0, Math.min(255, Math.round(127 + motif + detail)));
      }
    }
    return image;
  },
}));

const wall = { w: 12, h: 9 };
function view(heading: number, marked: boolean): Camera {
  return {
    pic: { heading, raw: new Uint8ClampedArray([+marked]), X: 4096, Y: 2048 },
    frame: { up: [0, 0, 1], right: [1, 0, 0], f: [0, 1, 0] },
    z: 2, c: 0, d: 10, flipped: false, anchored: true,
  };
}

it('rejects repeated motifs when more than one displacement is plausible', () => {
  expect(match(view(0, false), view(1, false), wall, true)).toBeNull();
});

it('only resolves a global tie when independent local evidence agrees on one translation', () => {
  const a = view(0, true), b = view(1, true);
  expect(match(a, b, wall)).toBeNull();
  const result = match(a, b, wall, true);
  expect(result?.matches).toBeGreaterThanOrEqual(16);
  expect(result!.views[0].c - result!.views[1].c).toBeCloseTo(1, 1);
  expect(match(a, { ...b, anchored: false }, wall, true)).toBeNull();
});
