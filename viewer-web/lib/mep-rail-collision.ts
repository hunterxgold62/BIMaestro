import * as THREE from 'three';
import { ExtendedTriangle } from 'three-mesh-bvh';

const bodyRadius = .56; // Internal model units are feet.

export function isGuardrail(category: string, name = '') {
  return /garde[ _-]*corps|balustrad|guard[ _-]*rails?|railings?|main[ _-]*courante|hand[ _-]*rails?/i.test(category + ' ' + name);
}

// The caller limits each horizontal step to .34 ft, well below the body diameter.
export function blocksWalkAtRail(
  rails: THREE.Mesh[],
  from: THREE.Vector3,
  step: THREE.Vector3,
  footY: number,
  height: number,
  isVisible: (point: THREE.Vector3) => boolean,
) {
  const lower = new THREE.Vector3(from.x, footY + bodyRadius, from.z);
  const upper = new THREE.Vector3(from.x, footY + Math.max(bodyRadius, height - bodyRadius), from.z);
  const start = new THREE.Line3(lower, upper);
  const end = new THREE.Line3(lower.clone().add(step), upper.clone().add(step));
  const sweep = new THREE.Box3().setFromPoints([start.start, start.end, end.start, end.end]).expandByScalar(bodyRadius);
  const triangle = new ExtendedTriangle();
  const contact = new THREE.Vector3();
  const vertical = new THREE.Vector3(0, 1, 0);
  const ray = new THREE.Ray(end.start, vertical);

  const distanceToBody = (segment: THREE.Line3) => {
    ray.origin = segment.start;
    const through = ray.intersectTriangle(triangle.a, triangle.b, triangle.c, false, contact);
    if (through && contact.y <= segment.end.y) return 0;
    return triangle.closestPointToSegment(segment, contact);
  };

  let closestStart = bodyRadius, closestEnd = bodyRadius;
  for (const mesh of rails) {
    const bvh = mesh.geometry.boundsTree;
    if (!mesh.visible || !bvh) continue;
    const inverse = mesh.matrixWorld.clone().invert();
    const localSweep = sweep.clone().applyMatrix4(inverse);
    bvh.shapecast({
      intersectsBounds: box => box.intersectsBox(localSweep),
      intersectsTriangle: face => {
        triangle.a.copy(face.a).applyMatrix4(mesh.matrixWorld);
        triangle.b.copy(face.b).applyMatrix4(mesh.matrixWorld);
        triangle.c.copy(face.c).applyMatrix4(mesh.matrixWorld);
        triangle.needsUpdate = true;
        const toDistance = distanceToBody(end);
        if (toDistance < closestEnd && isVisible(contact)) closestEnd = toDistance;
        const fromDistance = distanceToBody(start);
        if (fromDistance < closestStart && isVisible(contact)) closestStart = fromDistance;
        return false;
      },
    });
  }
  // Allow somebody already touching a rail to back away or slide along it.
  return closestEnd < closestStart - .0001;
}
