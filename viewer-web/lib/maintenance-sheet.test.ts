import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { closingLabel, readMaintenanceSheet, sheetDetected, sheetLocatesOrgan, sheetOrigin } from './maintenance-sheet';
import { chainLayout, chainPose, chainVerdict, closedLeverAngle, handTargets, planFromSheet, sheetFace, turnPose, WHEEL_STROKES } from './valve-maneuver';

const published = { version: 1, gesture: 'wheel', organ: [2, 4.5, -1], axis: [0, 0, 2], size: .6, turns: 4.5, closing: 'ccw',
  source: 'manufacturer', interval: '  Tous les 6 mois ', notes: 'Purger avant', updated: '2026-12-10' };

describe('readMaintenanceSheet', () => {
  it('lit la fiche publiée et normalise l’axe', () => {
    const sheet = readMaintenanceSheet(published)!;
    expect(sheet.axis).toEqual([0, 0, 1]);
    expect(sheet.closingClockwise).toBe(false);
    expect(sheet.interval).toBe('Tous les 6 mois');
    expect(sheetLocatesOrgan(sheet)).toBe(true);
    expect(closingLabel(sheet)).toBe('4,5 tours, sens antihoraire');
  });

  it('ignore une fiche inconnue ou incohérente', () => {
    for (const value of [null, 'x', [], { ...published, version: 2 }, { ...published, gesture: 'drill' }])
      expect(readMaintenanceSheet(value)).toBeNull();
    const noAxis = readMaintenanceSheet({ ...published, axis: [0, 0, 0] })!;
    expect(noAxis.organ).toBeNull();
    expect(sheetLocatesOrgan(noAxis)).toBe(false);
    const odd = readMaintenanceSheet({ ...published, turns: -3, size: Infinity, source: 'guess', updated: '10/12/2026', notes: 'x'.repeat(5000) })!;
    expect(odd).toMatchObject({ turns: null, size: null, source: 'assumed', updated: '' });
    expect(odd.notes).toHaveLength(1000);
    expect(sheetLocatesOrgan(readMaintenanceSheet({ ...published, gesture: 'filter' }))).toBe(false);
  });
});

describe('fiche détectée à la publication', () => {
  it('accepte la source detected et la signale', () => {
    const sheet = readMaintenanceSheet({ version: 1, gesture: 'lever', organ: [1, 2, 3], axis: [0, 1, 0], size: .5, turns: .25, source: 'detected' })!;
    expect(sheet.source).toBe('detected');
    expect(sheetLocatesOrgan(sheet)).toBe(true);
    expect(sheetDetected(sheet)).toBe(true);
    expect(sheetOrigin(sheet)).toBe('d’après la détection automatique');
    expect(sheetOrigin({ ...sheet, source: 'measured' })).toBe('d’après la fiche maintenance');
  });
});

describe('planFromSheet', () => {
  const pipe = new THREE.Vector3(1, 0, 0);
  const valve = new THREE.Vector3(2, 3.2, -1);

  it('place un volant à tige horizontale face à l’opérateur et refuse les approches de côté', () => {
    // Tige donnée vers l'arrière du corps : la normale est retournée vers l'extérieur.
    const sheet = readMaintenanceSheet({ ...published, organ: [2, 3.2, -.4], axis: [0, 0, -1] })!;
    const front = planFromSheet(sheet, valve, pipe, new THREE.Vector3(.3, 0, 1))!;
    expect(front.normal.z).toBeCloseTo(1);
    expect(front.approach.z).toBeGreaterThan(.9);
    expect(front.stand.z).toBeGreaterThan(front.center.z + 1);
    // Poste reculé : pieds dégagés d'un massif, même organe.
    const back = planFromSheet(sheet, valve, pipe, new THREE.Vector3(.3, 0, 1), .9)!;
    expect(back.stand.distanceTo(back.center)).toBeCloseTo(front.stand.distanceTo(front.center) + .9);
    expect(back.center.equals(front.center)).toBe(true);
    expect(front.stemAssumed).toBe(false);
    expect(front.size).toBeCloseTo(.6);
    expect(planFromSheet(sheet, valve, pipe, new THREE.Vector3(1, 0, 0))).toBeNull();
    // Face connue sans dépendre de la vue : vers l'extérieur du corps.
    expect(sheetFace(sheet, valve)!.z).toBeCloseTo(1);
    expect(sheetFace(readMaintenanceSheet({ ...published, organ: [2, 4, -1], axis: [0, 1, 0] })!, valve)).toBeNull();
  });

  it('garde toutes les approches pour une tige verticale', () => {
    const sheet = readMaintenanceSheet({ ...published, gesture: 'lever', organ: [2, 4, -1], axis: [0, -1, 0], size: null })!;
    const plan = planFromSheet(sheet, valve, pipe, new THREE.Vector3(-1, 0, 0))!;
    expect(plan.kind).toBe('lever');
    expect(plan.normal.y).toBeCloseTo(1);
    expect(plan.stand.x).toBeLessThan(plan.center.x);
    expect(plan.size).toBeCloseTo(.9);
  });

  it('fait tirer la chaîne depuis le sol pour un volant à chaîne en hauteur', () => {
    // Volant vertical à 2,4 m (7,9 pieds), face vers +z ; poste au sol à y = 0.
    const sheet = readMaintenanceSheet({ ...published, gesture: 'chain', organ: [2, 7.9, -.4], axis: [0, 0, 1], size: .5, closing: 'cw' })!;
    const plan = planFromSheet(sheet, new THREE.Vector3(2, 7.6, -1), pipe, new THREE.Vector3(0, 0, 1))!;
    expect(plan.kind).toBe('chain');
    plan.chainFoot = 0;
    const layout = chainLayout(plan, true);
    // Fermeture horaire vue de face : rotation négative, le brin -b (normale × haut) descend.
    expect(layout.sign).toBe(-1);
    expect(layout.strand.x).toBeCloseTo(2.5);
    expect(layout.high).toBeCloseTo(5.6);
    expect(layout.low).toBeCloseTo(3.4);
    expect(layout.bottom).toBeLessThan(layout.low);
    const start = chainPose(plan, 0, true), middle = chainPose(plan, .4, true), next = chainPose(plan, 1.4, true);
    expect(start.right.y).toBeCloseTo(5.6);
    expect(middle.right.y).toBeLessThan(start.right.y);
    expect(middle.left.y).toBeGreaterThan(start.left.y);
    // Les mains alternent : la gauche tire à la course suivante.
    expect(next.left.y).toBeLessThan(5.6);
    const end = chainPose(plan, 99, true);
    expect(end.done).toBe(true);
    expect(end.organ).toBeCloseTo(-(5.6 - 3.4) / .5 * WHEEL_STROKES);
    expect(chainPose(plan, 99, false).organ).toBeGreaterThan(0);
    const verdict = chainVerdict(7.9);
    expect(verdict.level).toBe('ok');
    expect(verdict.messages[0]).toContain('manœuvré par la chaîne');
    // Sur une tige verticale, la chaîne n'a pas de sens : volant tourné à la main.
    const flat = readMaintenanceSheet({ ...published, gesture: 'chain', organ: [2, 4, -1], axis: [0, 1, 0] })!;
    expect(planFromSheet(flat, valve, pipe, new THREE.Vector3(0, 0, 1))!.kind).toBe('wheel');
  });

  it('tourne dans le sens de fermeture de la fiche', () => {
    expect(turnPose('wheel', 99, true).organ).toBeLessThan(0);
    expect(turnPose('wheel', 99, true, false).organ).toBeGreaterThan(0);
    expect(turnPose('wheel', 99, false, false).organ).toBeLessThan(0);
    expect(turnPose('lever', 99, true, false).organ).toBeCloseTo(closedLeverAngle(false));
    expect(closedLeverAngle(false)).toBeCloseTo(Math.PI / 2);
    const sheet = readMaintenanceSheet({ ...published, organ: [2, 4.5, -1], axis: [0, 1, 0] })!;
    const plan = planFromSheet(sheet, valve, pipe, new THREE.Vector3(0, 0, 1))!;
    const grips = handTargets(plan, 0, new THREE.Vector3(1, 0, 0));
    expect(grips.left!.distanceTo(plan.center)).toBeCloseTo(.6);
    expect(grips.right!.x).toBeGreaterThan(grips.left!.x);
  });
});
