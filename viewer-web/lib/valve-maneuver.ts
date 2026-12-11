import * as THREE from 'three';
import type { MaintenanceSheet } from './maintenance-sheet';

// Geste de manœuvre illustratif d'une vanne par le personnage de visite.
// Unités : pieds, comme la scène. Rien ici ne lit une notice constructeur :
// l'organe (volant ou levier) est représenté par une forme simplifiée placée
// selon une hypothèse explicite (tige verticale sur réseau horizontal).

export const METRES_PER_FOOT = .3048;
const UP = new THREE.Vector3(0, 1, 0);

export type ValveGestureKind = 'wheel' | 'lever' | 'chain';
export type VerdictLevel = 'ok' | 'attention' | 'bloque';
export type ManeuverVerdict = { level: VerdictLevel; messages: string[]; crouch: boolean };

const QUARTER_TURN = /papillon|butterfly|boisseau|sph[eé]rique|\bball\b|\bboule\b|quart de tour|1\/4 de tour/i;

/** Vanne quart de tour (levier) ou à volant, d'après le nom, le type et la catégorie. */
export function valveGestureKind(...labels: (string | null | undefined)[]): ValveGestureKind {
  return QUARTER_TURN.test(labels.filter(Boolean).join(' ')) ? 'lever' : 'wheel';
}

export type ValveProxyPlan = {
  kind: ValveGestureKind;
  /** Centre du volant ou pivot du levier. */
  center: THREE.Vector3;
  /** Axe de la tige (normale du volant). */
  normal: THREE.Vector3;
  /** Rayon du volant ou longueur du levier. */
  size: number;
  /** Axe de la canalisation. */
  pipeAxis: THREE.Vector3;
  /** Direction horizontale de la vanne vers l'opérateur. */
  approach: THREE.Vector3;
  /** Poste de manœuvre (x, z) ; y = hauteur du centre, le sol est cherché ensuite. */
  stand: THREE.Vector3;
  /** Tige supposée : vrai tant qu'aucune fiche maintenance ne la précise. */
  stemAssumed: boolean;
  /** Fermeture en sens horaire, vu face à l'organe (normale vers l'opérateur). */
  closingClockwise: boolean;
  /** Volant à chaîne : sol du poste, fixé une fois le poste trouvé (bas de la boucle, prises). */
  chainFoot?: number;
};

const extentAlong = (size: THREE.Vector3, direction: THREE.Vector3) =>
  Math.abs(size.x * direction.x) + Math.abs(size.y * direction.y) + Math.abs(size.z * direction.z);

/**
 * Place l'organe de manœuvre simplifié et le poste de l'opérateur pour une
 * direction d'approche horizontale donnée.
 */
export function planValveProxy(valveCenter: THREE.Vector3, pipeAxis: THREE.Vector3, bounds: THREE.Box3 | null,
  approach: THREE.Vector3, kind: ValveGestureKind): ValveProxyPlan {
  const axis = pipeAxis.clone().normalize();
  const towards = approach.clone().setY(0).normalize();
  const size = bounds && !bounds.isEmpty() ? bounds.getSize(new THREE.Vector3()) : new THREE.Vector3(1, 1, 1);
  const length = THREE.MathUtils.clamp(extentAlong(size, axis), .4, 4);
  const organ = kind === 'lever' ? THREE.MathUtils.clamp(.9 * length, .6, 1.4) : THREE.MathUtils.clamp(.4 * length, .25, .9);
  const verticalPipe = Math.abs(axis.y) > .7;
  if (!verticalPipe) {
    // Réseau horizontal : tige verticale, organe au-dessus du corps de vanne.
    const top = bounds && !bounds.isEmpty() && size.y < 4 ? bounds.max.y : valveCenter.y + .4;
    const center = new THREE.Vector3(valveCenter.x, Math.max(valveCenter.y + .3, top + .04), valveCenter.z);
    const reach = kind === 'lever' ? organ * .55 + 1.05 : organ + 1.05;
    return { kind, center, normal: UP.clone(), size: organ, pipeAxis: axis, approach: towards,
      stand: center.clone().addScaledVector(towards, reach), stemAssumed: true, closingClockwise: true };
  }
  // Colonne verticale : tige horizontale, tournée vers l'opérateur.
  const half = extentAlong(size, towards) / 2;
  const center = valveCenter.clone().addScaledVector(towards, Math.min(half, 1.5) + .12);
  return { kind, center, normal: towards.clone(), size: organ, pipeAxis: axis, approach: towards,
    stand: center.clone().addScaledVector(towards, 1.45), stemAssumed: true, closingClockwise: true };
}

const FACE_TOLERANCE = Math.cos(THREE.MathUtils.degToRad(50));

/**
 * Organe placé d'après la fiche maintenance : centre, axe de tige, taille et
 * sens de fermeture viennent de Revit. La normale est orientée vers
 * l'extérieur du corps de vanne (la face que voit l'opérateur). Une tige
 * horizontale n'accepte que les approches à moins de 50° de la face du volant :
 * null sinon. `back` éloigne le poste de l'organe (pieds dégagés d'un massif).
 */
export function planFromSheet(sheet: MaintenanceSheet, valveCenter: THREE.Vector3, pipeAxis: THREE.Vector3,
  approach: THREE.Vector3, back = 0): ValveProxyPlan | null {
  if (!sheet.organ || !sheet.axis) return null;
  const normal = new THREE.Vector3(...sheet.axis).normalize();
  // Une chaîne pend d'un volant vertical ; sur une tige verticale, le volant se tourne à la main.
  const kind: ValveGestureKind = sheet.gesture === 'lever' ? 'lever' : sheet.gesture === 'chain' && Math.abs(normal.y) <= .7 ? 'chain' : 'wheel';
  const center = new THREE.Vector3(...sheet.organ);
  const towards = approach.clone().setY(0).normalize();
  const outward = center.clone().sub(valveCenter).dot(normal);
  const size = THREE.MathUtils.clamp(sheet.size ?? (kind === 'lever' ? .9 : .55), .15, 3);
  const vertical = Math.abs(normal.y) > .7;
  if (Math.abs(outward) > .05) { if (outward < 0) normal.negate(); }
  else if (vertical ? normal.y < 0 : normal.dot(towards) < 0) normal.negate();
  const axis = pipeAxis.clone().normalize();
  const base = { kind, center, normal, size, pipeAxis: axis, stemAssumed: false, closingClockwise: sheet.closingClockwise };
  if (vertical) {
    const reach = kind === 'lever' ? size * .55 + 1.05 : size + 1.05;
    return { ...base, approach: towards, stand: center.clone().addScaledVector(towards, reach + back) };
  }
  const face = normal.clone().setY(0).normalize();
  if (face.dot(towards) < FACE_TOLERANCE) return null;
  // Face au volant ou de biais (comme le poste à -45° proposé dans Revit).
  return { ...base, approach: towards, stand: center.clone().addScaledVector(towards, 1.45 + back) };
}

/**
 * Face horizontale d'un organe à tige horizontale situé par la fiche, orientée
 * vers l'extérieur du corps de vanne. null si la tige est verticale ou si
 * l'organe est centré sur la vanne (face indéterminée).
 */
export function sheetFace(sheet: MaintenanceSheet, valveCenter: THREE.Vector3) {
  if (!sheet.organ || !sheet.axis) return null;
  const normal = new THREE.Vector3(...sheet.axis).normalize();
  if (Math.abs(normal.y) > .7) return null;
  const outward = new THREE.Vector3(...sheet.organ).sub(valveCenter).dot(normal);
  if (Math.abs(outward) <= .05) return null;
  return (outward < 0 ? normal.negate() : normal).setY(0).normalize();
}

/** Repère dans le plan de l'organe : `a` vers l'opérateur (ou le haut), `b` = normale × a. */
function organBasis(plan: ValveProxyPlan) {
  const a = plan.approach.clone().addScaledVector(plan.normal, -plan.approach.dot(plan.normal));
  if (a.lengthSq() < .04) a.copy(UP).addScaledVector(plan.normal, -UP.dot(plan.normal));
  a.normalize();
  return { a, b: new THREE.Vector3().crossVectors(plan.normal, a).normalize() };
}

/** Direction du levier en position ouverte : parallèle à la canalisation. */
export function leverRestDirection(plan: ValveProxyPlan) {
  const x = plan.pipeAxis.clone().addScaledVector(plan.normal, -plan.pipeAxis.dot(plan.normal));
  return x.lengthSq() < .04 ? organBasis(plan).b : x.normalize();
}

const GRIP = THREE.MathUtils.degToRad(60);

/**
 * Points de prise des mains. `spin` est la rotation (rad) autour de la tige ;
 * `operatorRight` sert à attribuer chaque prise à la bonne main.
 */
export function handTargets(plan: ValveProxyPlan, spin: number, operatorRight: THREE.Vector3) {
  const turn = new THREE.Quaternion().setFromAxisAngle(plan.normal, spin);
  if (plan.kind === 'lever') {
    const end = leverRestDirection(plan).applyQuaternion(turn).multiplyScalar(plan.size * .92).add(plan.center);
    return { left: null as THREE.Vector3 | null, right: end };
  }
  const { a, b } = organBasis(plan);
  const grip = (angle: number) => a.clone().multiplyScalar(Math.cos(angle)).addScaledVector(b, Math.sin(angle))
    .applyQuaternion(turn).multiplyScalar(plan.size).add(plan.center);
  const first = grip(GRIP), second = grip(-GRIP);
  const firstIsRight = first.clone().sub(plan.center).dot(operatorRight) >= second.clone().sub(plan.center).dot(operatorRight);
  return firstIsRight ? { left: second as THREE.Vector3 | null, right: first } : { left: first as THREE.Vector3 | null, right: second };
}

const smooth = (value: number) => { const t = THREE.MathUtils.clamp(value, 0, 1); return t * t * (3 - 2 * t); };

export const WHEEL_STROKES = 3, WHEEL_STROKE_SECONDS = 1, WHEEL_SWEEP = THREE.MathUtils.degToRad(75);
export const LEVER_SECONDS = 1.4;
export const LEVER_CLOSED_ANGLE = -Math.PI / 2;

/** Angle du levier fermé : quart de tour dans le sens de fermeture. */
export const closedLeverAngle = (clockwise = true) => clockwise ? LEVER_CLOSED_ANGLE : -LEVER_CLOSED_ANGLE;

/** Durée de la phase de rotation. */
export function turnDuration(kind: ValveGestureKind) {
  return kind === 'lever' ? LEVER_SECONDS : WHEEL_STROKES * WHEEL_STROKE_SECONDS;
}

/**
 * Volant : main sur main. Les prises suivent la couronne pendant 72 % de chaque
 * course, puis reviennent en position pendant que le volant reste immobile.
 * Par défaut, fermer = sens horaire vu depuis l'opérateur (rotation négative
 * autour de la tige) ; la fiche maintenance peut indiquer l'inverse.
 * Levier : quart de tour, parallèle à la conduite = ouvert.
 */
export function turnPose(kind: ValveGestureKind, seconds: number, closing: boolean, clockwise = true) {
  if (kind === 'lever') {
    const progress = smooth(seconds / LEVER_SECONDS);
    const shut = closedLeverAngle(clockwise);
    const from = closing ? 0 : shut, to = closing ? shut : 0;
    const angle = from + (to - from) * progress;
    return { organ: angle, hands: angle, done: seconds >= LEVER_SECONDS };
  }
  const sign = closing === clockwise ? -1 : 1;
  const total = WHEEL_STROKES * WHEEL_STROKE_SECONDS;
  const clamped = Math.min(seconds, total - 1e-6);
  const stroke = Math.floor(clamped / WHEEL_STROKE_SECONDS);
  const u = clamped / WHEEL_STROKE_SECONDS - stroke;
  const gripped = smooth(u / .72);
  const organ = sign * WHEEL_SWEEP * (stroke + gripped);
  const hands = sign * WHEEL_SWEEP * (u < .72 ? gripped : 1 - smooth((u - .72) / .28));
  return { organ: seconds >= total ? sign * WHEEL_SWEEP * WHEEL_STROKES : organ, hands: seconds >= total ? 0 : hands, done: seconds >= total };
}

/** Volant à chaîne : brin tiré, hauteurs de prise et bas de la boucle (pieds, repère scène). */
export function chainLayout(plan: ValveProxyPlan, closing: boolean) {
  const sign = closing === plan.closingClockwise ? -1 : 1;
  // Une rotation positive autour de la normale fait descendre le côté +b (normale × haut).
  const side = new THREE.Vector3().crossVectors(plan.normal, UP).normalize();
  const strand = plan.center.clone().addScaledVector(side, sign * plan.size);
  const foot = plan.chainFoot ?? plan.center.y - 6;
  const high = Math.min(plan.center.y - plan.size, foot + 5.6);
  const low = Math.min(Math.max(foot + 3.4, high - 2.2), high - .6);
  return { sign, side, strand, high, low, bottom: Math.min(foot + 2.6, low - .4) };
}

/**
 * Volant à chaîne : main sur main sur le brin qui descend dans le sens de
 * fermeture. Chaque main tire de la prise haute à la prise basse pendant que
 * l'autre remonte ; le volant tourne de la longueur tirée.
 */
export function chainPose(plan: ValveProxyPlan, seconds: number, closing: boolean) {
  const { sign, strand, high, low } = chainLayout(plan, closing);
  const total = WHEEL_STROKES * WHEEL_STROKE_SECONDS, stroke = high - low;
  const clamped = Math.min(Math.max(seconds, 0), total - 1e-6);
  const index = Math.floor(clamped / WHEEL_STROKE_SECONDS);
  const u = clamped / WHEEL_STROKE_SECONDS - index;
  const pulled = smooth(u / .8), returned = smooth(u);
  const at = (y: number) => strand.clone().setY(y);
  const pulling = at(high - stroke * pulled), rising = at(low + stroke * returned);
  const done = seconds >= total;
  const organ = sign * stroke / plan.size * (done ? WHEEL_STROKES : index + pulled);
  const rightPulls = index % 2 === 0;
  return { organ, left: rightPulls ? rising : pulling, right: rightPulls ? pulling : rising, focus: at((high + low) / 2), done };
}

const metres = (feet: number) => `${(feet * METRES_PER_FOOT).toFixed(2).replace('.', ',')} m`;

/**
 * Contrôle d'accessibilité du poste de manœuvre : hauteur de l'organe,
 * hauteur libre et approche. Valeurs indicatives, à confirmer.
 */
export function reachVerdict(organHeight: number, notes: { headroom?: number | null; approachBlocked?: boolean } = {}): ManeuverVerdict {
  const messages: string[] = [];
  let level: VerdictLevel = 'ok';
  const crouch = organHeight < 2.6;
  if (organHeight > 6.6) { level = 'attention'; messages.push(`Organe à ${metres(organHeight)} du sol : hors de portée debout, prévoir une plateforme ou une échelle.`); }
  else if (organHeight < 1.3) { level = 'attention'; messages.push(`Organe à ${metres(organHeight)} du sol : très bas, manœuvre à genoux.`); }
  else if (crouch) messages.push(`Organe à ${metres(organHeight)} du sol : manœuvre accroupie.`);
  else messages.push(`Organe à ${metres(organHeight)} du sol : accessible debout.`);
  if (notes.headroom != null && notes.headroom < 5.9) { level = 'attention'; messages.push(`Hauteur libre de ${metres(notes.headroom)} seulement au poste de manœuvre.`); }
  if (notes.approachBlocked) { level = 'attention'; messages.push('Approche bloquée par un obstacle : le poste de manœuvre a été atteint directement.'); }
  return { level, messages, crouch };
}

/** Volant à chaîne : la portée se juge à la prise sur la chaîne, pas à la hauteur du volant. */
export function chainVerdict(organHeight: number, notes: { headroom?: number | null; approachBlocked?: boolean } = {}): ManeuverVerdict {
  const verdict = reachVerdict(Math.min(organHeight, 5.6), notes);
  if (organHeight > 5.6) verdict.messages[0] = `Volant à ${metres(organHeight)} du sol, manœuvré par la chaîne depuis le sol.`;
  return verdict;
}
