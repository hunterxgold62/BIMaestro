import { it, expect } from 'vitest';
import type { Feature } from './site-architecture';
import { observedRailings } from './site-facade-railings';

const wall = { width: 12, height: 9 };
const opening: Feature = {
  kind: 'fenêtre',
  confidence: 'strong',
  cx: 0,
  cy: 4.25,
  width: 1.8,
  height: 2.5,
};
function elevation() {
  const width = 480,
    height = 360,
    pixels = new Uint8ClampedArray(width * height * 4);
  function paint(
    x0: number,
    x1: number,
    y0: number,
    y1: number,
    tone: number,
    alpha = 255,
  ) {
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        const k = 4 * (width * y + x);
        pixels[k] = pixels[k + 1] = pixels[k + 2] = tone;
        pixels[k + 3] = alpha;
      }
  }
  paint(0, width, 0, height, 185);
  paint(204, 276, 140, 240, 129);
  function rails() {
    for (const y of [200, 238]) paint(190, 290, y, y + 1, 36);
    for (const x of [190, 289]) paint(x, x + 1, 200, 239, 36);
  }
  function plate() {
    paint(190, 290, 239, 246, 194);
    paint(190, 290, 246, 249, 80);
  }
  function posts(through = false) {
    for (let x = 196; x <= 284; x += 8)
      if (x !== 236) paint(x, x + 1, through ? 145 : 200, 239, 36);
  }
  const observe = () =>
    observedRailings({ width, height, pixels }, wall, [opening]);
  return { rails, plate, posts, observe, paint, width, height, pixels };
}
it('locates the bars without filling a missing interval or inferring a slab', () => {
  const image = elevation();
  image.rails();
  image.posts();
  const features = image.observe();
  expect(features).toHaveLength(1);
  const rail = features[0];
  expect(rail).toMatchObject({
    kind: 'garde-corps',
    confidence: 'review',
    balusters: 11,
  });
  expect(rail.width).toBeCloseTo(2.5);
  expect(rail.height).toBeCloseTo(0.95);
  expect(rail.divisions!.vertical).toHaveLength(11);
  expect(rail.divisions!.vertical[5] - rail.divisions!.vertical[4]).toBeCloseTo(
    0.16,
  );
});
it('requires a separate broad edge with a local shadow below the railing', () => {
  const image = elevation();
  image.rails();
  image.posts();
  image.plate();
  const [guard, slab] = image.observe();
  expect(slab).toMatchObject({
    kind: 'balcon',
    confidence: 'review',
    projection: guard.projection,
  });
  expect(slab.cy + slab.height / 2).toBeLessThanOrEqual(
    guard.cy - guard.height / 2,
  );
  expect(slab.height).toBeGreaterThan(0.1);
  image.paint(0, 480, 246, 249, 80);
  expect(image.observe().map((f) => f.kind)).toEqual(['garde-corps']);
});
it('rejects grilles continuing above the rail, sparse mullions, wires and masks', () => {
  const grille = elevation();
  grille.rails();
  grille.posts(true);
  grille.plate();
  expect(grille.observe()).toEqual([]);
  const window = elevation();
  window.rails();
  window.paint(239, 242, 141, 240, 32);
  expect(window.observe()).toEqual([]);
  const masked = elevation();
  masked.rails();
  masked.posts();
  masked.plate();
  masked.paint(200, 225, 199, 240, 0, 0);
  expect(masked.observe()).toEqual([]);
});

it('does not classify a partial grille inside the glazing as a balcony', () => {
  const image = elevation();
  for (const y of [200, 238]) image.paint(205, 275, y, y + 1, 36);
  for (let x = 208; x < 275; x += 6) image.paint(x, x + 1, 200, 239, 36);
  expect(image.observe()).toEqual([]);
});

it('retains independently measured crosses and rejects a single diagonal cable',()=>{
  const image=elevation();
  image.rails();
  function stroke(a:number,b:number){
    for(let j=0;j<=38;j++){
      const x=Math.round(a+(b-a)*j/38);
      image.paint(x,x+1,200+j,201+j,24);
    }
  }
  stroke(195,222);
  expect(image.observe()).toHaveLength(0);
  stroke(222,195);
  stroke(225,252);stroke(252,225);
  stroke(255,282); // Unpaired stroke
  const [rail]=image.observe();
  expect(rail.braces).toHaveLength(4);
  expect(rail.braces![0][0]).toBeCloseTo(.055,1);
  expect(rail.braces![0][1]).toBeCloseTo(.325,1);
  expect(rail.balusters).toBe(0);
});
it('requires corroboration for ironwork too fine to resolve individual bars', () => {
  const image = elevation();
  const bays = [-1.8, 1.8].map((cx) => ({ ...opening, cx }));
  const linePair = (centre: number) => {
    image.paint(centre - 36, centre + 36, 140, 240, 129);
    for (const y of [200, 238])
      image.paint(centre - 40, centre + 40, y, y + 1, 36);
    for (const x of [centre - 40, centre + 39])
      image.paint(x, x + 1, 200, 239, 36);
  };
  linePair(168);
  expect(observedRailings(image, wall, bays)).toEqual([]);
  linePair(312);
  const result = observedRailings(image, wall, bays);
  expect(result.map((v) => v.kind)).toEqual(['garde-corps', 'garde-corps']);
  for (const rail of result) expect(rail.divisions!.vertical).toEqual([]);
});
