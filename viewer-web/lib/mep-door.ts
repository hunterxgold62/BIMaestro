import * as THREE from 'three';

export type VisitDoor = {
  center: THREE.Vector3;
  hinge: THREE.Vector3;
  meshes: THREE.Mesh[];
  open: boolean;
  angle: number;
  swing: number;
};

const up = new THREE.Vector3(0, 1, 0);

function leafCenter(door: VisitDoor) {
  return door.center.clone().sub(door.hinge).applyAxisAngle(up, door.angle).add(door.hinge);
}

export function findVisitDoor(doors: Iterable<VisitDoor>, eyes: THREE.PerspectiveCamera, obstacles: THREE.Object3D[]) {
  const forward = eyes.getWorldDirection(new THREE.Vector3());
  const ray = new THREE.Raycaster();
  ray.firstHitOnly = true;
  let best: VisitDoor | null = null;
  let bestScore = -Infinity;
  for (const door of doors) {
    const toLeaf = leafCenter(door).sub(eyes.position);
    const distance = toLeaf.length();
    if (distance > 6 || distance < .001) continue;
    toLeaf.divideScalar(distance);
    const alignment = forward.dot(toLeaf);
    if (alignment < .35) continue;
    const score = alignment - distance * .045;
    if (score <= bestScore) continue;
    ray.set(eyes.position, toLeaf);
    ray.far = distance;
    const hit = ray.intersectObjects(obstacles, false)[0];
    if (hit && !door.meshes.includes(hit.object as THREE.Mesh)) continue;
    best = door;
    bestScore = score;
  }
  return best;
}

export function toggleVisitDoor(door: VisitDoor, player: THREE.Vector3) {
  if (!door.open && Math.abs(door.angle) < .02) {
    const radius = door.center.clone().sub(door.hinge);
    const tangent = new THREE.Vector3().crossVectors(up, radius);
    door.swing = tangent.dot(player.clone().sub(door.center)) > 0 ? -1 : 1;
  }
  door.open = !door.open;
}

export function advanceVisitDoor(door: VisitDoor, delta: number) {
  const target = door.open ? door.swing * Math.PI / 2 : 0;
  if (door.angle === target) return;
  const next = THREE.MathUtils.damp(door.angle, target, 8, delta);
  door.angle = Math.abs(next - target) < .001 ? target : next;
  for (const mesh of door.meshes) {
    mesh.rotation.y = door.angle;
    mesh.updateMatrixWorld(true);
  }
}
