import * as THREE from 'three';
import type { MeshBVH } from 'three-mesh-bvh';

export type MeasureSnap = { point: THREE.Vector3; kind: 'face' | 'edge' | 'corner' | 'axis' };

const radius = 11;

export function snapMeasurePoint(
  hit: THREE.Intersection,
  camera: THREE.PerspectiveCamera,
  cursor: THREE.Vector2,
  width: number,
  height: number,
  isVisible: (point: THREE.Vector3) => boolean,
  axisPaths: readonly { points: THREE.Vector3[]; radius: number }[] = [],
): MeasureSnap {
  const mesh = hit.object as THREE.Mesh;
  const geometry = mesh.geometry;
  const projected = new THREE.Vector3();
  const depth = hit.point.clone().applyMatrix4(camera.matrixWorldInverse).z;
  const worldPerPixel = 2 * Math.abs(depth) / (camera.projectionMatrix.elements[5] * Math.max(1, height));
  const tolerance = worldPerPixel * radius;
  const pixelsFromCursor = (point: THREE.Vector3) => {
    if (!isVisible(point)) return Infinity;
    projected.copy(point).project(camera);
    if (projected.z < -1 || projected.z > 1) return Infinity;
    return Math.hypot((projected.x - cursor.x) * width / 2, (projected.y - cursor.y) * height / 2);
  };

  let axis: THREE.Vector3 | undefined;
  let axisScore = radius;
  const line = new THREE.Line3();
  const candidate = new THREE.Vector3();
  for (const { points: path, radius: pipeRadius } of axisPaths) {
    for (let i = 1; i < path.length; i++) {
      line.set(path[i - 1], path[i]).closestPointToPoint(hit.point, true, candidate);
      if (candidate.distanceTo(hit.point) > pipeRadius * 1.8 + tolerance) continue;
      const score = pixelsFromCursor(candidate);
      if (score < axisScore) { axis = candidate.clone(); axisScore = score; }
    }
  }
  if (axis) return { point: axis, kind: 'axis' };

  const matrix = mesh.matrixWorld;
  const inverse = matrix.clone().invert();
  const query = new THREE.Box3().setFromCenterAndSize(hit.point, new THREE.Vector3().setScalar(tolerance * 2.4)).applyMatrix4(inverse);
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const bvh = geometry.boundsTree as MeshBVH | undefined;
  type Edge = { a: THREE.Vector3; b: THREE.Vector3; normals: { side: boolean; normal: THREE.Vector3 }[] };
  const edges = new Map<string, Edge>();
  const normal = new THREE.Vector3();
  const keyOf = (p: THREE.Vector3) => p.toArray().map(value => Math.round(value * 10000)).join(',');
  const collectTriangle = (triangle: THREE.Triangle) => {
    if (!query.intersectsTriangle(triangle)) return false;
    triangle.getNormal(normal);
    if (!normal.lengthSq()) return false;
    for (const [a, b] of [[triangle.a, triangle.b], [triangle.b, triangle.c], [triangle.c, triangle.a]]) {
      const ka = keyOf(a), kb = keyOf(b);
      if (ka === kb) continue;
      const side = ka < kb;
      const key = side ? ka + '|' + kb : kb + '|' + ka;
      const edge = edges.get(key) ?? { a: a.clone(), b: b.clone(), normals: [] };
      edge.normals.push({ side, normal: normal.clone() });
      edges.set(key, edge);
    }
    return false;
  };
  if (bvh) bvh.shapecast({ intersectsBounds: box => box.intersectsBox(query), intersectsTriangle: collectTriangle });
  else if (position && (index?.count ?? position.count) <= 12000) {
    const triangle = new THREE.Triangle();
    for (let i = 0; i + 2 < (index?.count ?? position.count); i += 3) {
      triangle.a.fromBufferAttribute(position, index?.getX(i) ?? i);
      triangle.b.fromBufferAttribute(position, index?.getX(i + 1) ?? i + 1);
      triangle.c.fromBufferAttribute(position, index?.getX(i + 2) ?? i + 2);
      collectTriangle(triangle);
    }
  }

  let best: MeasureSnap = { point: hit.point, kind: 'face' };
  let bestScore = radius;
  const consider = (point: THREE.Vector3, kind: 'edge' | 'corner') => {
    if (point.distanceTo(hit.point) > tolerance * 1.3) return;
    const distance = pixelsFromCursor(point);
    if (distance > (kind === 'corner' ? 8 : radius)) return;
    const score = distance - (kind === 'corner' ? 3 : 0);
    if (score < bestScore) { best = { point: point.clone(), kind }; bestScore = score; }
  };
  for (const edge of edges.values()) {
    // Shared coplanar edges are triangulation, even on non-indexed tiles.
    const first = edge.normals[0];
    const sharp = edge.normals.some(other => first.side !== other.side && first.normal.dot(other.normal) < .94);
    const boundary = !edge.normals.some(other => first.side !== other.side);
    if (!sharp && !boundary) continue;
    const a = edge.a.applyMatrix4(matrix), b = edge.b.applyMatrix4(matrix);
    line.set(a, b).closestPointToPoint(hit.point, true, candidate);
    consider(candidate, 'edge');
    consider(a, 'corner');
    consider(b, 'corner');
  }
  return best;
}
