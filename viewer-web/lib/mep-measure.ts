import * as THREE from 'three';

export type MeasurePoint = [number, number, number];
export type TemporaryMeasure = { id: string; start: MeasurePoint; end: MeasurePoint };
export function measureDistances(start: MeasurePoint, end: MeasurePoint) {
  const dx = (end[0] - start[0]) * .3048, dy = (end[1] - start[1]) * .3048, dz = (end[2] - start[2]) * .3048;
  return { direct: Math.hypot(dx, dy, dz), horizontal: Math.hypot(dx, dz), vertical: Math.abs(dy) };
}
export function measureReadings({ start, end }: TemporaryMeasure) {
  const { direct, horizontal, vertical } = measureDistances(start, end);
  // Hide components that would round to zero in the displayed precision.
  if (vertical < .0005) return [{ label: 'Horizontale', metres: horizontal }];
  if (horizontal < .0005) return [{ label: 'Hauteur', metres: vertical }];
  return [
    { label: 'Directe', metres: direct },
    { label: 'Horizontale', metres: horizontal },
    { label: 'Hauteur', metres: vertical },
  ];
}

export function measureObject(measure: TemporaryMeasure) {
  const group = new THREE.Group();
  const a = new THREE.Vector3(...measure.start), b = new THREE.Vector3(...measure.end);
  const addLine = (points: THREE.Vector3[], color: string) => {
    const line = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({ color, depthTest: false, depthWrite: false }));
    line.renderOrder = 100; group.add(line);
  };
  const corner = new THREE.Vector3(b.x, a.y, b.z);
  const { horizontal, vertical } = measureDistances(measure.start, measure.end);
  if (vertical < .0005) {
    const tick = new THREE.Vector3(a.z - b.z, 0, b.x - a.x).normalize().multiplyScalar(.09);
    addLine([a, b, a.clone().sub(tick), a.clone().add(tick), b.clone().sub(tick), b.clone().add(tick)], '#15803d');
  }
  else if (horizontal < .0005) addLine([a, b], '#b45309');
  else {
    addLine([a, b], '#0369a1');
    addLine([a, corner], '#15803d');
    addLine([corner, b], '#b45309');
  }
  return group;
}
