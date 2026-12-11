import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { assumedRemoval, leadingFace, looksLikeFilter, pullDistance, PULL_SECONDS, removalFromSheet, removalHands, removalOperatorPlan, removalProbes, removalVerdict } from './filter-removal';
import { readMaintenanceSheet } from './maintenance-sheet';

const sheetFilter = { version: 1, gesture: 'filter', organ: [0, 3, .4], axis: [0, 0, 1], source: 'manufacturer',
  removal: { center: [0, 3, .1], xAxis: [1, 0, .2], size: [.5, .4, .8], travel: 1.2 } };

describe('removalFromSheet', () => {
  it('reprend la pièce et la course de la fiche', () => {
    const plan = removalFromSheet(readMaintenanceSheet(sheetFilter))!;
    expect(plan.assumed).toBe(false);
    expect(plan.travel).toBeCloseTo(1.2);
    expect(plan.xAxis.dot(plan.axis)).toBeCloseTo(0);
    expect(leadingFace(plan).z).toBeCloseTo(.5);
    expect(removalFromSheet(readMaintenanceSheet({ ...sheetFilter, gesture: 'wheel' }))).toBeNull();
    expect(removalFromSheet(readMaintenanceSheet({ ...sheetFilter, removal: { ...sheetFilter.removal, size: [.5, 0, .8] } }))).toBeNull();
  });

  it('reconnaît un filtre par son nom', () => {
    expect(looksLikeFilter('Filtre à tamis DN 65')).toBe(true);
    expect(looksLikeFilter('Y-strainer')).toBe(true);
    expect(looksLikeFilter('Vanne à opercule')).toBe(false);
  });
});

describe('assumedRemoval', () => {
  it('retire le panier vers le bas sous un réseau horizontal', () => {
    const bounds = new THREE.Box3(new THREE.Vector3(-.4, 2.5, -.3), new THREE.Vector3(.4, 3.5, .3));
    const plan = assumedRemoval(new THREE.Vector3(0, 3, 0), new THREE.Vector3(1, 0, 0), bounds, new THREE.Vector3(0, 0, 1));
    expect(plan.assumed).toBe(true);
    expect(plan.axis.y).toBe(-1);
    // La pièce affleure le bas du corps et sort entièrement.
    expect(leadingFace(plan).y).toBeCloseTo(2.5);
    expect(plan.travel).toBeGreaterThan(plan.size.z);
  });

  it('retire horizontalement vers l’opérateur sur une colonne verticale', () => {
    const plan = assumedRemoval(new THREE.Vector3(0, 3, 0), new THREE.Vector3(0, 1, 0), null, new THREE.Vector3(1, .4, 0));
    expect(plan.axis.x).toBeCloseTo(1);
    expect(Math.abs(plan.xAxis.dot(plan.axis))).toBeLessThan(1e-9);
  });
});

describe('poste et gestes', () => {
  const plan = removalFromSheet(readMaintenanceSheet(sheetFilter))!;

  it('ne place jamais l’opérateur dans la trajectoire de retrait', () => {
    expect(removalOperatorPlan(plan, new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0))).toBeNull();
    const side = removalOperatorPlan(plan, new THREE.Vector3(1, 0, 0), new THREE.Vector3(1, 0, 0))!;
    expect(side.stand.x).toBeGreaterThan(1.3);
    expect(side.center.distanceTo(leadingFace(plan))).toBeCloseTo(0);
  });

  it('laisse se tenir de côté quand la cartouche sort en biais vers le bas', () => {
    // Filtre en Y sur colonne verticale : panier retiré à 45° vers le bas et vers −x.
    const down = Math.SQRT1_2;
    const yStrainer = removalFromSheet(readMaintenanceSheet({ version: 1, gesture: 'filter', organ: [-.58, 28.54, 0], axis: [-down, -down, 0],
      removal: { center: [0, 29.12, 0], xAxis: [0, 0, 1], size: [.82, .82, 1.64], travel: 2.3 } }))!;
    const pipe = new THREE.Vector3(0, 1, 0);
    expect(removalOperatorPlan(yStrainer, new THREE.Vector3(-1, 0, 0), pipe)).toBeNull();
    const aside = removalOperatorPlan(yStrainer, new THREE.Vector3(-down, 0, down), pipe)!;
    expect(aside).not.toBeNull();
    expect(aside.stand.z).toBeGreaterThan(1.15);
  });

  it('sonde toute la face de sortie et suit la pièce avec les deux mains', () => {
    const probes = removalProbes(plan);
    expect(probes).toHaveLength(9);
    expect(Math.max(...probes.map(p => p.x)) - Math.min(...probes.map(p => p.x))).toBeCloseTo(.48);
    expect(probes.every(p => Math.abs(p.z - .5) < 1e-9)).toBe(true);
    const hands = removalHands(plan, .6, new THREE.Vector3(1, 0, 0));
    expect(hands.right.x - hands.left.x).toBeCloseTo(.475);
    expect(hands.left.z).toBeCloseTo(.5 + .6 - .24);
    expect(pullDistance(PULL_SECONDS, .7)).toBeCloseTo(.7);
    expect(pullDistance(0, .7)).toBe(0);
  });

  it('signale l’obstacle et la longueur manquante', () => {
    const blocked = removalVerdict(plan, .45, 'Mur', 1.1);
    expect(blocked.level).toBe('attention');
    expect(blocked.messages[0]).toBe('Retrait bloqué après 0,14 m par « Mur » : il manque 0,23 m pour sortir la cartouche (pièce 152 × 122 × 244 mm).');
    expect(blocked.crouch).toBe(true);
    expect(blocked.messages[1]).toMatch(/^Prise à 0,34 m du sol/);
    const free = removalVerdict(plan, 1.2, null, 3.5);
    expect(free.level).toBe('ok');
    expect(free.messages[0]).toBe('Espace de dépose libre sur 0,37 m de retrait (pièce 152 × 122 × 244 mm).');
  });
});
