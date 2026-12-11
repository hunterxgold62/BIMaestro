import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { findLandingFootY, findRespawnFoot, findSupportFootY, isFloorCategory, isWalkableCategory } from './mep-walk';

function floor(x: number, y: number, z: number) {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(8, 8));
  mesh.rotateX(-Math.PI / 2);
  mesh.position.set(x, y, z);
  mesh.updateMatrixWorld();
  return mesh;
}

describe('leaving flight mode', () => {
  it('lands at the current horizontal position on the closest level below', () => {
    const origin = new THREE.Vector3(30, 12, -20);
    const floors = [floor(0, 9, 0), floor(30, 14, -20), floor(30, 1, -20), floor(30, 6, -20)];
    expect(findLandingFootY(origin, floors, () => true)).toBeCloseTo(6.04);
    expect(origin.toArray()).toEqual([30, 12, -20]);
  });

  it('skips a level excluded by the visible section', () => {
    const floors = [floor(0, 8, 0), floor(0, 2, 0)];
    expect(findLandingFootY(new THREE.Vector3(0, 12, 0), floors, hit => hit.point.y < 5)).toBeCloseTo(2.04);
  });

  it('uses a slope as a fallback and returns no landing outside the model', () => {
    const slope = floor(0, 1, 0);
    slope.rotateX(Math.PI * .42);
    slope.updateMatrixWorld();
    expect(findLandingFootY(new THREE.Vector3(0, 12, 0), [slope], () => true)).toBeCloseTo(1.04);
    expect(findLandingFootY(new THREE.Vector3(30, 12, 0), [floor(0, 0, 0)], () => true)).toBeNull();
  });
});

it('catches thin geometry crossed in a single falling step and skips clipped geometry', () => {
  const ray = new THREE.Raycaster(new THREE.Vector3(0, 10, 0), new THREE.Vector3(0, -1, 0), 0, 12);
  expect(findSupportFootY(ray, [floor(0, 5, 0), floor(0, 0, 0)], hit => hit.point.y < 3)).toBeCloseTo(.04);
});

it('respawns on a model object when the saved position has no support', () => {
  const equipment = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2));
  equipment.position.set(14, -5, 23);
  equipment.updateMatrixWorld();
  const bounds = new THREE.Box3().setFromObject(equipment);
  const result = findRespawnFoot(new THREE.Vector3(0, -8, 0), bounds, [equipment], () => true);
  expect(result?.toArray()).toEqual([14, -3.96, 23]);
  expect(findRespawnFoot(new THREE.Vector3(0, -8, 0), bounds, [equipment], () => false)).toBeNull();
});

it('recognizes floors without treating equipment or walls as floors', () => {
  expect(['Sols', 'OST_Floors', 'IfcSlab'].every(isFloorCategory)).toBe(true);
  expect(['Murs', 'Tuyaux', 'Équipements', ''].some(isFloorCategory)).toBe(false);
  // Poste de manœuvre : mêmes catégories que Revit, jamais un massif d'équipement.
  expect(['Sols', 'Escalier', 'Paliers', 'Rampes', 'Solide topographique', 'Topographie', 'Floors', 'Stairs', 'Toposolid'].every(isWalkableCategory)).toBe(true);
  expect(['Fondations', 'Structural Foundations', 'Equipement de génie climatique', 'Modèles génériques', 'Toits', ''].some(isWalkableCategory)).toBe(false);
});
