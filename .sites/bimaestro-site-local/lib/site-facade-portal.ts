type Wall = {
  east: number;
  north: number;
  ux: number;
  uy: number;
  width: number;
};

type Crossing = {
  court: number;
  distance: number;
  offset: number;
  entering: boolean;
  parallel: boolean;
  front: boolean;
};

// A footprint can constrain a possible axis, never prove an opening.
// The caller must independently verify both ends before cutting a volume.
// court is the original inner-ring index. offset is measured along the
// facade tangent, from the centre of the facing court edge to the hit.
export function courtAxis(
  wall: Wall,
  east: number,
  north: number,
  rings: number[][][],
  cx = 0,
): { distance: number; court: number; offset: number } | undefined {
  const x = wall.east - east,
    y = wall.north - north;
  const norm = Math.hypot(wall.ux, wall.uy);
  const eps = 0.02; // Survey projection and footprint simplification, metres
  if (
    rings.length < 2 ||
    ![x, y, norm, wall.width, cx].every(Number.isFinite) ||
    Math.abs(norm - 1) > 0.0005 ||
    Math.abs(cx) + eps >= wall.width / 2
  )
    return;
  const ux = wall.ux / norm,
    uy = wall.uy / norm;
  const hits: Crossing[] = [];
  let firstCorner = Infinity;
  for (const [court, ring] of rings.entries()) {
    if (ring.length < 3) return;
    const points = ring.map(([e, n]) => [
      (e - x) * ux + (n - y) * uy - cx,
      (n - y) * ux - (e - x) * uy,
    ]);
    // Work with either winding. A ray into the footprint must first enter
    // the outer polygon, then the interior of a courtyard.
    let area = 0;
    for (let i = 0; i < points.length; i++) {
      const [u, v] = points[i],
        [s, t] = points[(i + 1) % points.length];
      area += u * t - s * v;
      if (Math.abs(u) <= eps && v >= -eps)
        firstCorner = Math.min(firstCorner, v);
    }
    if (!Number.isFinite(area) || Math.abs(area) <= eps * eps) return;
    for (let i = 0; i < points.length; i++) {
      const [u, v] = points[i],
        [s, t] = points[(i + 1) % points.length];
      if (u < 0 === s < 0) continue;
      const du = s - u,
        dv = t - v;
      const distance = v - (u / du) * dv;
      if (distance < -eps) continue;
      const offset = -(u + s) / 2;
      hits.push({
        court,
        distance,
        offset,
        entering: du * area > 0,
        parallel: Math.abs(dv) <= Math.abs(du) * Math.tan(Math.PI / 90),
        front:
          court === 0 &&
          Math.max(Math.abs(v), Math.abs(t)) <= eps &&
          Math.abs(Math.abs(du) - wall.width) <= 2 * eps &&
          Math.abs(offset - cx) <= eps,
      });
    }
  }
  hits.sort((a, b) => a.distance - b.distance);
  const [front, entry, exit] = hits;
  // Never look through an intervening wall, corner, overlapping courtyard
  // or exterior notch to find a better-aligned face farther away.
  if (
    !front?.front ||
    !front.parallel ||
    !front.entering ||
    !entry?.court ||
    !entry.entering ||
    !entry.parallel ||
    entry.distance <= eps ||
    firstCorner <= entry.distance + eps ||
    exit?.court !== entry.court ||
    exit.entering ||
    exit.distance <= entry.distance + eps ||
    !hits.some(
      (h) => !h.court && !h.entering && h.distance > exit.distance + eps,
    )
  )
    return;
  const { distance, court, offset } = entry;
  return { distance, court, offset };
}
