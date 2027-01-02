import { describe, expect, it } from 'vitest';
import { stereoDepth } from './site-facade-depth';

const W = 288,
  H = 192;
const wall = { width: 6, height: 4 };
const bay = { cx: 0.6, cy: 2.2, width: 1.6, height: 1.8 };
const poses = [
  { c: 2.1, d: 7.5, z: 1.3 },
  { c: -2.6, d: 9.4, z: 2 },
];
const detail = (x: number, z: number) =>
  119 +
  34 * Math.sin(37 * x + 8 * z) +
  32 * Math.cos(53 * z - 7 * x) +
  26 * Math.cos(14 * x + 21 * z) +
  22 * Math.sin(69 * x - 25 * z);

// Intersect each camera ray with a textured plane in world space.
// No manual pixel shifts or depth information are given to the matcher.
function render(depth: number, views = poses, texture = detail) {
  return views.map((camera, i) => {
    const rgb = new Uint8Array(W * H * 3);
    const scale = (camera.d + depth) / camera.d;
    for (let v = 0; v < H; v++) {
      for (let u = 0; u < W; u++) {
        const x = ((u + 0.5) / W - 0.5) * wall.width;
        const z = (1 - (v + 0.5) / H) * wall.height;
        const light = texture(
          (x + camera.c) * scale - camera.c,
          camera.z + (z - camera.z) * scale,
        );
        const p = (v * W + u) * 3;
        rgb[p] =
          rgb[p + 1] =
          rgb[p + 2] =
            Math.round(i ? light * 0.8 + 14 : light);
      }
    }
    return rgb;
  });
}

describe('Local facade stereo depth', () => {
  it.each([0.21, -0.15])(
    'recovers the signed offset %s m in either order',
    (offset) => {
      const images = render(offset);
      for (const reverse of [false, true]) {
        const result = stereoDepth(
          wall,
          reverse ? [...poses].reverse() : poses,
          reverse ? [...images].reverse() : images,
          W,
          H,
          bay,
          0.007,
        );
        expect(result).toBeDefined();
        expect(Math.abs(result!.depth - offset)).toBeLessThan(0.012);
        expect(result!.uncertainty).toBeGreaterThan(0.007);
        expect(result!.support).toBeGreaterThanOrEqual(4);
      }
    },
  );

  it('rejects insufficient disparity and a registration error comparable to the shift', () => {
    expect(
      stereoDepth(wall, poses, render(0), W, H, bay, 0.001),
    ).toBeUndefined();
    expect(
      stereoDepth(wall, poses, render(0.12), W, H, bay, 0.05),
    ).toBeUndefined();
    const narrow = [poses[0], { ...poses[0], c: 1.9 }];
    expect(
      stereoDepth(wall, narrow, render(0.4, narrow), W, H, bay, 0),
    ).toBeUndefined();
  });

  it('does not infer a depth on flat paint, repetitive blinds or mixed depths', () => {
    const flat = render(0.2, poses, () => 110);
    expect(stereoDepth(wall, poses, flat, W, H, bay, 0.01)).toBeUndefined();
    const level = [poses[0], { ...poses[0], c: -2.3 }];
    const repeats = render(
      0.2,
      level,
      (x, z) => 120 + 60 * Math.cos(x * 49) + 35 * Math.sin(z * 51),
    );
    expect(stereoDepth(wall, level, repeats, W, H, bay, 0.01)).toBeUndefined();
    const mixed = render(0.2),
      other = render(-0.15);
    const cut = Math.floor(H * (1 - bay.cy / wall.height)) * W * 3;
    mixed.forEach((v, i) => v.set(other[i].subarray(0, cut)));
    expect(stereoDepth(wall, poses, mixed, W, H, bay, 0.01)).toBeUndefined();
  });

  it('requires a valid camera pair, wall bounds, images and a finite residual', () => {
    const images = render(0.23);
    expect(
      stereoDepth(wall, poses.slice(0, 1), images, W, H, bay, 0),
    ).toBeUndefined();
    expect(
      stereoDepth(wall, poses, images.slice(0, 1), W, H, bay, 0),
    ).toBeUndefined();
    expect(
      stereoDepth(wall, poses, images, W, H, { ...bay, cy: 0.1 }, 0),
    ).toBeUndefined();
    expect(stereoDepth(wall, poses, images, W, H, bay, NaN)).toBeUndefined();
  });
});
