import * as THREE from 'three';
import type { MaintenanceSheet } from './maintenance-sheet';
import { METRES_PER_FOOT, reachVerdict, type ManeuverVerdict, type ValveProxyPlan } from './valve-maneuver';

// Dépose d'une cartouche de filtre (ou d'un servomoteur) par le personnage,
// avec contrôle de l'espace de retrait. Unités : pieds, repère de la scène.
// Sans fiche maintenance, la pièce et sa course sont supposées (panier retiré
// vers le bas sous un réseau horizontal) et le verdict le signale.

const UP = new THREE.Vector3(0, 1, 0);
const FILTER = /filtre|filter|tamis|strainer|pot [àa] boues?|d[ée]semboueur|panier/i;

export function looksLikeFilter(...labels: (string | null | undefined)[]) {
  return FILTER.test(labels.filter(Boolean).join(' '));
}

export type RemovalPlan = {
  /** Centre de la pièce en place. */
  start: THREE.Vector3;
  /** Direction de retrait, unitaire. */
  axis: THREE.Vector3;
  /** Direction de la largeur, perpendiculaire à l'axe. */
  xAxis: THREE.Vector3;
  /** Largeur, profondeur, longueur le long de l'axe. */
  size: THREE.Vector3;
  travel: number;
  /** Pièce et course supposées faute de fiche. */
  assumed: boolean;
  part: 'cartouche' | 'servomoteur';
};

export function removalFromSheet(sheet: MaintenanceSheet | null): RemovalPlan | null {
  if (!sheet?.removal || !sheet.axis || (sheet.gesture !== 'filter' && sheet.gesture !== 'actuator')) return null;
  const r = sheet.removal;
  return { start: new THREE.Vector3(...r.center), axis: new THREE.Vector3(...sheet.axis).normalize(), xAxis: new THREE.Vector3(...r.xAxis).normalize(),
    size: new THREE.Vector3(...r.size), travel: r.travel, assumed: false, part: sheet.gesture === 'actuator' ? 'servomoteur' : 'cartouche' };
}

const extentAlong = (size: THREE.Vector3, direction: THREE.Vector3) =>
  Math.abs(size.x * direction.x) + Math.abs(size.y * direction.y) + Math.abs(size.z * direction.z);

/**
 * Hypothèse sans fiche : réseau horizontal → panier retiré vers le bas ;
 * colonne verticale → retrait horizontal du côté `preferred`. La pièce
 * affleure la face de sortie du corps et sort entièrement (course = longueur + 5 cm).
 */
export function assumedRemoval(center: THREE.Vector3, pipeAxis: THREE.Vector3, bounds: THREE.Box3 | null, preferred: THREE.Vector3): RemovalPlan {
  const pipe = pipeAxis.clone().normalize();
  const body = bounds && !bounds.isEmpty() ? bounds.getSize(new THREE.Vector3()) : new THREE.Vector3(.8, .8, .8);
  const horizontalPipe = Math.abs(pipe.y) < .7;
  const axis = horizontalPipe ? new THREE.Vector3(0, -1, 0) : preferred.clone().setY(0).normalize();
  if (axis.lengthSq() < .5) axis.set(1, 0, 0);
  const xAxis = horizontalPipe ? pipe.clone().setY(0).normalize() : UP.clone().cross(axis).normalize();
  if (xAxis.lengthSq() < .5) xAxis.set(1, 0, 0);
  const depthAxis = new THREE.Vector3().crossVectors(axis, xAxis);
  const reach = extentAlong(body, axis);
  const length = THREE.MathUtils.clamp(.6 * reach, .25, 1.6);
  const width = THREE.MathUtils.clamp(.45 * Math.min(extentAlong(body, xAxis), extentAlong(body, depthAxis)), .12, .6);
  const start = center.clone().addScaledVector(axis, Math.max(0, reach / 2 - length / 2));
  return { start, axis, xAxis, size: new THREE.Vector3(width, width, length), travel: length + .16, assumed: true, part: 'cartouche' };
}

/** Centre de la face de sortie de la pièce, après un retrait `pulled`. */
export const leadingFace = (plan: RemovalPlan, pulled = 0) =>
  plan.start.clone().addScaledVector(plan.axis, pulled + plan.size.z / 2);

const depthOf = (plan: RemovalPlan) => new THREE.Vector3().crossVectors(plan.axis, plan.xAxis).normalize();

/**
 * Points de départ des rayons de contrôle : grille 3 × 3 sur la face de
 * sortie, coins légèrement rentrés. Chaque rayon parcourt la course.
 */
export function removalProbes(plan: RemovalPlan) {
  const face = leadingFace(plan), depth = depthOf(plan);
  const origins: THREE.Vector3[] = [];
  for (const u of [-.48, 0, .48]) for (const v of [-.48, 0, .48])
    origins.push(face.clone().addScaledVector(plan.xAxis, u * plan.size.x).addScaledVector(depth, v * plan.size.y));
  return origins;
}

/** Repère du pavé de la pièce (x = largeur, y = profondeur, z = axe de retrait). */
export const removalQuaternion = (plan: RemovalPlan) =>
  new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(plan.xAxis, depthOf(plan), plan.axis));

/**
 * Direction de référence des postes de dépose : sens de sortie de la pièce vu
 * de dessus, pour un résultat indépendant de la vue ; côté caméra seulement
 * quand la pièce sort à la verticale (tous les côtés se valent).
 */
export function removalBase(plan: RemovalPlan, fromCamera: THREE.Vector3) {
  const flat = plan.axis.clone().setY(0);
  return flat.length() > .3 ? flat.normalize() : fromCamera.clone().setY(0).normalize();
}

/** Rayon du corps de l'opérateur vu de dessus, en pieds. */
const BODY_RADIUS = .75;

/** Distance horizontale d'un point au segment [a, b]. */
function flatDistanceToSegment(point: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3) {
  const p = new THREE.Vector2(point.x, point.z), start = new THREE.Vector2(a.x, a.z), segment = new THREE.Vector2(b.x - a.x, b.z - a.z);
  const length = segment.lengthSq();
  const t = length < 1e-9 ? 0 : THREE.MathUtils.clamp(p.clone().sub(start).dot(segment) / length, 0, 1);
  return p.distanceTo(start.addScaledVector(segment, t));
}

/**
 * Poste de l'opérateur : à côté de la trajectoire, jamais dedans. Le corps
 * reste hors du volume balayé par la pièce, vu de dessus (une cartouche qui
 * sort en biais vers le bas laisse la place de se tenir de côté). Retourne un
 * plan compatible avec le contrôle de poste des vannes (`center` = prise).
 */
/**
 * Poste essayé pour une approche : à côté de la face de sortie, à portée de main,
 * reculé de `back` pieds quand la place manque tout près (massif, tuyauterie).
 */
export function removalStandPoint(plan: RemovalPlan, approach: THREE.Vector3, back = 0) {
  return leadingFace(plan).addScaledVector(approach.clone().setY(0).normalize(), Math.max(plan.size.x, plan.size.y) / 2 + 1.3 + back);
}

export function removalOperatorPlan(plan: RemovalPlan, approach: THREE.Vector3, pipeAxis: THREE.Vector3, back = 0): ValveProxyPlan | null {
  const towards = approach.clone().setY(0).normalize();
  const grip = leadingFace(plan);
  const half = Math.max(plan.size.x, plan.size.y) / 2;
  const stand = removalStandPoint(plan, approach, back);
  if (flatDistanceToSegment(stand, plan.start, leadingFace(plan, plan.travel)) < half + BODY_RADIUS) return null;
  return { kind: 'wheel', center: grip, normal: plan.axis.clone(), size: half, pipeAxis: pipeAxis.clone().normalize(), approach: towards,
    stand, stemAssumed: plan.assumed, closingClockwise: true };
}

export const PULL_SECONDS = 2.4;
const smooth = (value: number) => { const t = THREE.MathUtils.clamp(value, 0, 1); return t * t * (3 - 2 * t); };

/** Retrait atteint au temps `seconds` : la pièce s'arrête sur l'obstacle. */
export const pullDistance = (seconds: number, reachable: number) => reachable * smooth(seconds / PULL_SECONDS);

/** Prises des deux mains de part et d'autre de la pièce, près de sa face de sortie. */
export function removalHands(plan: RemovalPlan, pulled: number, operatorRight: THREE.Vector3) {
  const grip = leadingFace(plan, pulled).addScaledVector(plan.axis, -Math.min(plan.size.z * .3, .3));
  let side = operatorRight.clone().addScaledVector(plan.axis, -operatorRight.dot(plan.axis));
  if (side.lengthSq() < .04) side = plan.xAxis.clone();
  side.normalize();
  const half = (Math.abs(side.dot(plan.xAxis)) * plan.size.x + Math.abs(side.dot(depthOf(plan))) * plan.size.y) / 2 * .95;
  return { left: grip.clone().addScaledVector(side, -half), right: grip.clone().addScaledVector(side, half) };
}

const metres = (feet: number) => `${(feet * METRES_PER_FOOT).toFixed(2).replace('.', ',')} m`;
const millimetres = (feet: number) => `${Math.round(feet * METRES_PER_FOOT * 1000)}`;

/**
 * Verdict de dépose : espace libre sur la course, hauteur de la prise
 * (accroupi, hors de portée) et obstacles éventuels.
 */
export function removalVerdict(plan: RemovalPlan, free: number, blocker: string | null, gripHeight: number): ManeuverVerdict {
  const reach = reachVerdict(gripHeight);
  const piece = `${plan.part === 'servomoteur' ? 'servomoteur' : 'pièce'} ${millimetres(plan.size.x)} × ${millimetres(plan.size.y)} × ${millimetres(plan.size.z)} mm`;
  const messages: string[] = [];
  let level = reach.level;
  if (free + 1e-3 >= plan.travel) messages.push(`Espace de dépose libre sur ${metres(plan.travel)} de retrait (${piece}).`);
  else {
    level = 'attention';
    messages.push(`Retrait bloqué après ${metres(free)}${blocker ? ` par « ${blocker} »` : ''} : il manque ${metres(plan.travel - free)} pour sortir ${plan.part === 'servomoteur' ? 'le servomoteur' : 'la cartouche'} (${piece}).`);
  }
  messages.push(...reach.messages.map(message => message.replace(/^Organe/, 'Prise')));
  return { level, messages, crouch: reach.crouch };
}
