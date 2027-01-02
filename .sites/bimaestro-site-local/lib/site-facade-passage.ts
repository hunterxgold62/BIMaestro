import * as T from 'three';
import cdt from 'cdt2d';
import type { PanoramaWall } from './site-panorama-projection';

export type Profile = {
  cx: number;
  width: number;
  height: number;
  arch: boolean;
  rise?: number;
  confirmedExit: boolean;
};
type Point = { p: number[]; u: number; v: number; z: number };
const { abs, max, min, hypot } = Math;
const eps = 0.002;
export const ARCH_SEGMENTS = 16;

// Keep the crown as an explicit vertex. Reduce segmentation only for
// long arcades approaching the export limit of 1200 triangles.
export function archSegments(curved: number) {
  return 2 * min(ARCH_SEGMENTS / 2, max(4, Math.floor(110 / max(1, curved))));
}

// Coordinate pairs in the elevation, without the buried plinth.
export function archCurve(
  cx: number,
  width: number,
  height: number,
  rise = width / 2,
  segments = ARCH_SEGMENTS,
): [number, number][] {
  const r = width / 2;
  const radius = (r * r + rise * rise) / (2 * rise);
  const angle = 2 * Math.atan(rise / r);
  const points: [number, number][] = [[cx - r, height - rise]];
  for (let i = 1; i < segments; i++) {
    const theta = angle * ((2 * i) / segments - 1);
    points.push([
      cx + radius * Math.sin(theta),
      height - radius * (1 - Math.cos(theta)),
    ]);
  }
  points.push([cx + r, height - rise]);
  return points;
}

// Require a single closed shell with unchanged genus. An open-bottom passage is an
// indentation in this shell, not a handle. Each edge must be paired once
// with its reverse, including after dropping the buried plinth on export.
function valid(coords: Float32Array, exported = false, genus = 0) {
  const vertices = new Set<string>(),
    edges = new Map<string, number>(),
    paired = new Set<string>();
  const links: number[][] = [];
  const tri = [new T.Vector3(), new T.Vector3(), new T.Vector3()];
  const u = new T.Vector3(),
    v = new T.Vector3();
  let volume = 0;
  for (let i = 0; i < coords.length; i += 9) {
    const face = links.length;
    links.push([]);
    const names = tri.map((p, j) => {
      p.fromArray(coords, i + 3 * j);
      if (exported) p.z = max(0, p.z - 2);
      const key = p.toArray().join(',');
      vertices.add(key);
      return key;
    });
    const [a, b, c] = tri;
    const size = max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
    const cross = u.subVectors(b, a).cross(v.subVectors(c, a));
    if (!(cross.length() > size * 0.001)) return false;
    volume += a.dot(cross);
    for (let j = 0; j < 3; j++) {
      const s = names[j],
        t = names[(j + 1) % 3],
        edge = s + '|' + t,
        reverse = t + '|' + s;
      if (paired.has(edge) || paired.has(reverse) || edges.has(edge))
        return false;
      const neighbor = edges.get(reverse);
      if (neighbor === undefined) edges.set(edge, face);
      else {
        paired.add(edge);
        edges.delete(reverse);
        links[neighbor].push(face);
        links[face].push(neighbor);
      }
    }
  }
  if (
    edges.size ||
    vertices.size - paired.size + links.length !== 2-2*genus ||
    !(volume > 0)
  )
    return false;
  const connected = new Set([0]);
  for (const face of connected)
    for (const next of links[face]) connected.add(next);
  return connected.size === links.length;
}

// Recover the perimeter of a triangulated patch. Preserve shared eave
// vertices verbatim instead of fitting a box to the measured roof.
function boundary(faces: Point[][]) {
  const edges = new Map<Point, Set<Point>>();
  for (const face of faces)
    for (let i = 0; i < 3; i++) {
      const a = face[i],
        b = face[(i + 1) % 3];
      if (edges.get(b)?.delete(a)) continue;
      if (!edges.has(a)) edges.set(a, new Set());
      edges.get(a)!.add(b);
    }
  const next = new Map<Point, Point>();
  for (const [a, ends] of edges) {
    if (ends.size > 1) return;
    for (const b of ends) next.set(a, b);
  }
  if (next.size < 4 || next.size > 180) return;
  const start = [...next.keys()][0];
  const loop: Point[] = [];
  let p: Point | undefined = start;
  while (p && next.has(p)) {
    loop.push(p);
    const prev: Point = p;
    p = next.get(prev);
    next.delete(prev);
  }
  if (!next.size && p === start) return loop;
}

// Exact subtraction for a surveyed straight crossing of a rectangular
// footprint. Camera observations alone never authorize the exit. At z=2
// the terrain supplies the floor, so cut down through the entire plinth.
export function cutPassage(
  g: T.BufferGeometry,
  wall: PanoramaWall,
  east: number,
  north: number,
  profile: Profile,
): { length: number } | undefined {
  return cutArcade(g, wall, east, north, [profile]);
}

// All openings share one constrained elevation on each side. Sweeping
// the segments between adjacent feet also closes the base of every pier.
export function cutArcade(
  g: T.BufferGeometry,
  wall: PanoramaWall,
  east: number,
  north: number,
  profiles: Profile[],
  courtDistance?:number,
): { length: number } | undefined {
  const x = wall.east - east,
    y = wall.north - north,
    half = wall.width / 2;
  const norm = hypot(wall.ux, wall.uy);
  const position = g.getAttribute('position');
  if (
    !profiles.length ||
    profiles.length > 32 ||
    g.index ||
    !position ||
    position.itemSize !== 3 ||
    position.count < 36 ||
    position.count > 3600 ||
    position.count % 3 !== 0 ||
    ![x, y, half, wall.height, norm].every(Number.isFinite) ||
    max(abs(x), abs(y)) > 1000 ||
    abs(norm - 1) > 0.0005
  )
    return;

  const profile2d: number[][] = [];
  let end = -half, top = 0;
  const sorted = [...profiles].sort((a, b) => a.cx - b.cx);
  const curved = sorted.filter((p) => p.arch).length;
  const segments = archSegments(curved);
  for (const p of sorted) {
    const { cx, width, height, arch } = p;
    const r = width / 2, rise = p.rise ?? r, crown = 2 + height;
    if (
      p.confirmedExit !== true ||
      typeof arch !== 'boolean' ||
      ![cx, width, height, rise].every(Number.isFinite) ||
      width < 0.8 ||
      width > 12 ||
      height < 1.8 ||
      height > 10 ||
      height + 0.1 > wall.height ||
      cx - r < end + 0.15 ||
      cx + r + 0.15 > half ||
      (arch && (rise < 0.05 || rise > r || height - rise < 0.5))
    )
      return;
    top = max(top, crown);
    end = cx + r;
    profile2d.push([cx - r, 0]);
    if (arch) {
      // Circular segment determined by chord and rise. At rise = r
      // this is the original semicircle.
      for (const [u, z] of archCurve(cx, width, height, rise, segments))
        profile2d.push([u, z + 2]);
    } else profile2d.push([cx - r, crown], [cx + r, crown]);
    profile2d.push([cx + r, 0]);
  }

  const dx = wall.ux / norm,
    dy = wall.uy / norm;
  if(courtDistance!=null){
    try {return cutToCourt(g,x,y,dx,dy,profile2d,top,courtDistance)}
    catch {return}
  }
  const unique = new Map<string, Point>(),
    points: Point[] = [];
  let length = 0;
  for (let i = 0; i < position.count; i++) {
    const p = [position.getX(i), position.getY(i), position.getZ(i)];
    const key = p.join(',');
    const u = (p[0] - x) * dx + (p[1] - y) * dy,
      v = (p[1] - y) * dx - (p[0] - x) * dy;
    if (
      !Number.isFinite(u + v + p[2]) ||
      abs(u) > half + eps ||
      v < -eps ||
      p[2] < 0
    )
      return;
    length = max(length, v);
    if (!unique.has(key)) unique.set(key, { p, u, v, z: p[2] });
    points.push(unique.get(key)!);
  }
  if (
    length < 1 ||
    length > 80 ||
    !valid(new Float32Array(points.flatMap((p) => p.p)))
  )
    return;
  const ends: Point[][][] = [[], []],
    bottom: Point[][] = [],
    shell: number[] = [];
  for (let i = 0; i < points.length; i += 3) {
    const f = points.slice(i, i + 3);
    if (f.every((p) => p.z === 0)) bottom.push(f);
    else if (f.every((p) => abs(p.v) < eps)) ends[0].push(f);
    else if (f.every((p) => abs(p.v - length) < eps)) ends[1].push(f);
    else {
      // Any other wall intersecting the crossing, a court or a low roof
      // invalidates the simple straight extrusion model.
      if (
        !f.every((p) => p.z > top + 0.1) &&
        ![-half, half].some((side) => f.every((p) => abs(p.u - side) < eps))
      )
        return;
      for (const p of f) shell.push(...p.p);
    }
  }
  const base = boundary(bottom);
  if (!base || base.length !== 4) return;

  const cuts: number[][][] = [],
    corners: Point[][] = [];
  const triangulate: (
    p: number[][],
    e: number[][],
    o: { exterior: boolean },
  ) => number[][] = cdt;
  for (const [k, faces] of ends.entries()) {
    const loop = boundary(faces);
    if (!loop) return;
    if (k) loop.reverse();
    const start = loop.findIndex(
      (p, i) => p.z === 0 && loop[(i + 1) % loop.length].z === 0,
    );
    if (start < 0) return;
    const ring = loop.slice(start).concat(loop.slice(0, start));
    const [l, h, ...eaves] = ring;
    if (
      abs(l.u + half) > eps ||
      abs(h.u - half) > eps ||
      !base.includes(l) ||
      !base.includes(h) ||
      eaves.some((p) => p.z <= top + 0.1) ||
      abs(eaves[0].u - half) > eps ||
      abs(eaves[eaves.length - 1].u + half) > eps
    )
      return;
    corners.push([l, h]);
    const cut = profile2d.map(([u, z]) => [
      x + dx * u - dy * k * length,
      y + dy * u + dx * k * length,
      z,
    ]);
    cuts.push(cut);
    const xy = [
      [l.u, 0],
      ...profile2d,
      [h.u, 0],
      ...eaves.map((p) => [p.u, p.z]),
    ];
    const vertices = [l.p, ...cut, h.p, ...eaves.map((p) => p.p)];
    try {
      const cells = triangulate(
        xy,
        xy.map((_, j) => [j, (j + 1) % xy.length]),
        { exterior: false },
      );
      for (const [i, j, t] of cells)
        shell.push(
          ...vertices[i],
          ...vertices[k ? t : j],
          ...vertices[k ? j : t],
        );
    } catch {
      return;
    }
  }

  const quad = (a: number[], b: number[], c: number[], d: number[]) =>
    shell.push(...a, ...b, ...c, ...a, ...c, ...d);
  const [front, back] = cuts,
    last = front.length - 1;
  for (let i = 0; i < last; i++)
    quad(front[i + 1], front[i], back[i], back[i + 1]);
  quad(corners[0][0].p, corners[1][0].p, back[0], front[0]);
  quad(front[last], back[last], corners[1][1].p, corners[0][1].p);

  if (shell.length > 10800) return;
  const coords = new Float32Array(shell);
  if (!valid(coords) || !valid(coords, true)) return;
  g.clearGroups();
  g.setAttribute('position', new T.BufferAttribute(coords, 3));
  g.setAttribute(
    'uv',
    new T.BufferAttribute(new Float32Array((coords.length / 3) * 2), 2),
  );
  g.deleteAttribute('normal');
  g.computeVertexNormals();
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return { length };
}

// An estimated access must be supported independently at BOTH elevations.
// Keep it out of the surveyed path: it is neither an observed arch nor a
// confirmed exit. No mutation until the complete shell passes validation.
export function cutEstimatedAccess(
  g:T.BufferGeometry,wall:PanoramaWall,east:number,north:number,
  access:{cx:number;width:number;height:number;distance:number;front:number;back:number;low:number},
):{length:number}|undefined{
  const {cx,width,height,distance,front,back,low}=access;
  const x=wall.east-east,y=wall.north-north,norm=hypot(wall.ux,wall.uy);
  const position=g.getAttribute('position');
  if(g.index||!position||position.itemSize!==3||position.count<36||position.count>3600||position.count%3!==0||
    ![x,y,norm,wall.width,wall.height,cx,width,height,distance].every(Number.isFinite)||
    max(abs(x),abs(y))>1000||abs(norm-1)>.0005||
    !Number.isSafeInteger(front)||!Number.isSafeInteger(back)||front<2||back<2||low!==0||
    width<1.8||width>8||height<2||height>6||distance<1||distance>30||
    abs(cx)+width/2+.15>wall.width/2||height+.1>wall.height)return;
  const l=cx-width/2,r=cx+width/2,top=2+height;
  const profile=[[l,0],[l,top],[r,top],[r,0]];
  try{return cutToCourt(g,x,y,wall.ux/norm,wall.uy/norm,profile,top,distance,true)}
  catch{return}
}

// For a wing of a courtyard building, bind the far wall to an explicit,
// independently checked distance. A ray alone must never authorise a cut.
// Both elevations must have one straight plinth edge spanning every opening.
function cutToCourt(g:T.BufferGeometry,x:number,y:number,dx:number,dy:number,
  profile:number[][],top:number,expected:number,allowSimpleWing=false):{length:number}|undefined{
  if(!(expected>=1&&expected<=80))return;
  const pos=g.getAttribute('position'),pts=new Map<string,Point>(),faces:Point[][]=[];
  const low=profile[0][0],high=profile[profile.length-1][0],middle=(low+high)*.5;
  for(let i=0;i<pos.count;i++){
    const p=[pos.getX(i),pos.getY(i),pos.getZ(i)],key=p.join();
    if(!p.every(Number.isFinite)||p[2]<0)return;
    const a=p[0]-x,b=p[1]-y;
    if(!pts.has(key))pts.set(key,{p,u:dx*a+dy*b,v:dx*b-dy*a,z:p[2]});
    if(i%3===0)faces.push([]);
    faces[faces.length-1].push(pts.get(key)!);
  }
  const genus=(2-pts.size+faces.length/2)/2;
  if(!Number.isInteger(genus)||genus<(allowSimpleWing?0:1)||!valid(new Float32Array(pos.array),false,genus))return;
  const bases=faces.filter(f=>f.every(p=>p.z===0));
  const walls=faces.filter(f=>f.some(p=>p.z!==0));
  const removed=new Set<Point[]>(),sections:number[][][]=[],shell:number[]=[];
  let length=0;
  const triangulate:(p:number[][],e:number[][],o:{exterior:boolean})=>number[][]=cdt;
  for(let k=0;k<=1;k++){
    const candidates=walls.filter(f=>{
      const feet=f.filter(p=>p.z===0);
      if(feet.length!==2)return false;
      const [a,b]=feet.sort((a,b)=>a.u-b.u);
      if(a.u>low-.15||b.u<high+.15)return false;
      const slope=(b.v-a.v)/(b.u-a.u);
      if(k===0)return max(abs(a.v),abs(b.v))<eps;
      return abs(slope)<.03&&abs(a.v+slope*(middle-a.u)-expected)<=.15;
    });
    if(candidates.length!==1)return;
    const [a,b]=candidates[0].filter(p=>p.z===0).sort((a,b)=>a.u-b.u);
    const depth=(u:number)=>a.v+(u-a.u)*(b.v-a.v)/(b.u-a.u);
    if(k)length=depth(middle);
    const patch=walls.filter(f=>f.every(p=>p.u>=a.u-eps&&p.u<=b.u+eps&&abs(depth(p.u)-p.v)<eps));
    const loop=boundary(patch);
    if(!loop)return;
    if(k)loop.reverse();
    const start=loop.indexOf(a);
    if(start<0||loop[(start+1)%loop.length]!==b)return;
    const eaves=loop.slice(start).concat(loop.slice(0,start)).slice(2);
    if(!eaves.length||eaves.some(p=>p.z<=top+.1))return;
    patch.forEach(f=>removed.add(f));
    const cut=profile.map(([u,z])=>[x+dx*u-dy*depth(u),y+dy*u+dx*depth(u),z]);
    sections.push(cut);
    const xy=[[a.u,0],...profile,[b.u,0],...eaves.map(p=>[p.u,p.z])];
    const vertices=[a.p,...cut,b.p,...eaves.map(p=>p.p)];
    for(const [i,j,t] of triangulate(xy,xy.map((_,j)=>[j,(j+1)%xy.length]),{exterior:false}))
      shell.push(...vertices[i],...vertices[k?t:j],...vertices[k?j:t]);
  }
  // Reject intervening walls, low roofs and other courtyards. Clip triangles
  // against the passage prism to avoid false hits on long oblique edges.
  const exit=sections[1];
  const depthAt=(i:number)=>(exit[i][1]-y)*dx-(exit[i][0]-x)*dy;
  const v0=depthAt(0),v1=depthAt(exit.length-1);
  for(const f of walls){
    if(removed.has(f))continue;
    let poly=f.map(({u,v,z})=>[u,v,z]);
    for(const side of [
      ([u]:number[])=>u-low+.02,([u]:number[])=>high+.02-u,
      ([,v]:number[])=>v-.005,([u,v]:number[])=>v0+(v1-v0)*(u-low)/(high-low)-v-.005,
      ([,,z]:number[])=>top+.05-z,
    ]){
      const next:number[][]=[];
      for(let j=0;j<poly.length;j++){
        const a=poly[j],b=poly[(j+1)%poly.length],sa=side(a),sb=side(b);
        if(sa>=0)next.push(a);
        if((sa>=0)!==(sb>=0))next.push(a.map((p,i)=>p+(b[i]-p)*sa/(sa-sb)));
      }
      poly=next;
    }
    if(poly.length)return;
    for(const p of f)shell.push(...p.p);
  }
  const [front,back]=sections;
  for(let i=0;i<front.length-1;i++)
    shell.push(...front[i+1],...front[i],...back[i],...front[i+1],...back[i],...back[i+1]);
  // Rebuild only the underside. Its boundary is exactly the unpaired
  // ground-level edges of the remaining shell, including every courtyard.
  if(!bases.length)return;
  const floor:number[][]=[],ids=new Map<string,number>(),edges=new Map<string,number[]>();
  function id(i:number){
    const p=shell.slice(i,i+3),key=p.join();
    if(!ids.has(key))ids.set(key,floor.push(p)-1);
    return ids.get(key)!;
  }
  for(let i=0;i<shell.length;i+=9)for(let j=0;j<3;j++){
    const a=i+3*j,b=i+3*((j+1)%3);
    if(shell[a+2]||shell[b+2])continue;
    const u=id(a),v=id(b);
    if(!edges.delete(v+','+u))edges.set(u+','+v,[u,v]);
  }
  const constrained=[...edges.values()];
  if(floor.length!==constrained.length||floor.length>800)return;
  for(const [a,b,c] of triangulate(floor.map(p=>p.slice(0,2)),constrained,{exterior:false}))
    shell.push(...floor[a],...floor[c],...floor[b]);
  const coords=new Float32Array(shell);
  if(shell.length>10800||!valid(coords,false,genus)||!valid(coords,true,genus))return;
  g.clearGroups();
  g.setAttribute('position',new T.BufferAttribute(coords,3));
  g.setAttribute('uv',new T.BufferAttribute(new Float32Array(coords.length/3*2),2));
  g.deleteAttribute('normal');
  g.computeVertexNormals();g.computeBoundingBox();g.computeBoundingSphere();
  return {length};
}
