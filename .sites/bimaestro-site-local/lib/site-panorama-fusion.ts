import type {
  Camera,
  PanoramaSurface,
  PanoramaWall,
} from './site-panorama-projection';
import type { Observation } from './site-panorama-edges';

export type PanoramaTexture = {
  pixels: Uint8ClampedArray;
  width: number;
  height: number;
  /** Fraction of texels supported by both images, not a geometric accuracy. */
  coverage: number;
  anchored: boolean;
};

type Pose = Pick<Camera, 'c' | 'd' | 'z' | 'anchored'> & { pic: { X: number } };
const { abs, max, min, round, floor } = Math;

// Project intervening heights onto a wall column. The DSM and camera Z are
// both relative to the wall foot. Skip the camera and the wall's own cells.
function obstruction(
  wall: PanoramaWall,
  cam: Pose,
  along: number,
  surface?: PanoramaSurface,
) {
  if (!surface || !cam.anchored) return -Infinity;
  const { size, r, heights } = surface;
  const cell = (2 * r) / size;
  const dx = (cam.c + along) * wall.ux - cam.d * wall.uy,
    dy = (cam.c + along) * wall.uy + cam.d * wall.ux,
    distance = Math.hypot(dx, dy),
    x = wall.east + along * wall.ux - surface.east + r,
    y = surface.north + r - wall.north - along * wall.uy;
  let cut = -Infinity;
  for (
    let t = max(1.5, cell) / distance;
    t < 1 - (1.5 * cell) / cam.d;
    t += max(0.1, cell / 2) / distance
  ) {
    const u = floor((x - dx * (1 - t)) / cell),
      v = floor((y + dy * (1 - t)) / cell);
    if (u < 0 || u >= size || v < 0 || v >= size) continue;
    const h = heights[v * size + u];
    if (Number.isFinite(h)) cut = max(cut, cam.z + (h - cam.z - 0.25) / t);
  }
  return cut;
}

// Conservative angular sampling density along the most foreshortened
// direction (pixels per metre). Reject grazing rays beyond about 75°.
function density(cam: Pose, x: number, z: number) {
  const r2 = cam.d ** 2 + (x + cam.c) ** 2 + (z - cam.z) ** 2;
  if (cam.d ** 2 < 0.067 * r2) return 0;
  return (cam.pic.X * cam.d) / (2 * Math.PI * r2);
}

function luminance(rgb: Uint8Array) {
  const gray = new Uint8Array(rgb.length / 3);
  for (let k = 0, i = 0; k < gray.length; k++, i += 3)
    gray[k] = (77 * rgb[i] + 150 * rgb[i + 1] + 29 * rgb[i + 2]) >> 8;
  return gray;
}

// A clipped Laplacian at a fixed physical scale avoids a few bright edges
// or JPEG artefacts dominating the sharpness check.
function detail(g: Uint8Array, k: number, step: number, width: number) {
  const d = step * width;
  const lap = 4 * g[k] - g[k - step] - g[k + step] - g[k - d] - g[k + d];
  return min(45 * 45, lap * lap);
}

/** Two already-registered RGB rectifications, row zero at the wall top.
 * With only two views there is no majority vote. Preserve unknown areas
 * as transparent pixels instead of borrowing a colour from a single view.
 */
export function fusePanoramas(
  wall: PanoramaWall,
  views: Pose[],
  rgb: Uint8Array[],
  width: number,
  height: number,
  pitch: number,
  surface?: PanoramaSurface,
): PanoramaTexture | undefined {
  const [a, b] = views,
    [left, right] = rgb,
    [ga, gb] = rgb.map(luminance),
    size = width * height,
    weights = new Uint8Array(size),
    histogram = new Uint32Array(511),
    step = max(1, round(pitch * 0.05));
  let count = 0,
    samples = 0,
    energyA = 0,
    energyB = 0;
  for (let i = 0; i < width; i++) {
    const x = (i + 0.5 - width / 2) / pitch;
    const bottom = max(
      obstruction(wall, a, x, surface),
      obstruction(wall, b, x, surface),
    );
    for (let j = 0; j < height; j++) {
      const z = (height - j - 0.5) / pitch,
        k = j * width + i;
      if (z <= bottom || min(ga[k], gb[k]) < 5 || max(ga[k], gb[k]) > 250)
        continue;
      const da = density(a, x, z),
        db = density(b, x, z);
      if (!(min(da, db) >= 5)) continue;
      weights[k] = max(1, round((255 * da) / (da + db)));
      histogram[ga[k] - gb[k] + 255]++;
      count++;
      if (min(i, j, width - i - 1, height - j - 1) < step) continue;
      energyA += detail(ga, k, step, width);
      energyB += detail(gb, k, step, width);
      samples++;
    }
  }
  if (count < size * 0.2 || !samples || min(energyA, energyB) < 9 * samples)
    return;

  // Median neutral exposure shift on overlapping, usable pixels only.
  let bias = -255,
    remaining = count / 2;
  while ((remaining -= histogram[bias + 255]) > 0) bias++;
  if (abs(bias) > 45) return;
  const pixels = new Uint8ClampedArray(size * 4);
  const radius = max(1, min(2, round(0.05 * pitch)));
  const residual = (l: number, r: number) =>
    max(
      abs(left[l] - right[r] - bias),
      abs(left[l + 1] - right[r + 1] - bias),
      abs(left[l + 2] - right[r + 2] - bias),
    );
  // Search only a few centimetres around an edge to tolerate a small
  // registration residual. Never move the reference image or the wall.
  for (let k = 0; k < size; k++) {
    if (!weights[k]) continue;
    const l = 3 * k;
    let r = l,
      error = residual(l, r);
    if (error > 15) {
      const x = k % width,
        y = floor(k / width);
      for (let dy = max(-radius, -y); dy <= min(radius, height - 1 - y); dy++)
        for (
          let dx = max(-radius, -x);
          dx <= min(radius, width - 1 - x);
          dx++
        ) {
          const q = k + dy * width + dx;
          if (!weights[q]) continue;
          const e = residual(l, 3 * q) + 2 * (abs(dx) + abs(dy));
          if (e < error) {
            error = e;
            r = 3 * q;
          }
        }
    }
    if (error > 32) continue;
    const w = weights[k] / 255;
    for (let c = 0; c < 3; c++)
      pixels[4 * k + c] = left[l + c] * w + (right[r + c] + bias) * (1 - w);
    pixels[4 * k + 3] = 255;
  }

  // An isolated colour match in an otherwise inconsistent patch is weak
  // evidence. Suppress it without filling holes or smoothing image detail.
  let valid = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const k = y * width + x;
      if (!pixels[4 * k + 3]) {
        weights[k] = 0;
        continue;
      }
      let n = 0,
        agree = 0;
      for (let j = max(y - 1, 0); j <= min(y + 1, height - 1); j++)
        for (let i = max(x - 1, 0); i <= min(x + 1, width - 1); i++) {
          if (pixels[4 * (j * width + i) + 3]) agree++;
          n++;
        }
      weights[k] = agree * 2 > n ? 1 : 0;
      valid += weights[k];
    }
  }
  const coverage = valid / size;
  if (coverage < 0.2) return;
  for (let k = 0; k < size; k++) if (!weights[k]) pixels[4 * k + 3] = 0;
  return {
    pixels,
    width,
    height,
    coverage,
    anchored: a.anchored && b.anchored,
  };
}

export function supportedOpening(
  texture: PanoramaTexture,
  wall: PanoramaWall,
  box: Observation,
) {
  const { pixels, width, height } = texture;
  const x = (s: number) => round(width * (0.5 + s / wall.width)),
    y = (h: number) => round(height * (1 - h / wall.height));
  const l = x(box.cx - box.width / 2),
    r = x(box.cx + box.width / 2),
    t = y(box.cy + box.height / 2),
    b = y(box.cy - box.height / 2);
  if (l < 0 || t < 0 || r > width || b > height || r <= l || b <= t)
    return false;
  let supported = 0;
  for (let j = t; j < b; j++)
    for (let i = l; i < r; i++)
      if (pixels[(j * width + i) * 4 + 3]) supported++;
  return 2 * supported >= (r - l) * (b - t);
}
