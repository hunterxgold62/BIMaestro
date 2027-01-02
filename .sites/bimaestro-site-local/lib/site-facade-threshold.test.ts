import { describe, expect, it } from 'vitest';
import type { Proof } from './site-architecture';
import { alignThreshold, streetGround } from './site-facade-threshold';

const ft = .3048;
const site = { east: 842577, north: 6520933, r: 85 };
const wall = { ...site, ux: 0, uy: 1, width: 10, height: 23 };
const block = { base: -3.25 / ft };
const door: Proof['elements'][number] = {
  kind: 'porte', cx: -3.93, cy: 5.281, width: .813, height: 2.646,
  status: 'estimated', confidence: 'review', imageContour: true,
  depthStatus: 'estimated', depth: .18, confirmedExit: false,
};

describe('terrain-relative threshold for a photographic contour', () => {
  it('uses the outside of an oriented wall, the local slope and the block datum', () => {
    const sample = { ...site, groundAt(x: number, y: number) {
      expect(x).toBeGreaterThan(0);
      return block.base + (3.98 - .08 * y + .02 * x) / ft;
    } };
    const z = streetGround(sample, block, wall, door.cx)!;
    expect(z).toBeCloseTo(4.3104, 5);
    expect(streetGround(sample, block, wall, 0)).toBeCloseTo(3.996, 5);
    const result = alignThreshold(door, z);
    expect(result.cy - result.height / 2).toBeCloseTo(z);
    expect(result.cy + result.height / 2).toBeCloseTo(door.cy + door.height / 2);
    expect(result).toMatchObject({
      confirmedExit: false, status: 'estimated', width: door.width, cx: door.cx,
      fittedFrom: { height: door.height, cy: door.cy },
    });
    expect(door).not.toHaveProperty('fittedFrom');
    expect(alignThreshold(result, z)).toBe(result);
  });

  it('abstains for missing data, cliffs and samples outside the terrain', () => {
    expect(streetGround(site, block, wall, 0)).toBeUndefined();
    expect(streetGround({ ...site, groundAt: () => NaN }, block, wall, 0)).toBeUndefined();
    expect(streetGround({ ...site, groundAt: x => x > 1 ? 2 : 0 }, block, wall, 0)).toBeUndefined();
    expect(streetGround({ ...site, r: .4, groundAt: () => { throw Error('outside'); } },
      block, wall, 0)).toBeUndefined();
  });

  it('preserves actual steps, manual work, arches and independently measured openings', () => {
    for (const z of [0, NaN, 3.8, 4.7]) expect(alignThreshold(door, z)).toBe(door);
    for (const override of [
      { kind: 'fenêtre' }, { kind: 'passage' }, { status: 'photograph' },
      { confidence: 'manual' }, { rise: .3 }, { confirmedExit: true }, { imageContour: false },
    ] as const) {
      const element = { ...door, ...override };
      expect(alignThreshold(element, 4.3)).toBe(element);
    }
  });

  it('keeps the ground cut valid and avoids implausibly short doors', () => {
    const atGrade = { ...door, cy: 1.5, height: 2.4 };
    const result = alignThreshold(atGrade, .008);
    expect(result.cy - result.height / 2).toBe(0);
    const short = { ...door, cy: 5, height: 2 };
    expect(alignThreshold(short, 4.3)).toBe(short);
  });
});
