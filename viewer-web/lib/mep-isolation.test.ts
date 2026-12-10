import * as THREE from 'three';
import { expect, test } from 'vitest';
import { isolatedGeometry } from './mep-isolation';

test('extracts one object from a shared tile with the correct material and leaves the source intact', () => {
  const source = new THREE.BufferGeometry();
  source.setAttribute('position', new THREE.Float32BufferAttribute([0,0,0, 1,0,0, 0,1,0, 4,0,0, 5,0,0, 4,1,0], 3));
  source.setAttribute('_ELEMENT', new THREE.Int32BufferAttribute([1,1,1,2,2,2], 1));
  source.setIndex([0,1,2,3,4,5]);
  source.addGroup(0, 3, 0);
  source.addGroup(3, 3, 2);
  const isolated = isolatedGeometry(source, new Set([2]));
  expect(isolated?.groups).toEqual([{ start: 0, count: 3, materialIndex: 2 }]);
  expect(Array.from(isolated!.getAttribute('_ELEMENT').array)).toEqual([2,2,2]);
  expect(isolatedGeometry(source, new Set([3]))).toBeNull();
  expect(isolatedGeometry(source, new Set([1]), true)?.groups).toEqual([{start: 0, count: 3, materialIndex: 2}]);
  expect(isolatedGeometry(source, new Set([1, 2]), true)).toBeNull();
  expect(isolatedGeometry(source, new Set([3]), true)).toBe(source);
  expect(source.index?.count).toBe(6);
});
