import { it, expect } from 'vitest';
import type { Feature } from './site-architecture';
import { observedJoinery } from './site-facade-joinery';

const wall = { width: 6, height: 6 };
const opening: Feature = {
  kind: 'fenêtre',
  confidence: 'strong',
  cx: 0,
  cy: 3,
  width: 2,
  height: 3,
};
function fixture() {
  const width = 240,
    height = 240,
    pixels = new Uint8ClampedArray(width * height * 4);
  function paint(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    tone: number,
    alpha = 255,
  ) {
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        const i = 4 * (y * width + x);
        pixels[i] = pixels[i + 1] = pixels[i + 2] = tone;
        pixels[i + 3] = alpha;
      }
  }
  paint(0, 0, width, height, 135);
  paint(80, 60, 160, 180, 60);
  return { width, height, pixels, paint };
}
it('requires visible trim on both sides and the head, not just a window edge', () => {
  const image = fixture();
  const detect = () => observedJoinery(image, wall, [opening]);
  expect(detect()).toEqual([]);
  image.paint(73, 53, 80, 180, 190);
  image.paint(160, 53, 167, 180, 190);
  expect(detect()).toEqual([]);
  image.paint(80, 53, 160, 60, 190);
  const detected = detect();
  expect(detected.map((o) => o.kind)).toEqual(['encadrement']);
  expect(detected[0].width).toBeGreaterThan(opening.width);
  expect(detected[0].height).toBeGreaterThan(opening.height);
  expect(detected[0].confidence).toBe('review');
  expect(
    observedJoinery(image, wall, [{ ...opening, confidence: 'review' }]),
  ).toEqual([]);
});
it('measures a local sill and discards a continuous band and transparent shadow', () => {
  const image = fixture();
  image.paint(71, 180, 169, 184, 200);
  image.paint(71, 184, 169, 187, 74);
  const [sill] = observedJoinery(image, wall, [opening]);
  expect(sill.kind).toBe('appui');
  expect(sill.width).toBeCloseTo(98 / 40);
  expect(sill.cy).toBeCloseTo(1.45, 1);
  image.paint(71, 184, 169, 187, 0, 0);
  expect(observedJoinery(image, wall, [opening])).toEqual([]);
  image.paint(0, 180, 240, 184, 200);
  image.paint(0, 184, 240, 187, 74);
  expect(observedJoinery(image, wall, [opening])).toEqual([]);
});
it('keeps only the strip carrying aligned roller slats at the top of the pane', () => {
  const image = fixture();
  for (let y = 68; y <= 92; y += 4) image.paint(80, y, 160, y + 1, 36);
  const [shutter] = observedJoinery(image, wall, [opening]);
  expect(shutter).toMatchObject({
    kind: 'volet',
    rolling: true,
    confidence: 'review',
  });
  expect(shutter.height).toBeCloseTo(0.6);
  image.paint(80, 60, 130, 100, 60);
  expect(observedJoinery(image, wall, [opening])).toEqual([]);
  image.pixels.fill(0);
  expect(observedJoinery(image, wall, [opening])).toEqual([]);
});
