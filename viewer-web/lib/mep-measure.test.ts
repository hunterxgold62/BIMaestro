import { expect, test } from 'vitest';
import { measureDistances, measureReadings, measureObject } from './mep-measure';
import * as THREE from 'three';

test('measures direct, horizontal and vertical distances in metres in a Y-up scene', () => {
  const values = measureDistances([10, 20, 30], [13, 32, 34]);
  expect(values.direct).toBeCloseTo(13 * .3048);
  expect(values.horizontal).toBeCloseTo(5 * .3048);
  expect(values.vertical).toBeCloseTo(12 * .3048);
  expect(measureDistances([13, 32, 34], [10, 20, 30])).toEqual(values);
  expect(measureDistances([0, 0, 0], [0, 0, 0])).toEqual({ direct: 0, horizontal: 0, vertical: 0 });
});


test('automatically shows a single relevant dimension for aligned picks', () => {
  expect(measureReadings({ id: 'level', start: [0, 0, 0], end: [3, 0, 4] }))
    .toEqual([{ label: 'Horizontale', metres: expect.closeTo(1.524) }]);
  expect(measureReadings({ id: 'plumb', start: [0, 0, 0], end: [0, 5, 0] }))
    .toEqual([{ label: 'Hauteur', metres: expect.closeTo(1.524) }]);
});

test('oblique measures retain both actual selected endpoints and give all three dimensions', () => {
  const measure = { id: 'oblique', start: [1, 2, 3], end: [8, 14, 20] } satisfies import('./mep-measure').TemporaryMeasure;
  expect(measureReadings(measure).map(reading => reading.label)).toEqual(['Directe', 'Horizontale', 'Hauteur']);
  const line = measureObject(measure).children[0] as THREE.LineSegments;
  const points = line.geometry.getAttribute('position');
  expect(new THREE.Vector3().fromBufferAttribute(points, 0).toArray()).toEqual(measure.start);
  expect(new THREE.Vector3().fromBufferAttribute(points, 1).toArray()).toEqual(measure.end);
});
