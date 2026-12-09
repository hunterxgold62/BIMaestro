import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { expect, test } from 'vitest';
import { blocksWalkAtRail, isGuardrail } from './mep-rail-collision';

const visible = () => true;
function thinRail() {
  // A thin bar 1.65 ft above the tread, between the old ankle and chest rays.
  const geometry = new THREE.BoxGeometry(8, .075, .075);
  geometry.boundsTree = new MeshBVH(geometry);
  const mesh = new THREE.Mesh(geometry);
  mesh.position.y = 1.65;
  mesh.updateMatrixWorld(true);
  return mesh;
}
test('the body stops on a thin rail in both directions and can back away', () => {
  const rail = thinRail();
  const movement = (z: number, dz: number) => blocksWalkAtRail([rail], new THREE.Vector3(0, 5.28, z), new THREE.Vector3(0, 0, dz), 0, 5.28, visible);
  expect(movement(.7, -.3)).toBe(true);
  expect(movement(-.7, .3)).toBe(true);
  expect(movement(.42, .3)).toBe(false);
  expect(movement(1.3, -.3)).toBe(false);
  expect(blocksWalkAtRail([rail], new THREE.Vector3(0, 5.28, .42), new THREE.Vector3(.3, 0, 0), 0, 5.28, visible)).toBe(false);
});
test('a clipped rail and a rail below the current tread do not stop movement', () => {
  const mesh = thinRail();
  const from = new THREE.Vector3(0, 5.28, .7), step = new THREE.Vector3(0, 0, -.3);
  expect(blocksWalkAtRail([mesh], from, step, 0, 5.28, () => false)).toBe(false);
  expect(blocksWalkAtRail([mesh], from, step, 2, 5.28, visible)).toBe(false);
  expect(isGuardrail('Garde-corps')).toBe(true);
  expect(isGuardrail('OST_StairsRailing')).toBe(true);
  expect(isGuardrail('Escaliers', 'Marche métallique')).toBe(false);
});
