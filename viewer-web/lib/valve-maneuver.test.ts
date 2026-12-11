import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { handTargets, leverRestDirection, planValveProxy, reachVerdict, turnPose, valveGestureKind, WHEEL_STROKES, WHEEL_SWEEP } from './valve-maneuver';

const box = (min: [number, number, number], max: [number, number, number]) => new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max));

describe('valveGestureKind', () => {
  it('reconnaît les vannes quart de tour', () => {
    expect(valveGestureKind('Vanne papillon DN 100')).toBe('lever');
    expect(valveGestureKind('Robinet', 'Vanne à boisseau sphérique')).toBe('lever');
    expect(valveGestureKind('Butterfly valve')).toBe('lever');
  });
  it('suppose un volant sinon', () => {
    expect(valveGestureKind('Vanne à opercule DN 80', 'Accessoires de canalisation')).toBe('wheel');
    expect(valveGestureKind(undefined, null)).toBe('wheel');
  });
});

describe('planValveProxy', () => {
  it('place le volant au-dessus d’une vanne sur réseau horizontal', () => {
    const plan = planValveProxy(new THREE.Vector3(0, 3, 0), new THREE.Vector3(1, 0, 0), box([-.5, 2.6, -.4], [.5, 3.6, .4]), new THREE.Vector3(0, 0, 1), 'wheel');
    expect(plan.normal.toArray()).toEqual([0, 1, 0]);
    expect(plan.center.y).toBeCloseTo(3.64);
    expect(plan.size).toBeCloseTo(.4);
    expect(plan.stand.z).toBeGreaterThan(1.3);
    expect(plan.stand.x).toBeCloseTo(0);
    expect(plan.stemAssumed).toBe(true);
  });
  it('tourne la tige vers l’opérateur sur une colonne verticale', () => {
    const plan = planValveProxy(new THREE.Vector3(0, 4, 0), new THREE.Vector3(0, 1, 0), box([-.3, 3.5, -.3], [.3, 4.5, .3]), new THREE.Vector3(1, 0, 0), 'wheel');
    expect(plan.normal.x).toBeCloseTo(1);
    expect(plan.center.x).toBeGreaterThan(.3);
    expect(plan.stand.x).toBeGreaterThan(plan.center.x);
  });
});

describe('handTargets', () => {
  const plan = planValveProxy(new THREE.Vector3(0, 3, 0), new THREE.Vector3(1, 0, 0), box([-.5, 2.6, -.4], [.5, 3.6, .4]), new THREE.Vector3(0, 0, 1), 'wheel');
  // Opérateur en +z regardant vers −z : sa droite est −x.
  const right = new THREE.Vector3(-1, 0, 0);
  it('pose les deux mains sur la couronne, côté opérateur', () => {
    const hands = handTargets(plan, 0, right);
    expect(hands.left!.distanceTo(plan.center)).toBeCloseTo(plan.size);
    expect(hands.right.distanceTo(plan.center)).toBeCloseTo(plan.size);
    expect(hands.right.x).toBeLessThan(0);
    expect(hands.left!.x).toBeGreaterThan(0);
    expect(hands.right.z).toBeGreaterThan(0);
  });
  it('fait suivre la rotation au point de prise', () => {
    const before = handTargets(plan, 0, right).right, after = handTargets(plan, .5, right).right;
    expect(after.distanceTo(plan.center)).toBeCloseTo(plan.size);
    expect(after.distanceTo(before)).toBeGreaterThan(.1);
  });
  it('tient le levier à son extrémité', () => {
    const lever = { ...plan, kind: 'lever' as const, size: 1 };
    const hands = handTargets(lever, 0, right);
    expect(hands.left).toBeNull();
    expect(hands.right.clone().sub(lever.center).normalize().dot(leverRestDirection(lever))).toBeCloseTo(1);
  });
});

describe('turnPose', () => {
  it('ferme un volant dans le sens horaire, main sur main', () => {
    const end = turnPose('wheel', 99, true);
    expect(end.done).toBe(true);
    expect(end.organ).toBeCloseTo(-WHEEL_SWEEP * WHEEL_STROKES);
    expect(turnPose('wheel', .5, true).hands).toBeLessThan(0);
    // Reprise : le volant ne bouge plus, les mains reviennent.
    const regrip = turnPose('wheel', .95, true);
    expect(regrip.organ).toBeCloseTo(-WHEEL_SWEEP);
    expect(Math.abs(regrip.hands)).toBeLessThan(WHEEL_SWEEP);
  });
  it('ouvre un levier fermé en le ramenant parallèle à la conduite', () => {
    expect(turnPose('lever', 0, false).organ).toBeCloseTo(-Math.PI / 2);
    expect(turnPose('lever', 10, false).organ).toBeCloseTo(0);
  });
});

describe('reachVerdict', () => {
  it('signale un organe hors de portée', () => {
    const verdict = reachVerdict(8);
    expect(verdict.level).toBe('attention');
    expect(verdict.messages[0]).toContain('2,44 m');
    expect(verdict.messages[0]).toContain('échelle');
  });
  it('accepte un organe à hauteur de main', () => {
    const verdict = reachVerdict(3.5);
    expect(verdict.level).toBe('ok');
    expect(verdict.crouch).toBe(false);
  });
  it('fait accroupir et relève la hauteur libre', () => {
    const verdict = reachVerdict(2, { headroom: 5, approachBlocked: true });
    expect(verdict.crouch).toBe(true);
    expect(verdict.level).toBe('attention');
    expect(verdict.messages).toHaveLength(3);
  });
});
