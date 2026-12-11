import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThirdPersonView } from './third-person-view';

/** Horloge simulée : 50 ms par lecture, toujours croissante, pour que les amortis convergent. */
let clock = 0;
beforeEach(() => { clock = 0; vi.spyOn(performance, 'now').mockImplementation(() => (clock += 50)); });

function settle(view: ThirdPersonView, foot: THREE.Vector3, frames = 60) {
  for (let k = 0; k < frames; k++) view.pose(foot, 0, 0, 0);
}

afterEach(() => vi.restoreAllMocks());

describe('personnage articulé', () => {
  const foot = new THREE.Vector3(0, 0, 0);

  it('pose la main droite sur une prise à portée', () => {
    const view = new ThirdPersonView();
    // Devant l'épaule droite (le personnage regarde vers -z), hauteur de poitrine.
    const target = new THREE.Vector3(.7, 4.1, -1.6);
    view.setHandTargets(null, target, 1);
    settle(view, foot);
    expect(view.gripPoint(1).distanceTo(target)).toBeLessThan(.1);
    view.dispose();
  });

  it('se penche pour atteindre une prise basse', () => {
    const target = new THREE.Vector3(.6, 2.3, -1.9);
    const upright = new ThirdPersonView();
    upright.setHandTargets(null, target, 1);
    settle(upright, foot);
    const leaning = new ThirdPersonView();
    leaning.setHandTargets(null, target, 1);
    leaning.setPosture(.7, target);
    settle(leaning, foot);
    const gapUpright = upright.gripPoint(1).distanceTo(target);
    const gapLeaning = leaning.gripPoint(1).distanceTo(target);
    expect(gapUpright).toBeGreaterThan(.3);
    expect(gapLeaning).toBeLessThan(gapUpright - .3);
    upright.dispose(); leaning.dispose();
  });

  it('tourne la tête vers le point regardé, dans les limites du cou', () => {
    const view = new ThirdPersonView();
    view.setPosture(0, new THREE.Vector3(-6, 5.4, -1));
    settle(view, foot);
    const neck = (view as unknown as { neck: THREE.Group }).neck;
    expect(neck.rotation.y).toBeGreaterThan(.8);
    expect(neck.rotation.y).toBeLessThanOrEqual(1.1 + 1e-6);
    view.setPosture(0, null);
    settle(view, foot);
    expect(Math.abs(neck.rotation.y)).toBeLessThan(.05);
    view.dispose();
  });

  it('referme les doigts seulement quand la main tient une prise', () => {
    const view = new ThirdPersonView();
    const fingers = (view as unknown as { fingers: THREE.Group[] }).fingers;
    settle(view, foot, 2);
    const open = Math.abs(fingers[1].rotation.z);
    view.setHandTargets(null, new THREE.Vector3(.7, 4.1, -1.6), 1);
    settle(view, foot, 2);
    expect(Math.abs(fingers[1].rotation.z)).toBeGreaterThan(open + 1);
    expect(Math.abs(fingers[0].rotation.z)).toBeCloseTo(open, 5);
    view.dispose();
  });
});
