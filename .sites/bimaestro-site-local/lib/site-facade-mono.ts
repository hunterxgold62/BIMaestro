type Size = { width: number; height: number };
type Pose = { c: number; d: number; z: number };
type Bay = Size & {
  cx: number;
  cy: number;
  depthStatus?: string;
  stereo?: { depth: number; uncertainty: number };
};
const { abs, floor, max, min, round, sign } = Math;
const median = (a: number[]) => a.sort((x, y) => x - y)[floor(a.length / 2)];

// In one rectified photo, the rear edge of a visible jamb projects towards
// the camera. Back-project its width only when two distinct darkening steps
// (wall -> reveal -> pane) recur along that side. The estimate assumes a
// square return; a cast shadow alone cannot establish metric depth.
export function monoDepth(
  wall: Size, view: Pose, rgb: Uint8Array, W: number, H: number, bay: Bay,
): number | undefined {
  const { stereo, depthStatus, width, height, cx, cy } = bay;
  if (depthStatus && depthStatus !== 'estimated' && depthStatus !== 'unknown') return;
  if (stereo && stereo.depth >= .1 && stereo.depth <= .36 &&
      stereo.uncertainty < stereo.depth / 2) return;
  if (!Number.isSafeInteger(W) || !Number.isSafeInteger(H) || W <= 0 || H <= 0 ||
      rgb.length !== 3 * W * H || !(wall.width > 0 && wall.height > 0) ||
      !Number.isFinite(cx + cy + view.c + view.d + view.z) || view.d < 1.3 ||
      !(width >= .5 && width <= 2.4 && height >= .9 && height <= 3.9) ||
      abs(cx) + width / 2 > wall.width / 2 || cy < height / 2 || cy + height / 2 > wall.height) return;
  const sx = W / wall.width, sy = H / wall.height;
  if (min(sx, sy) < 20 || min(width * sx, height * sy) < 22) return;
  const x = W / 2 + cx * sx, y = H - cy * sy;

  function axis(vertical: boolean) {
    const offset = vertical ? cy - view.z : cx + view.c;
    const span = vertical ? height : width;
    const pitch = vertical ? sy : sx;
    const reach = abs(offset) + span / 2;
    // At grazing angles a return can hide the pane entirely. Near normal
    // incidence one pixel would change the result by more than 8 cm.
    if (abs(offset) <= span / 2 || reach / view.d > 1.35 ||
        pitch * reach / view.d < 12.5) return;
    const search = min(5, max(1, round(.055 * pitch)));
    const limit = min(32, Math.ceil(pitch * min(span * .33, .36 * reach / (view.d + .36))));
    if (limit < 3) return;

    function edge(side: number) {
      const direction = vertical ? side : -side;
      const start = (vertical ? y : x) - direction * span * pitch / 2;
      const hits: { left: number; right: number }[] = [];
      for (let j = -5; j <= 5; j++) {
        const cross = floor(vertical ? x + j * width * sx * .064 : y + j * height * sy * .064);
        const light = (k: number) => {
          const along = floor(start + direction * (k + .5));
          const u = vertical ? cross : along, v = vertical ? along : cross;
          if (u < 0 || v < 0 || u >= W || v >= H) return NaN;
          const i = 3 * (v * W + u);
          return (rgb[i] + 2 * rgb[i + 1] + rgb[i + 2]) * .25;
        };
        const drops: { k: number; strength: number }[] = [];
        for (let k = -search; k <= search + limit; k++) {
          const l = light(k - 1), r = light(k), drop = l - r;
          if (drop >= 11 && drop >= light(k - 2) - l && drop > r - light(k + 1))
            drops.push({ k, strength: drop });
        }
        let score = 0, best;
        for (const a of drops) {
          if (a.k > search) break;
          for (const b of drops) {
            const gap = b.k - a.k;
            if (gap < 3 || gap > limit) continue;
            const before = light(a.k - 2), after = light(b.k + 1);
            const middle = light(floor((a.k + b.k - 1) / 2));
            const contrast = min(before - middle, middle - after);
            if (!(contrast >= 14 && before - after >= 38)) continue;
            const strength = min(a.strength, b.strength, contrast) / (1 + .25 * abs(a.k));
            if (strength > score) {score = strength;best = {left:a.k,right:b.k}}
          }
        }
        if (best) hits.push(best);
      }
      if (hits.length < 7) return;
      const left = median(hits.map(t => t.left)), right = median(hits.map(t => t.right));
      const stable = hits.filter(t => abs(t.left - left) <= 1 && abs(t.right - right) <= 1);
      if (stable.length < 7) return;
      return { outer: left / pitch, strip: median(stable.map(t => t.right - t.left)) / pitch };
    }

    const side = sign(offset);
    const visible = edge(side);
    // Two matching double edges are consistent with a painted surround.
    if (!visible || edge(-side)) return;
    // Wall-plane projection s = (reach - outer) * D / (d + D).
    const depth = view.d * visible.strip / (reach - visible.outer - visible.strip);
    if (depth >= .1 && depth <= .36) return depth;
  }
  const jamb = axis(false), lintel = axis(true);
  if (jamb == null && lintel == null) return;
  if (jamb != null && lintel != null && abs(jamb - lintel) > .065) return;
  const depth = jamb != null && lintel != null ? (jamb + lintel) / 2 : jamb ?? lintel!;
  return round(100 * depth) / 100;
}
