// Fiche maintenance saisie dans Revit (Maintenance MEP) et publiée avec la
// maquette dans properties.json. Les coordonnées sont déjà dans le repère du
// site (pieds, y vers le haut). Une fiche absente ou invalide est ignorée :
// le geste reste alors illustratif.

export type MaintenanceGesture = 'lever' | 'wheel' | 'chain' | 'actuator' | 'filter';
/** `detected` : fiche produite à la publication par la détection automatique de Revit, non vérifiée. */
export type MaintenanceSource = 'assumed' | 'manufacturer' | 'measured' | 'detected';
type Triple = [number, number, number];

export type MaintenanceSheet = {
  gesture: MaintenanceGesture;
  /** Centre du volant, pivot du levier ou point de dépose. */
  organ: Triple | null;
  /** Axe de la tige, ou direction de dépose pour un filtre ou un servomoteur. */
  axis: Triple | null;
  /** Rayon du volant ou longueur du levier, en pieds. */
  size: number | null;
  /** Tours pour fermer. */
  turns: number | null;
  /** Fermeture en sens horaire, vu face à l'organe. */
  closingClockwise: boolean;
  source: MaintenanceSource;
  interval: string;
  notes: string;
  updated: string;
  /** Dépose (filtre, servomoteur) : pièce en place et course de retrait le long de `axis`. */
  removal: SheetRemoval | null;
};

export type SheetRemoval = {
  /** Centre de la pièce en place. */
  center: Triple;
  /** Direction de la largeur, perpendiculaire à l'axe de retrait. */
  xAxis: Triple;
  /** Largeur, profondeur, longueur le long de l'axe (pieds). */
  size: Triple;
  /** Course de retrait (pieds). */
  travel: number;
};

const GESTURES: readonly MaintenanceGesture[] = ['lever', 'wheel', 'chain', 'actuator', 'filter'];
const SOURCES: readonly MaintenanceSource[] = ['assumed', 'manufacturer', 'measured', 'detected'];
const MAX_TEXT = 1000;

const triple = (value: unknown): Triple | null =>
  Array.isArray(value) && value.length === 3 && value.every(v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e6)
    ? [value[0], value[1], value[2]] : null;
const text = (value: unknown, max = MAX_TEXT) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const positive = (value: unknown, max: number) => typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= max ? value : null;

export function readMaintenanceSheet(value: unknown): MaintenanceSheet | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (raw.version !== 1 || !GESTURES.includes(raw.gesture as MaintenanceGesture)) return null;
  let organ = triple(raw.organ), axis = triple(raw.axis);
  if (axis) {
    const length = Math.hypot(...axis);
    axis = length > 1e-6 ? [axis[0] / length, axis[1] / length, axis[2] / length] : null;
  }
  if (!organ || !axis) organ = axis = null;
  const removal = readRemoval(raw.removal, axis);
  return {
    gesture: raw.gesture as MaintenanceGesture,
    organ, axis,
    size: positive(raw.size, 20),
    turns: positive(raw.turns, 200),
    closingClockwise: raw.closing !== 'ccw',
    source: SOURCES.includes(raw.source as MaintenanceSource) ? raw.source as MaintenanceSource : 'assumed',
    interval: text(raw.interval),
    notes: text(raw.notes),
    updated: /^\d{4}-\d{2}-\d{2}$/.test(text(raw.updated, 10)) ? text(raw.updated, 10) : '',
    removal,
  };
}

function readRemoval(value: unknown, axis: Triple | null): SheetRemoval | null {
  if (!axis || !value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const center = triple(raw.center), x = triple(raw.xAxis), size = triple(raw.size);
  const travel = typeof raw.travel === 'number' && Number.isFinite(raw.travel) && raw.travel >= 0 && raw.travel <= 70 ? raw.travel : null;
  if (!center || !x || !size || travel === null || size.some(v => v <= 0 || v > 70)) return null;
  // Largeur rendue perpendiculaire à l'axe de retrait.
  const along = x[0] * axis[0] + x[1] * axis[1] + x[2] * axis[2];
  const w: Triple = [x[0] - along * axis[0], x[1] - along * axis[1], x[2] - along * axis[2]];
  const length = Math.hypot(...w);
  if (length < .5) return null;
  return { center, xAxis: [w[0] / length, w[1] / length, w[2] / length], size, travel };
}

/** La fiche situe un organe que le personnage peut manœuvrer. */
export const sheetLocatesOrgan = (sheet: MaintenanceSheet | null): sheet is MaintenanceSheet & { organ: Triple; axis: Triple } =>
  !!sheet && !!sheet.organ && !!sheet.axis && (sheet.gesture === 'lever' || sheet.gesture === 'wheel' || sheet.gesture === 'chain');

export const GESTURE_LABELS: Record<MaintenanceGesture, string> = {
  lever: 'Levier quart de tour', wheel: 'Volant', chain: 'Volant à chaîne', actuator: 'Dépose du servomoteur', filter: 'Dépose de la cartouche',
};
export const SOURCE_LABELS: Record<MaintenanceSource, string> = {
  assumed: 'Cotes supposées, à confirmer', manufacturer: 'Cotes de la notice constructeur', measured: 'Cotes mesurées dans la famille',
  detected: 'Cotes détectées automatiquement, non vérifiées',
};

/** Fiche issue de la détection automatique à la publication, et non saisie dans Revit. */
export const sheetDetected = (sheet: MaintenanceSheet | null | undefined) => sheet?.source === 'detected';
/** « d’après la fiche maintenance » ou « d’après la détection automatique ». */
export const sheetOrigin = (sheet: MaintenanceSheet | null | undefined) =>
  sheetDetected(sheet) ? 'd’après la détection automatique' : 'd’après la fiche maintenance';

const decimal = (value: number) => value.toLocaleString('fr-FR', { maximumFractionDigits: 2 });

/** « 4,5 tours, sens horaire », « Quart de tour, sens antihoraire »… */
export function closingLabel(sheet: MaintenanceSheet) {
  const direction = sheet.closingClockwise ? 'sens horaire' : 'sens antihoraire';
  if (sheet.gesture === 'lever') return `Quart de tour, ${direction}`;
  if (sheet.gesture === 'actuator' || sheet.gesture === 'filter') return null;
  return sheet.turns ? `${decimal(sheet.turns)} tour${sheet.turns > 1 ? 's' : ''}, ${direction}` : `Nombre de tours non renseigné, ${direction}`;
}

/** « 0,37 m · pièce 152 × 122 × 244 mm », ou null hors dépose. */
export function removalLabel(sheet: MaintenanceSheet) {
  const r = sheet.removal;
  if (!r) return null;
  const mm = (feet: number) => Math.round(feet * 304.8);
  return `${(r.travel * .3048).toFixed(2).replace('.', ',')} m · pièce ${mm(r.size[0])} × ${mm(r.size[1])} × ${mm(r.size[2])} mm`;
}

export function formatSheetDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : '';
}
