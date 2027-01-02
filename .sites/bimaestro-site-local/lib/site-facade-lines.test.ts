import { expect, it } from 'vitest';
import { facadeLines } from './site-facade-lines';

const wall = { width: 6, height: 8 };
function image() {
  const width = 240,
    height = 320;
  const pixels = new Uint8ClampedArray(width * height * 4);
  function paint(
    x0: number,
    x1: number,
    y: number,
    rows: number,
    gray: number,
    alpha = 255,
  ) {
    for (let j = y; j < y + rows; j++)
      for (let x = x0; x < x1; x++) {
        const i = 4 * (j * width + x);
        pixels[i] = pixels[i + 1] = pixels[i + 2] = gray;
        pixels[i + 3] = alpha;
      }
  }
  paint(0, width, 0, height, 120);
  function profile(top: number, contrast = 34) {
    paint(20, 200, top - 1, 3, 120 + contrast);
    paint(20, 200, top + 9, 3, 120 - contrast);
  }
  return { width, height, pixels, paint, profile };
}

it('retains the observed span and height, never replicates profiles between floors', () => {
  const texture = image();
  texture.profile(33);
  texture.profile(184);
  const lines = facadeLines(texture, wall, []);
  expect(lines).toHaveLength(2);
  for (const [index, top] of [33, 184].entries()) {
    const feature = lines[index];
    expect(feature.kind).toBe(index === 0 ? 'corniche' : 'moulure');
    expect(feature.confidence).toBe('review');
    expect(feature.projection).toBeGreaterThan(0);
    expect(feature.cx).toBeCloseTo(-0.25);
    expect(feature.width).toBeCloseTo(4.5);
    expect(feature.height).toBeCloseTo(0.25);
    expect(Math.abs(feature.cy - (8 - (top + 5.5) / 40))).toBeLessThan(0.03);
  }
});

it('rejects wires, weak contrast, a single paint boundary and fragmented sills', () => {
  const texture = image();
  texture.paint(0, 240, 26, 2, 20);
  texture.paint(0, 240, 40, 2, 20);
  texture.profile(96, 4);
  for (const x of [0, 80, 160]) {
    texture.paint(x, x + 55, 140, 3, 175);
    texture.paint(x, x + 55, 150, 3, 55);
  }
  texture.paint(0, 240, 210, 110, 210);
  expect(facadeLines(texture, wall, [])).toEqual([]);
});

it('does not connect a line across an occluded strip or a window', () => {
  const texture = image();
  texture.profile(155);
  expect(
    facadeLines(texture, wall, [{ cx: 0, cy: 4, width: 1, height: 2 }]),
  ).toEqual([]);
  texture.paint(100, 120, 158, 3, 0, 0);
  expect(facadeLines(texture, wall, [])).toEqual([]);
  texture.pixels.fill(0);
  expect(facadeLines(texture, wall, [])).toEqual([]);
});

it('tracks a small vertical drift of both edges until the first masked column',()=>{
  const texture=image();
  texture.profile(33);
  texture.paint(200,240,35,3,155);
  texture.paint(200,240,45,3,85);
  texture.paint(226,227,29,25,100,0);
  const [line]=facadeLines(texture,wall,[]);
  expect(line.width).toBeCloseTo(4.5);
  expect(line.bandExtent?.width).toBeCloseTo((226-20)/40);
  expect(line.bandExtent?.cx).toBeCloseTo((226+20-240)/80);
});
