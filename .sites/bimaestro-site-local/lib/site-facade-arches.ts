import type { Feature } from './site-architecture';

type Size = { width: number; height: number };
type Point = { x: number; z: number };

// Compare the observed crown to an ellipse and to a gable with the same
// jambs. x is horizontal distance from the centre divided by half the span.
function fit(points: Point[], round: boolean) {
  let sum = 0,
    sum2 = 0,
    z = 0,
    product = 0;
  const shape = (x: number) => (round ? Math.sqrt(1 - x * x) : 1 - Math.abs(x));
  for (const p of points) {
    const t = shape(p.x);
    sum += t;
    sum2 += t * t;
    z += p.z;
    product += t * p.z;
  }
  const n = points.length;
  const rise = (product - (sum * z) / n) / (sum2 - (sum * sum) / n);
  const spring = (z - rise * sum) / n;
  const error = Math.sqrt(
    points.reduce((s, p) => s + (p.z - spring - rise * shape(p.x)) ** 2, 0) / n,
  );
  return { rise, spring, error };
}

// Reject isolated transitions on a gate, lamp or railing. Both models below
// must be compared on *the same* inliers, including both shoulders and crown.
export function fitCrown(points:Point[],tolerance:number){
  if(points.length<9)return;
  const curve=(x:number)=>Math.sqrt(1-x*x);
  const score=(m:{rise:number;spring:number})=>points.filter(
    p=>Math.abs(p.z-m.spring-m.rise*curve(p.x))<=2*tolerance);
  let best=score(fit(points,true));
  if(best.length<points.length){
    for(const edge of points){
      if(Math.abs(edge.x)<.65)continue;
      for(const mid of points){
        if(Math.abs(mid.x)>.35)continue;
        const rise=(mid.z-edge.z)/(curve(mid.x)-curve(edge.x));
        if(rise<.16)continue;
        const votes=score({rise,spring:mid.z-rise*curve(mid.x)});
        if(votes.length>best.length)best=votes;
      }
    }
  }
  if(best.length<Math.max(9,points.length*.78)||
     [-.8,-.4,0,.4,.8].some(c=>!best.some(p=>Math.abs(p.x-c)<.19)))return;
  const arc=fit(best,true);
  if(!Number.isFinite(arc.error)||arc.error>tolerance||
     arc.error>=.6*fit(best,false).error)return;
  return {...arc,support:best.length};
}

// An archivolt needs an independent outer edge. Search for a single offset
// that fits the crown AND both piers, with the same contrast polarity.
function archivolt(
  f:Feature, wall:Size, resolution:number, sample:(x:number,z:number)=>number,
){
  const radius=f.width/2, rise=f.rise!, spring=f.height-rise;
  const step=Math.max(.01,.5/resolution), margin=Math.max(.022,1.1/resolution);
  const limit=Math.min(.60,radius*.42,wall.height-f.height-margin,
    wall.width/2-Math.abs(f.cx)-radius-margin);
  let best=0,offset=0;
  for(let a=Math.max(.06,margin*2);a<=limit;a+=step){
    const groups:number[][]=[[],[],[],[],[]];
    function vote(group:number,x:number,z:number,dx:number,dz:number){
      const inside=sample(x-margin*dx,z-margin*dz);
      const outside=sample(x+margin*dx,z+margin*dz);
      if(inside>=0&&outside>=0)groups[group].push(outside-inside);
    }
    for(let i=0;i<27;i++){
      const t=(i+.5)*Math.PI/27,c=Math.cos(t),s=Math.sin(t);
      vote(Math.floor(i/9),f.cx+(radius+a)*c,spring+(rise+a)*s,c,s);
    }
    for(const side of [-1,1])for(let i=0;i<9;i++)
      vote(side<0?3:4,f.cx+side*(radius+a),spring*(i+1)/10,side,0);
    for(const sign of [-1,1]){
      if(groups.some(g=>g.filter(v=>sign*v>=17).length<6))continue;
      const strength=groups.flat().reduce((s,v)=>s+Math.max(0,Math.min(80,sign*v)),0);
      if(strength>best){best=strength;offset=a}
    }
  }
  return offset||undefined;
}

// Find dark, ground-level archway candidates. No exit or passage depth can
// be established from one elevation. The caller must keep these unconfirmed.
export function facadeArches(
  texture: Size & { pixels: Uint8ClampedArray },
  wall: Size,
): Feature[] {
  const { width: w, height: h, pixels } = texture;
  if (
    !Number.isInteger(w) ||
    !Number.isInteger(h) ||
    w < 32 ||
    h < 32 ||
    w * h > 4_000_000 ||
    pixels.length !== w * h * 4 ||
    ![wall.width, wall.height].every((v) => Number.isFinite(v) && v > 0) ||
    wall.height < 1.8 ||
    wall.width < 1.1
  )
    return [];
  const sx = w / wall.width,
    sy = h / wall.height;
  if (Math.min(sx, sy) < 12) return [];
  function grey(x: number, z: number) {
    const k = 4 * ((h - 1 - z) * w + x);
    return pixels[k + 3] < 200
      ? -1
      : (pixels[k] + 2 * pixels[k + 1] + pixels[k + 2]) * 0.25;
  }
  // Opposite edges must persist down to the ground. Masked pixels are
  // unknown, never treated as the dark interior of an opening.
  const jambs: { x: number; sign: number }[] = [];
  const dx = Math.max(1, Math.round(sx * 0.07));
  let start = 0;
  for (let x = dx; x <= w - dx; x++) {
    let left = 0,
      right = 0;
    for (let i = 0; i < 10; i++) {
      const z = Math.floor((0.06 + i * 0.11) * sy);
      const a = grey(x - dx, z),
        b = grey(x + dx - 1, z);
      if (a < 0 || b < 0) continue;
      if (a - b > 24) left++;
      if (b - a > 24) right++;
    }
    const sign = left >= 9 ? 1 : right >= 9 ? -1 : 0;
    if (!sign) continue;
    const prev = jambs[jambs.length - 1];
    if (prev && prev.sign === sign && x - start < 2 * dx)
      prev.x = (start + x) / 2;
    else {
      start = x;
      jambs.push({ x, sign });
    }
  }
  if (jambs.length < 2) return [];
  const step = Math.max(1, Math.round(sy * 0.08));
  const ceiling = Math.min(h - step, Math.round(9 * sy));
  const heights = new Map<number, number>();
  // First upward transition from shade to masonry. The samples stop at an
  // occlusion, so neither the skyline nor the upper edge of a mask can vote.
  function crown(x: number) {
    const cached = heights.get(x);
    if (cached !== undefined) return cached;
    let height = 0;
    const base = grey(x, Math.floor(0.12 * sy));
    if (base >= 0) {
      for (let z = step; z < ceiling; z++) {
        const a = grey(x, z - 1),
          b = grey(x, z),
          c = grey(x, z + step),
          d = grey(x, z - step);
        if (Math.min(a, b, c, d) < 0) break;
        if (z >= sy && b > a && (b + c - a - d) / 2 > 20 && c > base + 20) {
          height = z / sy;
          break;
        }
      }
    }
    heights.set(x, height);
    return height;
  }

  const candidates: Feature[] = [];
  let comparisons=0;
  for (const left of jambs) {
    if (left.sign !== 1) continue;
    for (const right of jambs) {
      const span = right.x - left.x,
        width = span / sx;
      if (width > 8) break;
      if (right.sign !== -1 || width < 0.9) continue;
      if(++comparisons>3000)break;
      const centre = (left.x + right.x) / 2;
      const points: Point[] = [];
      const stride = Math.max(1, Math.floor(span / 48));
      for (
        let x = Math.ceil(left.x + 0.03 * span);
        x < right.x - 0.03 * span;
        x += stride
      ) {
        const z = crown(x);
        if (z > 0) points.push({ x: ((x + 0.5 - centre) * 2) / span, z });
      }
      if (
        points.length < Math.max(9, (0.83 * span) / stride) ||
        points[0].x > -0.75 ||
        points[points.length - 1].x < 0.75
      )
        continue;
      const tol = Math.max(0.035, 1.2 / sy);
      const arc=fitCrown(points,tol);
      if(!arc)continue;
      const height = arc.spring + arc.rise;
      if (
        !Number.isFinite(height) ||
        arc.spring < 1.05 ||
        height < 1.7 ||
        height > wall.height ||
        arc.rise < 0.22 ||
        arc.rise > width / 2 + tol * 2
      )
        continue;
      const cx = (centre - w / 2) / sx;
      const f:Feature={
        kind: 'arche',
        cx,
        cy: height / 2,
        width,
        height,
        rise: Math.min(arc.rise, width / 2),
        support:arc.support,
        confidence: 'review',
        confirmedExit: false,
      };
      f.archBand=archivolt(f,wall,Math.min(sx,sy),(x,z)=>{
        const i=Math.floor(w/2+x*sx),j=Math.floor(z*sy);
        return i>=0&&i<w&&j>=0&&j<h?grey(i,j):-1;
      });
      candidates.push(f);
    }
    if(comparisons>3000)break;
  }
  // A darker trim can also create two vertical edges. Retain the inner
  // opening that explains both contours instead of the first matching pair.
  const arches:Feature[]=[];
  candidates.sort((a,b)=>Number(!!b.archBand)-Number(!!a.archBand)||
    (b.support??0)-(a.support??0));
  for(const f of candidates)
    if(!arches.some(o=>Math.abs(o.cx-f.cx)<(o.width+f.width)/2))arches.push(f);
  return arches.sort((a,b)=>a.cx-b.cx);
}
