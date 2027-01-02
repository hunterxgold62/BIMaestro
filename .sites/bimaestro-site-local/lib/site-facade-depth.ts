type Pose = { c: number; d: number; z: number };
type Size = { width: number; height: number };
type Bay = Size & { cx: number; cy: number };
type Estimate = { depth: number; uncertainty: number; support: number };

const { abs, floor, hypot, max, min, round, sqrt } = Math;
const median = (a: number[]) => a.sort((x, y) => x - y)[floor(a.length / 2)];

function light(rgb: Uint8Array, i: number) {
  return 0.3 * rgb[i] + 0.59 * rgb[i + 1] + 0.11 * rgb[i + 2];
}

function sample(rgb: Uint8Array, stride: number, x: number, y: number) {
  const i = floor(x),
    j = floor(y),
    dx = x - i,
    dy = y - j;
  const k = j * stride + i * 3;
  return (
    (1 - dy) * ((1 - dx) * light(rgb, k) + dx * light(rgb, k + 3)) +
    dy * ((1 - dx) * light(rgb, k + stride) + dx * light(rgb, k + stride + 3))
  );
}

// Local two-view estimate in metres relative to the registered facade plane.
// Positive depth is behind the plane. Uncertainty is a resolution and residual
// estimate, not a survey tolerance or a calibrated statistical probability.
export function stereoDepth(
  wall: Size,
  views: Pose[],
  rgb: Uint8Array[],
  W: number,
  H: number,
  bay: Bay,
  residual: number,
): Estimate | undefined {
  const [a, b] = views;
  if (
    views.length !== 2 ||
    rgb.length !== 2 ||
    !Number.isInteger(W) ||
    !Number.isInteger(H) ||
    W <= 0 ||
    H <= 0 ||
    rgb.some((v) => v.length !== W * H * 3) ||
    views.some((v) => !(v.d >= 1.3 && Number.isFinite(v.c + v.d + v.z))) ||
    !(residual >= 0 && residual <= 0.06) ||
    hypot(a.c - b.c, a.d - b.d, a.z - b.z) < 1 ||
    !(
      wall.width > 0 &&
      wall.height > 0 &&
      bay.width > 0 &&
      bay.height > 0 &&
      abs(bay.cx) + bay.width / 2 <= wall.width / 2 &&
      bay.cy >= bay.height / 2 &&
      bay.cy + bay.height / 2 <= wall.height
    )
  )
    return;

  const sx = W / wall.width,
    sy = H / wall.height;
  const w = sx * bay.width,
    h = sy * bay.height;
  if (!(min(w, h) >= 28 && min(sx, sy) >= 12)) return;
  const midX = W / 2 - 0.5 + bay.cx * sx,
    midY = H - 0.5 - bay.cy * sy;
  const radius = min(5, floor(min(w, h) / 9));
  const n = (radius * 2 + 1) ** 2,
    reference = new Float64Array(n);

  function patch(u: number, v: number) {
    // At depth D the ray through wall point P hits P + D*(P-Ca)/da,
    // where Ca = (-c, z). Reprojecting via Cb gives P + t * disparity,
    // with t = D/(1+D/db). Unequal distances also rescale the patch.
    const x = (u + 0.5 - W / 2) / sx,
      z = (H - v - 0.5) / sy;
    const dx = (x + a.c) / a.d - (x + b.c) / b.d;
    const dz = (z - a.z) / a.d - (z - b.z) / b.d;
    const parallax = hypot(dx, dz),
      pixels = hypot(dx * sx, dz * sy);
    if (parallax < 0.15 || pixels < 8 || pixels > 140) return;

    let sum = 0,
      variance = 0,
      k = 0;
    for (let j = -radius; j <= radius; j++)
      for (let i = -radius; i <= radius; i++) {
        const value = light(rgb[0], ((v + j) * W + u + i) * 3);
        reference[k++] = value;
        sum += value;
      }
    for (let i = 0; i < n; i++) {
      reference[i] -= sum / n;
      variance += reference[i] ** 2;
    }
    if (variance < 64 * n) return;

    // A single straight edge cannot disambiguate motion along that edge.
    const side = 2 * radius + 1;
    let xx = 0,
      yy = 0,
      xy = 0;
    for (let j = 1; j < side - 1; j++)
      for (let i = 1; i < side - 1; i++) {
        const p = j * side + i;
        const gx = reference[p + 1] - reference[p - 1];
        const gy = reference[p + side] - reference[p - side];
        xx += gx * gx;
        xy += gx * gy;
        yy += gy * gy;
      }
    if (xx * yy - xy * xy <= 0.02 * (xx + yy) ** 2) return;

    // Zero-mean normalized cross-correlation tolerates exposure differences.
    function score(t: number) {
      const px = u + dx * sx * t,
        py = v - dz * sy * t;
      const scale = 1 + t * (1 / a.d - 1 / b.d);
      if (min(px, py, W - 1 - px, H - 1 - py) <= radius * scale) return -1;
      let s = 0,
        ss = 0,
        product = 0,
        index = 0;
      for (let j = -radius; j <= radius; j++) {
        for (let i = -radius; i <= radius; i++) {
          const g = sample(rgb[1], W * 3, px + i * scale, py + j * scale);
          s += g;
          ss += g * g;
          product += reference[index++] * g;
        }
      }
      const energy = ss - (s * s) / n;
      return energy < 64 * n ? -1 : product / sqrt(energy * variance);
    }

    // Sweep half-pixel steps, bounded to local details within 60 cm.
    const step = 0.5 / pixels;
    const start = -floor(0.6 / (1 - 0.6 / b.d) / step);
    const end = floor(0.6 / (1 + 0.6 / b.d) / step);
    const scores = new Float64Array(end - start + 1);
    let best = 0;
    for (let i = 0; i < scores.length; i++) {
      scores[i] = score((start + i) * step);
      if (scores[i] > scores[best]) best = i;
    }
    const peak = scores[best];
    if (peak < 0.85 || best < 2 || best >= scores.length - 2) return;
    for (let i = 0; i < scores.length; i++)
      if (abs(i - best) >= 4 && peak - scores[i] < 0.08) return;

    const left = scores[best - 1],
      right = scores[best + 1];
    const curvature = 2 * peak - left - right;
    if (curvature < 0.01) return;
    const t = (start + best + (right - left) / (2 * curvature)) * step;
    const scale = 1 + t * (1 / a.d - 1 / b.d);
    if (
      abs(u + dx * sx * t - midX) + radius * scale > w / 2 ||
      abs(v - dz * sy * t - midY) + radius * scale > h / 2
    )
      return;
    const depth = t / (1 - t / b.d);
    const error =
      hypot(residual / parallax, 0.65 / pixels) * (1 + depth / b.d) ** 2;
    return { depth, error };
  }

  const votes = [];
  for (const i of [-1, 0, 1]) {
    for (const j of [-1, 0, 1]) {
      const result = patch(
        round(midX + i * w * 0.27),
        round(midY + j * h * 0.27),
      );
      if (result) votes.push(result);
    }
  }
  if (votes.length < 4) return;
  const center = median(votes.map((p) => p.depth));
  const spread = max(0.025, 1.5 * median(votes.map((p) => p.error)));
  const agreeing = votes.filter((p) => abs(p.depth - center) <= spread);
  if (agreeing.length < max(4, votes.length * 0.75)) return;
  const depth = median(agreeing.map((p) => p.depth));
  const mad = median(agreeing.map((p) => abs(p.depth - depth)));
  // Registration errors are shared by all patches. More votes cannot
  // compensate for the same systematic offset in both camera poses.
  const uncertainty = hypot(median(agreeing.map((p) => p.error)), 1.4826 * mad);
  if (!(uncertainty < 0.085 && abs(depth) > 2 * uncertainty)) return;
  return { depth, uncertainty, support: agreeing.length };
}
