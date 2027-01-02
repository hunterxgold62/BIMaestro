import type { Proof } from './site-architecture';

type Site = {
  east: number;
  north: number;
  r?: number;
  groundAt?: (x: number, y: number) => number;
};
type Element = Proof['elements'][number];

// The shell starts at the lowest ground elevation of the whole footprint.
// The pavement can be several metres higher on the street side. Ground and
// base share the project datum in feet; wall coordinates are in metres.
export function streetGround(
  site: Site,
  block: { base: number },
  wall: Proof['wall'],
  cx: number,
): number | undefined {
  const { groundAt } = site;
  const { ux, uy } = wall;
  const x = wall.east - site.east + cx * ux;
  const y = wall.north - site.north + cx * uy;
  if (!groundAt || ![x, y, block.base].every(Number.isFinite) ||
      Math.abs(Math.hypot(ux, uy) - 1) > .001) return;

  const samples: number[] = [];
  // Sample perpendicular to the wall at the opening, not at the middle of
  // a sloping elevation. Avoid both the footprint edge and the carriageway.
  for (const distance of [.5, .8, 1.1]) {
    const east = x + distance * uy, north = y - distance * ux;
    if (site.r != null && Math.max(Math.abs(east), Math.abs(north)) > site.r) continue;
    const z = groundAt(east, north);
    if (Number.isFinite(z)) samples.push((z - block.base) * .3048);
  }
  // A break in grade across the sample line can be a stair or retaining
  // wall. Do not infer the level of a doorway from those samples.
  if (samples.length < 2) return;
  samples.sort((a, b) => a - b);
  if (samples[samples.length - 1] - samples[0] > .2) return;
  return samples.length === 3 ? samples[1] : (samples[0] + samples[1]) / 2;
}

// This only adjusts the uncertain lower edge of a closed image contour.
// Keep the lintel and initial detection, and do not infer a passage.
export function alignThreshold(f: Element, ground: number): Element {
  if (f.kind !== 'porte' || !f.imageContour || f.status !== 'estimated' ||
      f.confidence !== 'review' || f.rise || f.confirmedExit ||
      ![ground, f.cy, f.height].every(Number.isFinite) || ground < -.1) return f;
  const bottom = f.cy - f.height / 2;
  const top = f.cy + f.height / 2;
  // Cutters accept a threshold at zero or above a 15 mm clearance.
  const target = ground < .015 ? 0 : ground;
  const delta = target - bottom;
  const height = top - target;
  // Never bring an upper-floor opening down to street level. A small rise
  // above the pavement may be a real step. Preserve it unless buried.
  if (Math.abs(delta) > .5 || (delta >= -.2 && delta <= .01) ||
      height < 1.9 || height > 3.4) return f;
  return {
    ...f,
    fittedFrom: f.fittedFrom ?? {
      cx: f.cx, cy: f.cy, width: f.width, height: f.height, divisions: f.divisions,
    },
    cy: (top + target) / 2,
    height,
  };
}
