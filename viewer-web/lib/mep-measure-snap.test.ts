import * as THREE from 'three';
import { expect, test } from 'vitest';
import { snapMeasurePoint } from './mep-measure-snap';

function pick(x: number, y: number, paths: { points: THREE.Vector3[]; radius: number }[] = []) {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  mesh.updateMatrixWorld();
  const camera = new THREE.PerspectiveCamera(50, 1, .1, 50);
  camera.position.z = 5;
  camera.updateMatrixWorld();
  const hit = { distance: 5, object: mesh, point: new THREE.Vector3(x, y, 0) } as THREE.Intersection;
  const cursor = hit.point.clone().project(camera);
  return snapMeasurePoint(hit, camera, new THREE.Vector2(cursor.x, cursor.y), 800, 800, () => true, paths);
}

test('snaps to real edges and corners and ignores the coplanar triangulation seam', () => {
  expect(pick(.25, -.25).kind).toBe('face');
  expect(pick(.25, .97)).toMatchObject({ kind: 'edge', point: { x: .25, y: 1, z: 0 } });
  expect(pick(.98, .98)).toMatchObject({ kind: 'corner', point: { x: 1, y: 1, z: 0 } });
});

test('snaps to the modelled axis at the current position along the pipe', () => {
  const paths = [{ points: [new THREE.Vector3(-1, 0, -.2), new THREE.Vector3(1, 0, -.2)], radius: .2 }];
  const snapped = pick(.2, .03, paths);
  expect(snapped.kind).toBe('axis');
  expect(snapped.point.x).toBeCloseTo(.2);
  expect(snapped.point.z).toBeCloseTo(-.2);
});
