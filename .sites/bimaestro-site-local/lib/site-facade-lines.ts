import type { Feature } from './site-architecture';

type Wall = { width: number; height: number };
type Opening = Wall & { cx: number; cy: number };

// A horizontal colour boundary alone is not evidence of relief. Require a
// bright lip AND its darker underside at the same columns, both standing
// out from their surroundings. These are review hints, never depth samples.
export function facadeLines(
  texture: Wall & { pixels: Uint8ClampedArray },
  wall: Wall,
  openings: Opening[],
): Feature[] {
  const { pixels, width: w, height: h } = texture;
  if (
    !Number.isInteger(w) ||
    !Number.isInteger(h) ||
    w < 32 ||
    h < 32 ||
    pixels.length !== w * h * 4 ||
    w * h > 4_000_000 ||
    ![wall.width, wall.height].every((v) => Number.isFinite(v) && v > 0)
  )
    return [];
  const sx = w / wall.width,
    sy = h / wall.height;
  if (Math.min(sx, sy) < 12) return [];
  const radius = Math.max(3, Math.round(sy * 0.17));
  const minSpan = Math.max(2 * sx, 0.55 * w);
  const light = new Int16Array(w * h);
  const response = new Int16Array(w * h);
  for (let k = 0; k < light.length; k++) {
    const i = 4 * k;
    light[k] =
      pixels[i + 3] < 200
        ? -1
        : (pixels[i] + 2 * pixels[i + 1] + pixels[i + 2]) >> 2;
  }
  function average(i: number) {
    if (light[i - w] < 0 || light[i] < 0 || light[i + w] < 0) return -1;
    return (light[i - w] + light[i] * 2 + light[i + w]) >> 2;
  }
  const scores = new Float32Array(h);
  for (let y = radius + 1; y < h - radius - 1; y++) {
    let bright = 0,
      dark = 0;
    for (let i = y * w; i < (y + 1) * w; i++) {
      const before = average(i - radius * w),
        here = average(i),
        after = average(i + radius * w);
      if (before < 0 || here < 0 || after < 0) continue;
      const rise = here - Math.max(before, after),
        dip = Math.min(before, after) - here;
      // A one-pixel wire or two parallel dark cables must not form a crest.
      const offset = Math.floor(radius / 2) * w;
      const prev = average(i - offset),
        next = average(i + offset);
      if (prev < 0 || next < 0) continue;
      if (
        rise >= 8 &&
        here - Math.max(prev, next) >= 2 &&
        Math.min(light[i - w], light[i + w]) - Math.max(before, after) >= 2
      ) {
        response[i] = rise;
        bright += Math.min(24, rise);
      }
      if (
        dip >= 8 &&
        Math.min(prev, next) - here >= 2 &&
        Math.min(before, after) - Math.max(light[i - w], light[i + w]) >= 2
      ) {
        response[i] = -dip;
        dark += Math.min(24, dip);
      }
    }
    scores[y] = bright > dark ? bright : -dark;
  }
  const peaks: number[] = [];
  for (let y = radius + 1; y < h - radius - 1; y++) {
    const s = Math.abs(scores[y]);
    if (s < minSpan * 6) continue;
    let peak = true;
    for (let j = 1; j <= radius / 2; j++) {
      if (Math.abs(scores[y - j]) >= s || Math.abs(scores[y + j]) > s) {
        peak = false;
        break;
      }
    }
    if (peak) peaks.push(y);
  }
  const candidates: { feature: Feature; score: number }[] = [];
  for (const top of peaks) {
    if (scores[top] < 0) continue;
    for (const bottom of peaks) {
      if (bottom - top > sy * 0.9) break;
      if (scores[bottom] > 0 || bottom - top < Math.max(3, sy * 0.12)) continue;
      // Do not continue a profile across a masked region or isolated windows.
      let start = -1,
        last = -1,
        support = 0,
        strength = 0;
      for (let x = 0; x < w; x++) {
        const a = response[top * w + x],
          b = -response[bottom * w + x];
        if (a <= 0 || b <= 0) continue;
        let masked = false;
        for (let y = top; y <= bottom; y++)
          if (light[y * w + x] < 0) {
            masked = true;
            break;
          }
        if (masked) continue;
        if (start < 0 || x - last > Math.max(2, sx * 0.16)) {
          if (last - start + 1 >= minSpan) break;
          start = x;
          support = 0;
          strength = 0;
        }
        last = x;
        support++;
        strength += Math.min(24, a, b);
      }
      const span = last - start + 1;
      if (span < minSpan || support < span * 0.76) continue;
      const cx = (start + last + 1 - w) / (2 * sx),
        cy = (h - (top + bottom) / 2 - 0.5) / sy;
      const width = span / sx,
        height = (bottom - top) / sy;
      if (
        openings.some(
          (o) =>
            Math.abs(o.cx - cx) < (o.width + width) / 2 &&
            Math.abs(o.cy - cy) < (o.height + height) / 2,
        )
      )
        continue;
      const cornice = cy > wall.height * 0.8;
      // Recheck the two edges with a small *shared* vertical shift. A long
      // moulding can drift a few pixels after reprojection. Never extrapolate
      // to the end of the wall or bridge a masked column.
      const extend=(from:number,sign:number)=>{
        let last=from;
        const tolerance=Math.min(8,Math.round(.1*sy));
        for(let x=from+sign;x>=0&&x<w;x+=sign){
          let found=false;
          for(let offset=-tolerance;offset<=tolerance;offset++){
            const a=top+offset,b=bottom+offset;
            if(a<=radius||b>=h-radius-1)continue;
            const i=a*w+x,j=b*w+x;
            const lip=average(i),shadow=average(j);
            if(lip<0||shadow<0||lip-shadow<12)continue;
            const above=average(i-radius*w),under=average(j+radius*w);
            if(above<0||under<0||lip-above<8||under-shadow<8)continue;
            if(lip-average(i+radius*w)<4||average(j-radius*w)-shadow<4)continue;
            found=true;
            for(let k=i;k<=j;k+=w)if(light[k]<0){found=false;break}
            if(found)break;
          }
          if(!found)break;
          last=x;
        }
        return last;
      };
      const left=extend(start,-1),right=extend(last,1);
      const extended={cx:(left+right+1-w)/(2*sx),width:(right-left+1)/sx};
      const longer=extended.width>width+.08&&!openings.some(o=>
        Math.abs(o.cx-extended.cx)<(o.width+extended.width)/2&&
        Math.abs(o.cy-cy)<(o.height+height)/2);
      candidates.push({
        score: strength,
        feature: {
          cx,
          cy,
          width,
          height,
          kind: cornice ? 'corniche' : 'moulure',
          ...(longer?{bandExtent:extended}:{}),
          confidence: 'review',
          projection: cornice ? 0.18 : 0.07,
        },
      });
    }
  }
  const result: Feature[] = [];
  for (const { feature } of candidates.sort((a, b) => b.score - a.score)) {
    if (
      result.some(
        (other) =>
          Math.abs(other.cy - feature.cy) <
          (other.height + feature.height) / 2 + 0.12,
      )
    )
      continue;
    result.push(feature);
    if (result.length >= 8) break;
  }
  return result;
}
