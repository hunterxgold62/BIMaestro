import type { Feature } from './site-architecture';
import { archCurve } from './site-facade-passage';
import type { Solid } from './site-facade-solids';

type JoineryOpening = {
  cx: number;
  cy: number;
  width: number;
  height: number;
  rise: number;
  depth: number;
  role: 'window' | 'portal' | 'french' | 'transom';
  leafHeight?:number;
};
type Elevation = [number, number];
type Finish = Solid['kind'];

// Estimated sections for openings already cut into the masonry. Coordinates in
// metres in the elevation frame. The back of the recess is at -depth.
export function joinery(f: JoineryOpening, feature: number): Solid[] {
  const { cx, cy, width: w, height: h, rise, depth, role } = f;
  const solids: Solid[] = [];
  if (![cx,cy,w,h,rise,depth].every(Number.isFinite) || w < .35 || h < .4 ||
      depth < .04 || rise < 0 || rise > w / 2 + 1e-6 || h - rise < .25) return solids;
  const left = cx - w/2, right = cx + w/2, bottom = cy - h/2, top = cy + h/2;
  const spring = top - rise;
  const pane = -depth + .01, sash = pane + .01;
  const post = Math.min(.075, .065*w, .08*(h-rise));
  const thickness = Math.min(.068, .8 * -sash);
  const band = Math.min(role === 'portal' ? .34 : .235, w * .14, h * .11);

  function face(kind: Finish, points: Elevation[], d: number, length: number) {
    solids.push({kind, feature, loop: points.map(([x,z]) => [x,z,d]), delta: [0,0,length]});
  }
  function block(kind: Finish, x: number, z: number, width: number, height: number, d: number, length: number) {
    if (Math.min(width,height,length) < .003) return;
    face(kind, [[x,z],[x+width,z],[x+width,z+height],[x,z+height]], d,length);
  }
  // Profile pairs run from the bottom to the top along the visible edge.
  function moulding(kind: Finish, x: number, width: number, z: number, profile: Elevation[]) {
    const section: Elevation[] = [[profile[0][0],0],[profile[profile.length-1][0],0],...profile.slice().reverse()];
    solids.push({kind, feature, loop:section.map(([v,d])=>[x,z+v,d]),delta:[width,0,0]});
  }

  // A full sheet at the back, with separate jambs, transom and slender glazing
  // bars on its front. The top rail of a curved light is the springing rail.
  function light(a: number, b: number, columns: number, rows: number[]) {
    const rail = Math.min(post, (b-a)*.085);
    const y0 = bottom + rail, y1 = spring - rail;
    const step = (b-a-2*rail) / columns;
    const bars = Array.from({length: columns - 1}, (_,i) => {
      const centre = 2*(i+1) === columns;
      const size = centre ? rail : rail*.5;
      const x = a + rail + step*(i+1) - size/2;
      return {x, size};
    });
    block('glass',a,bottom,b-a,spring-bottom,pane,.01);
    for(const x of [a,b-rail]) block('frame',x,bottom,rail,spring-bottom,sash,thickness);
    for(const z of [bottom,y1]) block('frame',a+rail,z,b-a-2*rail,rail,sash,thickness);
    for(const {x,size} of bars) block('frame',x,y0,size,y1-y0,sash,thickness*.92);
    for(const ratio of rows) {
      const z = y0 + ratio*(y1-y0);
      const size = role==='french' && ratio>.6 ? rail : rail*.48;
      let start = a+rail;
      for(const {x,size:width} of [...bars,{x:b-rail,size:0}]) {
        block('frame',start,z-size/2,x-start,size,sash,thickness*.68);
        start = x+width;
      }
    }
    return bars;
  }

  if(role==='french' && !rise) {
    // A wide two-leaf central door and narrow sidelights. The two middle
    // pilasters have a return extending all the way to the back of the recess.
    const pier = Math.min(.50,w*.085,h*.14), spacing = (w-2*pier)/4;
    const a=left+spacing, b=right-spacing;
    light(left,a,1,[.28,.78]);
    light(a+pier,b-pier,2,[.28,.78]);
    light(b,right,1,[.28,.78]);
    for(const x of [a,b-pier]) block('stone',x,bottom,pier,h,-depth,depth);
    for(const x of [left-pier,a,b-pier,right]) {
      const base = pier*.76, cap = pier*.92;
      moulding('sill',x-.04,pier+.08,bottom,[
        [0,.225],[base*.36,.225],[base*.40,.20],[base*.63,.20],
        [base*.75,.225],[base*.88,.225],[base,.172],
      ]);
      block('stone',x,bottom+base,pier,h-base-cap,0,.165);
      moulding('trim',x-.045,pier+.09,top-cap,[
        [0,.17],[cap*.07,.195],[cap*.15,.195],[cap*.18,.175],
        [cap*.52,.195],[cap*.70,.232],[cap*.80,.232],[cap*.86,.255],[cap,.255],
      ]);
      const radius = pier*.19;
      face('sill',Array.from({length:12},(_,i): Elevation=>{
        const angle=i*Math.PI/6;
        return [x+pier/2+radius*Math.cos(angle),top-.53*cap+radius*Math.sin(angle)];
      }),.172,.076);
    }
    moulding('sill',left-pier-.08,w+2*pier+.16,top,
      [[0,.265],[.045,.265],[.066,.208],[.12,.208],[.145,.166],[.29,.166],[.32,.22],[.36,.22]]);
    return solids;
  }

  if(role==='transom' && !rise) {
    light(left,right,2,[.72]);
    block('trim',left-.07,top,w+.14,.075,0,.032);
    for(const x of [left-.07,right]) block('stone',x,bottom,.07,h,0,.02);
    return solids;
  }

  const portal = role==='portal';
  let bars: {x:number;size:number}[];
  if(portal) {
    const split=f.leafHeight;
    const cross=split!==undefined&&split>1.8&&bottom+split<spring-.24?bottom+split:spring;
    const leaf = w/2-post, span = cross-bottom-post;
    const relief = Math.min(.022,-sash*.22);
    // Two recessed wood leaves. A chamfered raised panel occupies each
    // register, leaving the rails and the meeting stile visible in relief.
    for(const x of [left+post,cx]) {
      block('door',x,bottom,leaf,span,pane,.01);
      for(const [lo,hi] of [[.06,.32],[.37,.94]]) {
        const a=x+leaf*.12, b=x+leaf*.88, y=bottom+span*lo, z=bottom+span*hi;
        const c = Math.min(leaf*.075,span*.048);
        face('door',[[a+c,y],[b-c,y],[b,y+c],[b,z-c],[b-c,z],[a+c,z],[a,z-c],[a,y+c]],sash,relief);
        block('door',a+c,y+c,b-a-2*c,z-y-2*c,sash+relief,relief*.72);
      }
    }
    for(const x of [left,right-post]) block('door',x,bottom,post,span,pane,.01+thickness);
    block('door',cx-post*.55,bottom,post*1.1,span,sash,thickness);
    block('door',left,cross-post,w,post,pane,.01+thickness);
    bars=[-.25,0,.25].map(u=>({x:cx+u*w-post*.32,size:post*.64}));
    if(cross<spring){
      block('glass',left,cross,w,spring-cross,pane,.01);
      for(const x of [left,right-post])block('frame',x,cross,post,spring-cross,sash,thickness);
      for(const bar of bars)block('frame',bar.x,cross,bar.size,spring-cross,sash,thickness);
      block('trim',left-.07,cross-.06,w+.14,.12,pane,.14-pane);
    }
  } else {
    bars=light(left,right,4,[.33,.67]);
    moulding('sill',left-band-.055,w+2*band+.11,bottom-.15,[
      [0,.046],[.025,.046],[.052,.098],[.062,.098],[.084,.156],[.126,.156],[.15,.095],
    ]);
  }

  const shoulder = rise ? Math.min(.135,band*.62) : 0;
  for(const x of [left-band,right]) {
    const height=spring-bottom-shoulder;
    block('stone',x,bottom,band,height,0,.056);
    block('trim',x+band*.16,bottom,band*.21,height,.056,.025);
    if(shoulder) moulding('trim',x-.025,band+.05,spring-shoulder,
      [[0,.078],[shoulder*.24,.078],[shoulder*.63,.115],[shoulder,.115]]);
  }
  if(!rise) {
    moulding('trim',left-band,w+2*band,top,[[0,.087],[band*.22,.087],[band*.3,.058],[band*.8,.058],[band,.092]]);
    return solids;
  }

  // The cut has sixteen chords and an explicit crown. Keep the corresponding
  // points for glazing, intrados and voussoirs, including on segmental arches.
  const curve = (offset: number) => archCurve(cx,w+2*offset,top+offset,rise+offset,16);
  const reveal = curve(0), inset = curve(-Math.min(post,rise*.52));
  const outer = curve(band);
  face('glass',[[cx,spring],...reveal.slice(0,9).reverse()],pane,.01);
  face('glass',[[cx,spring],...reveal.slice(8).reverse()],pane,.01);
  const rim = portal ? 'door' : 'frame';
  function arcBand(kind: Finish, inner: Elevation[], outer: Elevation[], i: number, j: number, d: number, length: number) {
    face(kind,[...inner.slice(i,j+1),...outer.slice(i,j+1).reverse()],d,length);
  }
  for(let i=0;i<16;i+=4) arcBand(rim,inset,reveal,i,i+4,sash,thickness);
  function ordinate(u: number) {
    for(let i=1;i<inset.length;i++) {
      const [x0,z0] = inset[i-1], [x1,z1] = inset[i];
      if(u<=x1) return z0+(u-x0)*(z1-z0)/(x1-x0);
    }
    return spring;
  }
  for(const {x,size} of bars) {
    const end = x+size;
    const a=ordinate(x), b=ordinate(end);
    if(Math.min(a,b)>spring+.005) {
      const ridge = inset.filter(([u,v]) =>
        u>x+.004 && u<end-.004 && v-a-(u-x)*(b-a)/size>.003
      ).reverse();
      face(rim,[[x,spring],[end,spring],[end,b],...ridge,[x,a]],sash,thickness*.86);
    }
  }

  // Nine stones with a projecting central key. The two rolled edges stop
  // against the key. Each extrusion stays below sixteen profile vertices.
  const joints = [0,1,3,5,7,9,11,13,15,16];
  for(let k=0;k<joints.length-1;k++) {
    const a=joints[k], b=joints[k+1];
    if(k===4) {
      const head = top + band*1.32, bevel = band*.12;
      face('trim',[...reveal.slice(a,b+1),outer[b],
        [outer[b][0]-bevel,head],[outer[a][0]+bevel,head],outer[a]],0,.153);
    } else {
      arcBand(k%2?'sill':'stone',reveal,outer,a,b,0,.068);
    }
  }
  const fillet = curve(band*.19), lip = curve(band*.82);
  for(const [a,b] of [[0,4],[4,7],[9,12],[12,16]]) {
    arcBand('trim',reveal,fillet,a,b,.068,.036);
    arcBand('trim',lip,outer,a,b,.068,.024);
  }
  return solids;
}

type Size = { width: number; height: number };
type Grey = (x: number, y: number) => number;

// A distinct band must separate the wall from the reveal along both jambs
// and the head. The ordinary wall/glass boundary supplies only one edge.
function trim(length: number, scale: number, read: Grey) {
  let best = 0,
    depth = 0;
  for (let d = Math.max(3, Math.round(scale * 0.08)); d <= scale * 0.32; d++) {
    let count = 0,
      weight = 0;
    for (let i = 0; i < length; i++) {
      const along = Math.floor(length * 0.12 + i * 0.76);
      const a = read(along, Math.round(0.28 * d)),
        b = read(along, Math.round(0.72 * d));
      const face = (a + b) / 2;
      if (Math.abs(a - b) > 13) continue;
      const outside = read(along, d + 1);
      const inside = Math.max(
        Math.abs(face - read(along, -1)),
        Math.abs(face - read(along, -3)),
      );
      if (Math.abs(face - outside) >= 6 && inside >= 10) {
        count++;
        weight += Math.min(24, Math.abs(face - outside));
      }
    }
    if (count >= 0.63 * length && weight > best) {
      best = weight;
      depth = d;
    }
  }
  return depth;
}

// Follow a lip casting a shadow onto the wall below. Its endpoints must
// extend beyond the opening and end before the next bay or a storey band.
function sill(
  grey: Grey,
  l: number,
  r: number,
  b: number,
  sx: number,
  sy: number,
) {
  let best = 0,
    result:
      | { left: number; right: number; top: number; bottom: number }
      | undefined;
  const margin = Math.ceil(sx * 0.36),
    reach = Math.max(1, Math.floor(sx * 0.045));
  for (let y = b - Math.round(0.2 * sy); y <= b + 0.2 * sy; y++) {
    for (let d = Math.max(2, Math.round(0.055 * sy)); d <= 0.16 * sy; d++) {
      let weight = 0,
        count = 0,
        first = Infinity,
        last = -Infinity;
      for (let x = l - margin; x < r + margin; x++) {
        const shade = grey(x, y),
          lip = grey(x, y - d),
          below = grey(x, y + Math.round(0.16 * sy));
        if (lip - shade >= 15 && below - shade >= 8) {
          first = Math.min(first, x);
          last = x;
          count++;
          weight += Math.min(40, lip - shade);
        }
      }
      if (
        first > l - reach ||
        last < r + reach - 1 ||
        first === l - margin ||
        last === r + margin - 1 ||
        count < 0.78 * (last - first + 1) ||
        weight <= best
      )
        continue;
      best = weight;
      result = { left: first, right: last + 1, top: y - d, bottom: y };
    }
  }
  return result;
}

// Slats create repeated horizontal troughs, aligned across the pane. Look
// only for a run attached to the top, never fill a missing run by repetition.
function shutter(
  grey: Grey,
  l: number,
  r: number,
  t: number,
  b: number,
  sy: number,
) {
  const offset = Math.max(1, Math.round(sy * 0.031));
  const pad = Math.floor((r - l) * 0.14);
  let start = 0,
    last = 0,
    period = 0,
    count = 0;
  for (let y = t + offset; y < b - offset; y++) {
    let votes = 0;
    for (let x = l + pad; x < r - pad; x++) {
      // Allow one row of phase drift from perspective and sampling.
      for (let j = y; j <= y + 1; j++) {
        const v = grey(x, j),
          a = grey(x, j - offset),
          z = grey(x, j + offset);
        if (v < a && v < z && a + z - 2 * v >= 4) {
          votes++;
          break;
        }
      }
    }
    if (votes < 0.59 * (r - l - 2 * pad)) continue;
    const step = y - last;
    if (count && step < Math.max(2, sy * 0.04)) continue;
    if (
      !count ||
      step > sy * 0.13 ||
      (count > 1 && Math.abs(step - period) > 1.25)
    ) {
      if (count >= 5 || y - t > sy * 0.5) break;
      start = y;
      count = 1;
      period = 0;
    } else {
      period = (y - start) / count;
      count++;
    }
    last = y;
  }
  if (count >= 5 && last - start >= sy * 0.25)
    return { top: start, bottom: last };
}

// Standalone proposals require a strong opening. The automatic pipeline
// separately considers raw candidates only after checking corroboration.
export function observedJoinery(...[image,wall,openings]:Parameters<typeof joineryCandidates>){
  return joineryCandidates(image,wall,openings.filter(o=>o.confidence==='strong'));
}
export function joineryCandidates(
  texture: Size & { pixels: Uint8ClampedArray },
  wall: Size,
  openings: Feature[],
): Feature[] {
  const { pixels, width: w, height: h } = texture;
  const sx = w / wall.width,
    sy = h / wall.height;
  if (
    ![sx, sy].every((v) => Number.isFinite(v) && v >= 16 && v <= 240) ||
    pixels.length !== w * h * 4
  )
    return [];
  const grey: Grey = (x, y) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return NaN;
    const i = 4 * (y * w + x);
    return pixels[i + 3] < 200
      ? NaN
      : (pixels[i] + 2 * pixels[i + 1] + pixels[i + 2]) / 4;
  };
  // Projections are conservative display estimates, never triangulated here.
  const features: Feature[] = [];
  for (const o of openings) {
    if (o.kind !== 'fenêtre' || o.confidence === 'manual') continue;
    const l = Math.round(w * 0.5 + (o.cx - o.width * 0.5) * sx),
      r = Math.round(w * 0.5 + (o.cx + o.width * 0.5) * sx),
      t = Math.round(h - (o.cy + o.height * 0.5) * sy),
      b = Math.round(h - (o.cy - o.height * 0.5) * sy);
    if (!(l >= 0 && r <= w && t >= 0 && b <= h && r - l >= 14 && b - t >= 20))
      continue;
    const add = (
      kind: Feature['kind'],
      x: number,
      x2: number,
      y: number,
      y2: number,
      projection: number,
    ) => {
      if (x < 0 || y < 0 || x2 > w || y2 > h) return;
      features.push({
        kind,
        cx: (x + x2 - w) / (2 * sx),
        cy: (h - (y + y2) / 2) / sy,
        width: (x2 - x) / sx,
        height: (y2 - y) / sy,
        projection,
        confidence: 'review',
        ...(kind === 'volet' ? { rolling: true } : {}),
      });
    };
    const left = trim(b - t, sx, (i, d) => grey(l - d, t + i));
    const right = trim(b - t, sx, (i, d) => grey(r + d - 1, t + i));
    const head = trim(r - l, sy, (i, d) => grey(l + i, t - d));
    if (left && right && head)
      add('encadrement', l - left, r + right, t - head, b, 0.04);
    const base = sill(grey, l, r, b, sx, sy);
    if (base) add('appui', base.left, base.right, base.top, base.bottom, 0.1);
    const slats = shutter(grey, l, r, t, b, sy);
    if (slats) add('volet', l, r, slats.top, slats.bottom, 0.03);
  }
  return features;
}
