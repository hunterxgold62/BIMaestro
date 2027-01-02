import type { Survey } from './site-bays';
import type { Proof } from './site-architecture';
import { observedCrown } from './site-facade-crown';
import { courtAxis } from './site-facade-portal';

type Block={id:string; base:number; rings:number[][][]; envelope?:number[][]; lidarKind?:string; light?:boolean};
type Cloud={count:number;visit:(x0:number,y0:number,x1:number,y1:number,add:(x:number,y:number,z:number)=>void)=>void};
type Site={east:number;north:number;alt:number;r:number;blocks:Block[]};
type Wall=Proof['wall'];
type Element=Proof['elements'][number];
export type Scan={rows:Survey[];walls:number;returns:number;truncated:boolean};
const ft=.3048;
function quantile(values:number[],q:number){
  return values.slice().sort((a,b)=>a-b)[Math.floor((values.length-1)*q)];
}

// The same roof slope can cross both sides of the footprint at a lower
// elevation than the fitted eave. Check the cross-section before calling
// a horizontal cluster a ledge, also for lower roofs over attached wings.
function continuesOverRoof(
  points: number[][],
  left: number,
  right: number,
  cy: number,
) {
  const strips: number[][][] = [[], [], []];
  for (const p of points) {
    const [x, z, d] = p;
    if (x < left || x > right || Math.abs(z - cy) > 0.7) continue;
    if (d < -0.25) strips[0].push(p);
    else if (d < -0.02) strips[1].push(p);
    else if (d >= 0.06 && d < 0.36) strips[2].push(p);
  }
  const span = right - left;
  const levels: number[] = [];
  for (const strip of strips) {
    if (strip.length < Math.max(4, span * 0.42)) return false;
    const zs = strip.map((p) => p[1]),
      level = quantile(zs, 0.5);
    const support = strip.filter((p) => Math.abs(p[1] - level) < 0.13);
    const parts = new Set(
      support.map(([x]) => Math.min(3, Math.floor((4 * (x - left)) / span))),
    );
    if (parts.size < 3 || support.length < 0.6 * strip.length) return false;
    levels.push(level);
  }
  const [inside, rim, out] = levels;
  // Flat roof or a continuous fall outwards. A gap or a sharp vertical
  // step between the roof and the ledge is independent evidence.
  return (
    Math.abs(out - cy) < 0.2 &&
    inside - rim >= -0.08 &&
    inside - rim <= 0.29 &&
    rim - out >= -0.08 &&
    rim - out <= 0.29
  );
}

// Only an independently observed wall can establish the actual projection.
// Split the wall into thirds to make the estimate local and avoid treating
// one high-density patch or an offset cadastral plane as a measurement.
function measuredProjection(
  points: number[][],
  crest: number[][],
  left: number,
  right: number,
  cy: number,
  eave: number,
) {
  const facade = points.filter(
    ([x, z, d]) =>
      x >= left &&
      x <= right &&
      Math.abs(z - cy) > 0.42 &&
      Math.abs(z - cy) < 2.8 &&
      z > 0 &&
      z < eave - 0.25 &&
      Math.abs(d) < 0.25,
  );
  if (facade.length < 15 || crest.length < 12) return;
  const depths: number[] = [],
    levels: number[] = [];
  const third = (p: number[]) =>
    Math.min(2, Math.floor((3 * (p[0] - left)) / (right - left)));
  for (let i = 0; i < 3; i++) {
    const wall = facade.filter((p) => third(p) === i),
      edge = crest.filter((p) => third(p) === i);
    if (wall.length < 4 || edge.length < 3) return;
    const z = wall.map((p) => p[1]);
    if (
      quantile(z, 0.9) - quantile(z, 0.1) < 0.9 ||
      new Set(z.map((h) => Math.floor(h / 0.4))).size < 3
    )
      return;
    const surface = wall.map((p) => p[2]),
      outside = edge.map((p) => p[2]);
    if (
      quantile(surface, 0.8) - quantile(surface, 0.2) > 0.07 ||
      quantile(outside, 0.8) - quantile(outside, 0.2) > 0.07
    )
      return;
    const level = quantile(surface, 0.5);
    levels.push(level);
    depths.push(quantile(outside, 0.5) - level);
  }
  if (
    Math.max(...levels) - Math.min(...levels) > 0.08 ||
    Math.max(...depths) - Math.min(...depths) > 0.055
  )
    return;
  return quantile(depths, 0.5);
}

// Locate narrow elevation peaks locally. Separate runs at the same level
// instead of spanning corners, occlusions or missing parts of the cloud.
export function horizontalReliefs(samples: number[][], wall: Wall): Element[] {
  const { height: h, width: w } = wall;
  if (!(h > 0 && w > 0 && Number.isFinite(h + w))) return [];
  const bins = new Map<number, number[][]>();
  const points = samples.filter(
    ([x, z, d]) =>
      Number.isFinite(x + z + d) &&
      Math.abs(x) <= w / 2 &&
      d >= -0.65 &&
      d <= 1.2,
  );
  for (const p of points) {
    const [, z, d] = p;
    if (z < Math.max(2, h * 0.2) || z > h + 0.12 || d < 0.06) continue;
    const k = Math.round(z / 0.1);
    if (!bins.has(k)) bins.set(k, []);
    bins.get(k)!.push(p);
  }
  const eligible: { score: number; e: Element }[] = [];
  const at = (k: number) => bins.get(k) ?? [];
  function inspect(run: number[][], k: number, gap: number) {
    if (run.length < 10) return;
    const min = run[0][0],
      max = run[run.length - 1][0];
    const count = (j: number) =>
      at(k + j).filter(([x]) => x >= min && x <= max).length;
    const core = count(0);
    if (core < 3 || count(-1) > core || count(1) > core) return;
    const sides =
      count(-4) + count(-3) + count(-2) + count(2) + count(3) + count(4);
    if (run.length < sides * 1.25) return;
    const median = quantile(
      run.map((p) => p[2]),
      0.5,
    );
    const stepped = run.length >= 20 && core >= 10 && sides <= run.length * 0.4;
    const fit = run.filter(
      (p) => Math.abs(p[2] - median) < (stepped ? 0.32 : 0.15),
    );
    if (fit.length < Math.max(9, run.length * 0.65)) return;
    const left = fit[0][0],
      right = fit[fit.length - 1][0],
      span = right - left;
    // Small local ledges require stronger positive evidence than a band
    // running across the complete elevation.
    const local = span < w * 0.68;
    if (
      span < Math.max(2, Math.min(w * 0.48, 4)) ||
      fit.length < Math.max(local ? 16 : 9, span * (local ? 1.8 : 0.85)) ||
      fit.some(([x], i) => i > 0 && x - fit[i - 1][0] > gap)
    )
      return;
    const sectors = Array.from(
      { length: Math.max(4, Math.min(16, Math.ceil(span / 1.2))) },
      () => [] as number[],
    );
    for (const [x, z] of fit)
      sectors[
        Math.min(
          sectors.length - 1,
          Math.floor((sectors.length * (x - left)) / span),
        )
      ].push(z);
    const heights = sectors
      .filter((s) => s.length)
      .map((s) => quantile(s, 0.5));
    if (
      heights.length < sectors.length * 0.75 ||
      Math.max(...heights) - Math.min(...heights) > 0.17
    )
      return;
    const ys = fit.map((p) => p[1]),
      cy = quantile(ys, 0.5);
    const height = Math.min(
      0.32,
      Math.max(0.09, quantile(ys, 0.95) - quantile(ys, 0.05) + 0.04),
    );
    if (
      cy + height / 2 > h - 0.05 ||
      continuesOverRoof(points, left, right, cy)
    )
      return;
    const measured = measuredProjection(points, fit, left, right, cy, h);
    const d =
      measured ??
      (stepped
        ? quantile(
            fit.map((p) => p[2]),
            0.25,
          )
        : median);
    if (!(d >= 0.09 && d <= 0.85)) return;
    const e: Element = {
      kind: cy > h * 0.87 ? 'corniche' : 'moulure',
      cx: (left + right) / 2,
      cy,
      width: span,
      height,
      confidence: 'review',
      status: 'lidar',
      depthStatus: measured == null ? 'estimated' : 'lidar',
      support: fit.length,
      depth: d,
      projection: d,
    };
    eligible.push({ e, score: fit.length / (1 + sides * 0.25) });
  }
  for (const [k, core] of bins) {
    if (core.length < 3) continue;
    const band = [...at(k - 1), ...core, ...at(k + 1)].sort(
      (a, b) => a[0] - b[0],
    );
    if (band.length < 10) continue;
    const steps = band.slice(1).map(([x], i) => x - band[i][0]);
    const gap = Math.min(1.8, Math.max(0.85, 4 * quantile(steps, 0.7)));
    let start = 0;
    for (let i = 1; i <= band.length; i++) {
      if (i < band.length && steps[i - 1] <= gap) continue;
      inspect(band.slice(start, i), k, gap);
      start = i;
    }
  }
  const result: Element[] = [];
  for (const { e } of eligible.sort(
    (a, b) => b.score - a.score || a.e.cy - b.e.cy || a.e.cx - b.e.cx,
  )) {
    if (
      result.every(
        (o) =>
          Math.abs(o.cy - e.cy) > 0.55 ||
          Math.abs(o.cx - e.cx) > (o.width + e.width) / 2,
      )
    )
      result.push(e);
    if (result.length >= 5) break;
  }
  return result;
}

// The existing shell provides the eave level at BOTH endpoints, not the
// generic cadastral building height and not a per-address reference datum.
export function eaves(block:Block){
  const heights=new Map<string,number>();
  const key=(x:number,y:number)=>Math.round(x*1000)+'/'+Math.round(y*1000);
  for(const [x,y,z] of block.envelope??[]){
    const k=key(x,y);
    heights.set(k,Math.max(heights.get(k)??0,z*ft));
  }
  return ([x,y]:number[])=>heights.get(key(x,y))??0;
}

export async function scanFacades(site:Site,cloud:Cloud|null|undefined,signal:AbortSignal):Promise<Scan>{
  const scan:Scan={rows:[],walls:0,returns:0,truncated:false};
  signal.throwIfAborted();
  if(!cloud?.count)return scan;
  const limit=Math.min(site.r,250);
  const blocks=site.blocks.filter(b=>!b.lidarKind&&!b.light&&b.envelope?.length&&b.rings[0]?.length>=3);
  const distance=(b:Block)=>b.rings[0].reduce((d,[x,y])=>Math.min(d,x*x+y*y),Infinity);
  const ordered=blocks.map(b=>({b,d:distance(b)})).sort((a,b)=>a.d-b.d);
  let start=performance.now();
  for(const {b} of ordered){
    const eave=eaves(b);
    const detected:{score:number;proof:Proof}[]=[];
    for(const [ringIndex,ring] of b.rings.entries()){
    const sign=(ringIndex===0?1:-1)*Math.sign(ring.reduce((a,[x,y],i)=>{
      const [u,v]=ring[(i+1)%ring.length];return a+x*v-y*u;
    },0));
    if(!sign)continue;
    for(let i=0;i<ring.length;i++){
      if(performance.now()-start>12){
        await new Promise<void>(resolve=>setTimeout(resolve,0));
        signal.throwIfAborted();start=performance.now();
      }
      if(scan.walls>=2200||scan.returns>=1200000){scan.truncated=true;break}
      const a=ring[i],c=ring[(i+1)%ring.length];
      const width=Math.hypot(c[0]-a[0],c[1]-a[1]);
      const x=(a[0]+c[0])/2,y=(a[1]+c[1])/2;
      if(width<3||width>65||Math.hypot(x,y)>limit)continue;
      const lo=eave(a),hi=eave(c),height=Math.min(lo,hi);
      if(height<4||height>120||Math.abs(lo-hi)>1.5)continue;
      const ux=(c[0]-a[0])*sign/width,uy=(c[1]-a[1])*sign/width;
      const wall={east:site.east+x,north:site.north+y,width,height,ux,uy};
      const samples:number[][]=[];
      const base=site.alt+b.base*ft;
      scan.walls++;
      // Query a strip in short sections so a long diagonal never visits
      // the entire rectangular bounding box. Half-open intervals avoid repeats.
      for(let u0=-width/2;u0<width/2;u0+=6){
        const u1=Math.min(u0+6,width/2);
        cloud.visit(x+Math.min(u0*ux,u1*ux)-1.2,y+Math.min(u0*uy,u1*uy)-1.2,
          x+Math.max(u0*ux,u1*ux)+1.2,y+Math.max(u0*uy,u1*uy)+1.2,(px,py,pz)=>{
            const dx=px-x,dy=py-y,u=dx*ux+dy*uy,d=dx*uy-dy*ux;
            if(u>=u0&&u<u1&&d>=-.65&&d<=1.2&&pz>base&&samples.length<8000)
              samples.push([u,pz-base,d]);
          });
      }
      scan.returns+=samples.length;
      if(samples.length<10||samples.length>=8000)continue;
      const elements=horizontalReliefs(samples,wall);
      let axis:ReturnType<typeof courtAxis>;
      let crown=false;
      if(width<=26&&Math.abs(lo-hi)<.45){
        const fit=observedCrown(samples,width,height)??observedCrown(samples,width*13/15,height,13);
        if(fit){
          const {feature,counts,support}=fit;
          const curve=feature.crest!,mid=curve.length>>1;
          // A pitched roof with two straight slopes is not an arch.
          const left=curve[Math.round(mid/2)]-(curve[0]+curve[mid])/2;
          const right=curve[mid+Math.round(mid/2)]-(curve[mid]+curve[curve.length-1])/2;
          if(Math.min(left,right)*feature.height>.075){
            elements.push({...feature,status:'lidar',depthStatus:'estimated',depth:feature.projection,support,counts});
            if(!ringIndex)axis=courtAxis(wall,site.east,site.north,b.rings);
            crown=true;
          }
        }
      }
      if(!elements.length)continue;
      const score=(crown?1000:0)+elements.length*10+Math.min(9,elements.reduce((n,f)=>n+(f.support??0),0)/10);
      detected.push({score:score+(axis?500:0),proof:{
        wall,method:'IGN LiDAR HD · automatique',solidView:true,automatic:true,sectionStatus:'estimated',
        status:'lidar',sources:[],median:null,p90:null,matches:0,anchored:true,coverage:null,
        elements,...(axis?{courtCandidate:axis}:{}),
      }});
    }
    if(scan.truncated)break;
    }
    const [best,...others]=detected.sort((a,b)=>b.score-a.score);
    if(best){
      const {proof}=best,w=proof.wall;
      // One building record can carry reliefs on every observed wall.
      // Keep the frame of each secondary elevation through both exports.
      for(const {proof:extra} of others){
        if(proof.elements.length+extra.elements.length>150)break;
        for(const e of extra.elements)proof.elements.push({...e,hostWall:extra.wall});
      }
      scan.rows.push({buildingId:b.id,wallWidth:w.width,axisL93:[w.ux,w.uy],
        originL93:[w.east,w.north],openings:[],architecture:{proof}});
    }
    if(scan.truncated||scan.rows.length>=64){scan.truncated=true;break}
  }
  return scan;
}
