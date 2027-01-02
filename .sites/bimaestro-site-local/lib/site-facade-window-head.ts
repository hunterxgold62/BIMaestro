import type { Bay } from './site-bays';
import { facadeArches, fitCrown } from './site-facade-arches';
import type { Feature } from './site-architecture';
import { head } from './site-facade-elevation';
import type { PanoramaTexture } from './site-panorama-fusion';
import type { PanoramaWall } from './site-panorama-detect';

// Refine only a window already supported by the two views. The overall
// brightness near the lintel gives a seed, not enough to prove curvature.
export function windowHead(texture: PanoramaTexture, wall: PanoramaWall, opening: Bay) {
  const { pixels, width: w, height: h } = texture;
  const { cx, cy, width, height } = opening;
  const sx = w / wall.width, sy = h / wall.height;
  if (pixels.length !== w * h * 4 || !(width >= .6 && width <= 3.64) ||
      !(height >= .8 && height <= 5.5) || width * sx < 24 ||
      ![sx, sy].every(v => v >= 16 && v <= 240)) return;
  function grey(x: number, z: number) {
    const i = Math.floor(w / 2 + x * sx), k = Math.floor(h - z * sy);
    if (i < 0 || i >= w || k < 0 || k >= h) return NaN;
    const p = 4 * (k * w + i);
    if (pixels[p + 3] < 200) return NaN;
    return (pixels[p] + 2 * pixels[p + 1] + pixels[p + 2]) / 4;
  }
  const lintel = cy + height / 2;
  const seed = head(grey, [cx], width, lintel);
  if (seed.gain < 4 || seed.contrast < 14 || seed.rise < .16 ||
      Math.abs(seed.top - lintel) > .25) return;

  // Recover the actual strongest rising edge in each column. A blind fit to
  // points sampled *on* the seed ellipse would also accept a flat lintel.
  const span = Math.min(42, Math.floor(width * sx * .90));
  const points: {x:number; z:number}[] = [];
  const reach = Math.ceil(.18 * sy), step = Math.ceil(.035 * sy);
  for (let i = 0; i < span; i++) {
    const u = cx + width * .94 * ((i + .5) / span - .5);
    const col = Math.floor(w / 2 + u * sx);
    const x = (col + .5 - w / 2) / sx;
    const t = 2 * (x - cx) / width;
    const z0 = seed.top - seed.rise * (1 - Math.sqrt(1 - t * t));
    let best = 18, z = NaN;
    for (let j = -reach; j <= reach; j++) {
      const y = (Math.round(z0 * sy) + j) / sy;
      const edge = (grey(x, y + .5 / sy) - grey(x, y - .5 / sy) +
        grey(x, y + (step + .5) / sy) - grey(x, y - (step + .5) / sy)) / 2;
      if (edge > best) { best = edge; z = y; }
    }
    if (Number.isFinite(z)) points.push({x:t, z});
  }
  if (points.length < .76 * span) return;
  const tol = Math.max(.028, 1.15 / sy);
  // Use the same inliers for an elliptical arch and a competing gable.
  const arc = fitCrown(points, tol);
  if (!arc || arc.rise < .2 || arc.rise > width / 2 + 2 * tol ||
      Math.abs(arc.spring + arc.rise - lintel) > .18 ||
      height - arc.rise < .5) return;
  return {rise:Math.min(width / 2, arc.rise), support:arc.support};
}

// A row of curved heads can be missed entirely by a detector that searches
// for straight lintels. Locate possible sills, then ask the independent arch
// detector for jambs and a crown above each one. The crop is a zero-copy
// view: there is no hand-picked floor, location, spacing or image warp here.
export function archedWindows(texture: PanoramaTexture, wall: PanoramaWall) {
  const { pixels, width: w, height: h } = texture;
  const sx = w / wall.width, sy = h / wall.height;
  const found: Feature[] = [];
  if (!texture.anchored || w * h > 4_000_000 || pixels.length !== w * h * 4 ||
      ![sx, sy].every(v => v >= 16 && v <= 240)) return found;
  const delta = Math.ceil(.045 * sy);
  const grey = (x:number,y:number) => {
    const p = (y * w + x) * 4;
    return pixels[p+3] >= 200 ? (pixels[p] + 2*pixels[p+1] + pixels[p+2]) / 4 : NaN;
  };
  // Require a downward transition from glazing to lighter stone, supported
  // across a contiguous run. Transparent pixels must never vote for a sill.
  const edge = (x:number,y:number) =>
    (grey(x,y) - grey(x,y-1) + grey(x,y+delta) - grey(x,y-1-delta)) / 2;
  const rows: {y:number;strength:number}[] = [];
  const stride = Math.max(1, Math.floor(.035 * sx));
  for (let y = Math.ceil(1.8 * sy); y < h - Math.ceil(.2 * sy); y++) {
    let run = 0, sum = 0, strength = 0;
    for (let x = 0; x < w; x += stride) {
      const step = edge(x,y);
      if (!(step >= 17)) { run = 0; sum = 0; continue; }
      run += stride;
      sum += step;
      if (run >= .45 * sx) strength = Math.max(strength, sum);
    }
    if (strength) rows.push({y,strength});
  }
  const selected: number[] = [];
  for (const {y} of rows.sort((a,b)=>b.strength-a.strength)) {
    if (selected.some(k=>Math.abs(k-y)<.26*sy)) continue;
    selected.push(y);
    const base = (h-y)/sy;
    const crop = {width:w, height:y, pixels:pixels.subarray(0, 4*w*y)};
    for (const arc of facadeArches(crop, {width:wall.width,height:y/sy})) {
      if (arc.width>3.64 || arc.height>5.5 || Math.abs(arc.cx)+arc.width/2>wall.width/2-.06 ||
          base + arc.height > wall.height-.06) continue;
      let votes = 0;
      for (let j = -8; j <= 8; j++) {
        const x = Math.floor(w/2 + sx*(arc.cx+j*arc.width/20));
        if (edge(x,y)>=17) votes++;
      }
      if (votes < 12) continue;
      found.push({kind:'fenêtre', confidence:'review', cx:arc.cx, cy:base+arc.cy,
        width:arc.width, height:arc.height, rise:arc.rise, support:arc.support});
    }
    if (selected.length >= 12) break;
  }
  return found;
}
