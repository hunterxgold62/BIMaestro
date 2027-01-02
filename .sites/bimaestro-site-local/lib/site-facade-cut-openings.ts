import cdt from 'cdt2d';
import { archCurve } from './site-facade-passage';

type P = number[];
type Edge = [P, P];
type Building = { envelope: P[]; loops: P[][] };
type Shared = { origin: P; xAxis: P };
type Wall = {
  east: number;
  north: number;
  width: number;
  height: number;
  ux: number;
  uy: number;
};
export type Opening = {
  wall: Wall;
  cx: number;
  cy: number;
  width: number;
  height: number;
  depth: number;
  rise?: number;
};
export type CutResult = {
  envelope: P[];
  accepted: number[];
  rejected: { index: number; reason: string }[];
};
type Hole = {
  index: number;
  left: number;
  right: number;
  bottom: number;
  top: number;
  front: P[];
  back: P[];
  host?: Edge;
};

const { abs, max, hypot } = Math;
const ft = 0.3048,
  eps = 0.003,
  margin = 0.015,
  maxPoints = 24_000;
const id = (p: P) => p.join(',');
const key = (a: P, b: P) => id(a) + '/' + id(b);
const signed = (a: P, b: P, c: P) =>
  (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
const point = (p: P) => p?.length === 3 && p.every(Number.isFinite);

// Contrôle après arrondi aux pieds internes de Revit, avec identité exacte des arêtes.
// Les cours apportent des anses. Une niche doit conserver la caractéristique d'Euler.
function topology(mesh: P[]) {
  if (
    !mesh?.length ||
    mesh.length % 3 ||
    mesh.length > maxPoints ||
    !mesh.every(point)
  )
    return;
  // Avec le plafond de positions, chaque paire d'indices dirigée tient
  // dans un entier exact, même après la découpe de nombreux pans.
  const vertices = new Map<string, number>(),
    edges = new Set<number>();
  const indices = mesh.map((p) => {
    const k = id(p);
    if (!vertices.has(k)) vertices.set(k, vertices.size);
    return vertices.get(k)!;
  });
  for (let i = 0; i < mesh.length; i += 3) {
    const a = mesh[i],
      b = mesh[i + 1],
      c = mesh[i + 2];
    const u = b.map((x, j) => x - a[j]),
      v = c.map((x, j) => x - a[j]);
    const area2 = hypot(
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    );
    const longest = max(
      hypot(...u),
      hypot(...v),
      hypot(...u.map((x, j) => x - v[j])),
    );
    if (!(area2 > 0.0029 * longest)) return;
    for (let j = 0; j < 3; j++) {
      const k = indices[i + j] * maxPoints + indices[i + ((j + 1) % 3)];
      if (edges.has(k)) return;
      edges.add(k);
    }
  }
  for (const k of edges) {
    const a = Math.floor(k / maxPoints),
      b = k % maxPoints;
    if (!edges.has(b * maxPoints + a)) return;
  }
  return vertices.size - mesh.length / 6;
}

function boundary(triangles: P[]) {
  const edges = new Map<string, Edge>();
  for (let i = 0; i < triangles.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const a = triangles[i + j],
        b = triangles[i + ((j + 1) % 3)];
      if (!edges.delete(key(b, a))) edges.set(key(a, b), [a, b]);
    }
  }
  return [...edges.values()];
}

function surface(edges: Edge[], uv: (p: P) => P, winding: number) {
  const ids = new Map<string, number>(),
    points: P[] = [];
  function index(p: P) {
    const k = id(p);
    if (!ids.has(k)) {
      ids.set(k, points.length);
      points.push(p);
    }
    return ids.get(k)!;
  }
  const lines = edges.map(([a, b]) => [index(a), index(b)]);
  const flat = points.map(uv);
  const triangulate: (p: P[], e: P[], opts: { exterior: boolean }) => P[] = cdt;
  const triangles = triangulate(flat, lines, { exterior: false });
  const result: P[] = [];
  for (const [a, b, c] of triangles) {
    if (signed(flat[a], flat[b], flat[c]) * winding > 0)
      result.push(points[a], points[b], points[c]);
    else result.push(points[a], points[c], points[b]);
  }
  return result;
}

// Intersections réelles triangle/boîte par découpe des six demi-espaces.
// Une simple boîte englobante provoquerait des refus sur les longs pans inclinés.
function obstructed(others: P[][], lo: P, hi: P) {
  return others.some((tri) => {
    for (let k = 0; k < 3; k++) {
      if (tri.every((p) => p[k] < lo[k]) || tri.every((p) => p[k] > hi[k]))
        return false;
    }
    let poly = tri;
    for (let k = 0; k < 3; k++) {
      for (const sign of [1, -1]) {
        const limit = sign === 1 ? lo[k] : hi[k];
        const clipped: P[] = [];
        for (let j = 0; j < poly.length; j++) {
          const a = poly[j],
            b = poly[(j + 1) % poly.length];
          const da = (a[k] - limit) * sign,
            db = (b[k] - limit) * sign;
          if (da >= 0) clipped.push(a);
          if (da < 0 !== db < 0)
            clipped.push(a.map((x, i) => x + ((b[i] - x) * da) / (da - db)));
        }
        if (!clipped.length) return false;
        poly = clipped;
      }
    }
    return true;
  });
}

// Même contour circulaire et même discrétisation que les archivoltes de Site.
function contour(
  cx: number,
  width: number,
  bottom: number,
  top: number,
  rise: number,
) {
  const left = cx - width / 2,
    right = cx + width / 2;
  const head =
    rise > 0
      ? archCurve(cx, width, top, rise).reverse()
      : [
          [right, top],
          [left, top],
        ];
  return [[left, bottom], [right, bottom], ...head];
}

// Une arête en pied peut être divisée en plusieurs segments sous les pans de toit.
// Regrouper uniquement des arêtes dont le revers appartient aussi au dessous.
function groundRuns(feet: Edge[], floor: Edge[], uv: (p: P) => P) {
  const below = new Set(floor.map(([a, b]) => key(a, b)));
  const runs: Edge[][] = [];
  for (const edge of feet.sort((a, b) => uv(a[0])[0] - uv(b[0])[0])) {
    if (!below.has(key(edge[1], edge[0]))) continue;
    const run = runs[runs.length - 1];
    if (run && id(run[run.length - 1][1]) === id(edge[0])) run.push(edge);
    else runs.push([edge]);
  }
  return runs;
}

function makeRecesses(
  face: Edge[],
  floor: P[],
  holes: Hole[],
  uv: (p: P) => P,
  runs: Edge[][],
  slabEdges: Edge[],
) {
  const panels: Edge[] = [],
    changes = new Map<string, P[]>(),
    fill: P[] = [];
  const chain = (edges: Edge[], pts: P[]) => {
    for (let i = 1; i < pts.length; i++) edges.push([pts[i - 1], pts[i]]);
  };
  const replaced = new Set<Edge>();
  for (const run of runs) {
    const notches = holes
      .filter((h) => h.host === run[0])
      .sort((a, b) => a.left - b.left);
    if (!notches.length) continue;
    const a = run[0][0],
      b = run[run.length - 1][1];
    for (const edge of run) {
      replaced.add(edge);
      changes.set(key(edge[1], edge[0]), []);
    }
    const wall = [a],
      slab = [a];
    for (const { front, back } of notches) {
      wall.push(front[0], ...front.slice(1).reverse());
      slab.push(front[0], back[0], back[1], front[1]);
    }
    wall.push(b);
    slab.push(b);
    chain(panels, wall);
    changes.set(key(run[0][1], a), slab.reverse());
  }
  for (const edge of face) if (!replaced.has(edge)) panels.push(edge);
  for (const { front, back, bottom } of holes) {
    // Une baie au sol est une encoche, sans second seuil coplanaire à la dalle.
    if (bottom > 0) chain(panels, [...front, front[0]]);
    for (let i = bottom === 0 ? 1 : 0; i < front.length; i++) {
      const j = (i + 1) % front.length;
      fill.push(front[i], front[j], back[j], front[i], back[j], back[i]);
    }
    for (let i = 1; i + 1 < back.length; i++)
      fill.push(back[0], back[i], back[i + 1]);
  }
  if (changes.size) {
    const slab: Edge[] = [];
    for (const [a, b] of slabEdges) {
      const path = changes.get(key(a, b));
      if (path) chain(slab, path);
      else slab.push([a, b]);
    }
    floor = surface(slab, (p) => [p[0], p[1]], -1);
  }
  return [...surface(panels, uv, 1), ...floor, ...fill];
}

// Entrée et sortie en pieds internes. Mur et baies en mètres, cotes verticales
// depuis loops[0][0][2]. Le mur est centré sur (east,north) en Lambert 93.
// L'axe u=(ux,uy) a l'intérieur à gauche. cx cy désignent le centre de la baie.
// depth positive. rise = 0 ou omis pour linteau droit. Aucune mutation des entrées.
export function cutOpenings(
  building: Building,
  sharedCoordinates: Shared,
  openings: Opening[],
): CutResult {
  const result: CutResult = {
    envelope: building.envelope,
    accepted: [],
    rejected: [],
  };
  const reject = (index: number, reason: string) =>
    result.rejected.push({ index, reason });
  const base = building.loops?.[0]?.[0]?.[2],
    origin = sharedCoordinates?.origin;
  const [cos, sin] = sharedCoordinates?.xAxis || [];
  if (!openings.length) return result;
  const euler = topology(building.envelope);
  if (
    !Number.isFinite(base) ||
    !point(origin) ||
    !(abs(hypot(cos, sin) - 1) < 1e-6) ||
    euler === undefined
  ) {
    openings.forEach((_, i) => reject(i, 'Enveloppe ou repère invalide'));
    return result;
  }
  const groups = new Map<string, number[]>();
  openings.forEach(({ wall }, i) => {
    const k = [wall.east, wall.north, wall.ux, wall.uy, wall.width].join(',');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(i);
  });
  for (const indices of groups.values()) {
    const { wall: w } = openings[indices[0]];
    const half = w.width / 2,
      mag = hypot(w.ux, w.uy);
    if (!(
      abs(mag - 1) < 1e-6 &&
      half > 0 &&
      [w.east, w.north, half].every(Number.isFinite)
    )) {
      indices.forEach((i) => reject(i, 'Repère du pan invalide'));
      continue;
    }
    const de = w.east - origin[0] * ft,
      dn = w.north - origin[1] * ft;
    const ox = cos * de + sin * dn,
      oy = cos * dn - sin * de;
    const ux = (cos * w.ux + sin * w.uy) / mag,
      uy = (cos * w.uy - sin * w.ux) / mag;
    const local = ([x, y, z]: P) => [
      ux * (x * ft - ox) + uy * (y * ft - oy),
      ux * (y * ft - oy) - uy * (x * ft - ox),
      (z - base) * ft,
    ];
    const uv = (p: P) => {
      const [x, , z] = local(p);
      return [x, z];
    };
    const face: P[] = [],
      rest: P[] = [],
      floor: P[] = [],
      other: P[][] = [];
    for (let i = 0; i < result.envelope.length; i += 3) {
      const t = result.envelope.slice(i, i + 3);
      if (t.every((p) => p[2] === base)) {
        floor.push(...t);
        continue;
      }
      const q = t.map(local);
      if (
        q.every(([x, y]) => abs(y) < eps && abs(x) < half + eps) &&
        signed(uv(t[0]), uv(t[1]), uv(t[2])) > 0
      )
        face.push(...t);
      else {
        rest.push(...t);
        other.push(q);
      }
    }
    const border = boundary(face);
    const feet = border.filter(
      ([a, b]) => a[2] === base && b[2] === base && local(a)[0] < local(b)[0],
    );
    if (!feet.length || !floor.length) {
      indices.forEach((i) =>
        reject(i, 'Pan introuvable, mal orienté ou sans assise'),
      );
      continue;
    }
    // Aligner le plan sur les points de la coque. Le contour IGN du pied du mur
    // et les points 3D peuvent avoir été arrondis à des précisions différentes.
    const corners = face.map(local).sort((a, b) => a[0] - b[0]),
      a = corners[0],
      b = corners[corners.length - 1];
    const slope = (b[1] - a[1]) / (b[0] - a[0]),
      bias = a[1] - slope * a[0];
    if (corners.some(([u, v]) => abs(v - bias - u * slope) > 0.00015)) {
      indices.forEach((i) => reject(i, 'Pan non plan'));
      continue;
    }
    function world([u, z]: P, d: number) {
      const v = bias + slope * u + d;
      return [
        (ox + ux * u - uy * v) / ft,
        (oy + uy * u + ux * v) / ft,
        base + z / ft,
      ].map((x) => +x.toFixed(5));
    }
    const grade = indices.some(
      (i) => abs(openings[i].cy - openings[i].height / 2) < eps,
    );
    const slabEdges = grade ? boundary(floor) : [];
    const runs = groundRuns(feet, slabEdges, uv);
    const holes: Hole[] = [];
    let budget = maxPoints - result.envelope.length;
    for (const index of indices) {
      const { cx, cy, width, height, rise = 0, depth } = openings[index];
      const left = cx - width / 2,
        right = cx + width / 2,
        top = cy + height / 2;
      const bottom = abs(cy - height / 2) < eps ? 0 : cy - height / 2;
      if (
        ![cx, cy, width, height, rise, depth].every(Number.isFinite) ||
        width < 0.12 ||
        width > 12 ||
        height < 0.12 ||
        height > 12 ||
        depth < 0.01 ||
        depth > 3 ||
        rise < 0 ||
        (rise > 0 && rise < 0.025) ||
        rise > width / 2 + 1e-6 ||
        rise > height - 0.03 ||
        (bottom !== 0 && bottom < margin) ||
        left < -half + margin ||
        right > half - margin
      ) {
        reject(index, 'Dimensions ou position invalides');
        continue;
      }
      if (
        holes.some(
          (h) =>
            h.left < right + margin &&
            left < h.right + margin &&
            h.bottom < top + margin &&
            bottom < h.top + margin,
        )
      ) {
        reject(index, 'Chevauchement ou séparation insuffisante');
        continue;
      }
      const host =
        bottom === 0
          ? runs.find(
              (run) =>
                local(run[0][0])[0] <= left - margin &&
                local(run[run.length - 1][1])[0] >= right + margin,
            )?.[0]
          : undefined;
      if (bottom === 0 && !host) {
        reject(index, 'Le seuil franchit une discontinuité de la base');
        continue;
      }
      // La boîte de garde doit être entièrement dans la paroi et dans le volume.
      // Test de parité du centre, puis contrôle de toutes les faces adjacentes.
      let inside = false;
      for (const [a, b] of border) {
        const [u, z] = uv(a),
          [v, t] = uv(b);
        if (z > cy !== t > cy && u + ((v - u) * (cy - z)) / (t - z) > cx)
          inside = !inside;
      }
      if (
        !inside ||
        obstructed(
          other,
          [left - margin, -eps, max(eps, bottom - margin)],
          [right + margin, depth + margin, top + margin],
        )
      ) {
        reject(index, 'Hors paroi ou intersection avec une autre face');
        continue;
      }
      const path = contour(cx, width, bottom, top, rise);
      // Chaque sommet du contour ajoute deux sommets 3D. Sur une coque
      // fermée à genre inchangé cela coûte quatre triangles par sommet.
      if (budget < 12 * path.length) {
        reject(index, 'Budget de 24 000 positions dépassé');
        continue;
      }
      budget -= 12 * path.length;
      holes.push({
        index,
        left,
        right,
        bottom,
        top,
        front: path.map((p) => world(p, 0)),
        back: path.map((p) => world(p, depth)),
        host,
      });
    }
    if (!holes.length) continue;
    try {
      const trial = [
        ...rest,
        ...makeRecesses(border, floor, holes, uv, runs, slabEdges),
      ];
      if (topology(trial) === euler) {
        result.envelope = trial;
        result.accepted.push(...holes.map((h) => h.index));
        continue;
      }
    } catch {
      // Annulation atomique de ce pan. Le reste de l'enveloppe demeure exploitable.
    }
    holes.forEach((h) =>
      reject(h.index, 'Triangulation ou fermeture invalide sur ce pan'),
    );
  }
  result.accepted.sort((a, b) => a - b);
  result.rejected.sort((a, b) => a.index - b.index);
  return result;
}
