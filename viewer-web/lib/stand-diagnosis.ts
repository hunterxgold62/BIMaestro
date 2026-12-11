/**
 * Pourquoi une manœuvre ou une dépose est impossible, en une phrase : ce qui entre dans la
 * zone de dégagement (place du technicien, de ses bras, passage de la pièce) ou, à défaut,
 * la raison qui a écarté le plus de postes.
 */
export type StandRejectionReason =
  /** Le corps se tiendrait dans le passage de la pièce déposée. */
  | 'trajet'
  /** Aucun sol praticable sous le poste (sol absent, masqué ou hors maquette). */
  | 'sol'
  /** Un massif ou un équipement occupe le sol à cet endroit. */
  | 'occupe'
  /** Le seul sol trouvé est plus haut que l'organe. */
  | 'sol-haut'
  /** Jambes ou torse contre un élément. */
  | 'corps'
  /** Poste à l'intérieur d'un volume (mur, poteau, massif). */
  | 'dans-volume';

export type StandRejection = { reason: StandRejectionReason; obstacle?: string | null };

/** Partie de la zone de dégagement : place debout, espace des bras, passage de la pièce. */
export type ClearanceZoneKind = 'technicien' | 'bras' | 'piece' | 'epaules';

/** Élément qui entre dans la zone de dégagement, de `depth` centimètres au plus. */
export type ClearanceIntrusion = { name: string | null; zone: ClearanceZoneKind; depth: number };

const ZONE_LABELS: Record<ClearanceZoneKind, string> = {
  technicien: 'la place du technicien',
  bras: 'l’espace de ses bras',
  piece: 'le passage de la pièce',
  epaules: 'la place des épaules et de la tête',
};

/** Avertissement quand le poste retenu fait toucher épaule ou casque : possible, mais inconfortable. */
export function upperBodyWarning(names: readonly (string | null)[]): string {
  const named = [...new Set(names.filter((name): name is string => !!name))].slice(0, 2);
  const what = named.length ? named.map(name => `« ${name} »`).join(' et ') : 'un élément';
  return `Épaule ou casque contre ${what} (en rouge) : intervention possible mais inconfortable pour le technicien.`;
}

/** Arrondi à 5 cm, au moins 5 cm : la maquette n'est pas plus précise. */
export const roundedCentimetres = (centimetres: number) => Math.max(5, Math.ceil(centimetres / 5) * 5);

const quoted = (name: string | null) => name ? `« ${name} »` : 'un élément';

/**
 * Phrase de diagnostic : les deux éléments les plus gênants (déjà triés), la zone où entre le
 * premier et de combien. Null s'il n'y a rien dans la zone.
 */
export function clearanceMessage(intrusions: readonly ClearanceIntrusion[], removal: boolean): string | null {
  if (!intrusions.length) return null;
  const [first, second] = intrusions;
  const action = removal ? 'impossible de sortir la pièce' : 'impossible de manœuvrer';
  const who = second && second.name !== first.name ? `${quoted(first.name)} et ${quoted(second.name)} entrent` : `${quoted(first.name)} entre`;
  return `${who} dans la zone de dégagement (en rouge), jusqu’à ${roundedCentimetres(first.depth)} cm dans ${ZONE_LABELS[first.zone]} : ${action}.`;
}

/** Phrase de la raison la plus fréquente, quand aucun poste n'a pu être mesuré. */
export function mainRejection(rejections: readonly StandRejection[], removal: boolean): string | null {
  if (!rejections.length) return null;
  const count = new Map<StandRejectionReason, number>();
  for (const { reason } of rejections) count.set(reason, (count.get(reason) ?? 0) + 1);
  const [reason] = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
  const obstacle = rejections.find(item => item.reason === reason && item.obstacle)?.obstacle ?? null;
  switch (reason) {
    case 'sol': return 'Aucun sol publié pour placer le technicien : le lot des sols est peut-être masqué ou absent de la publication.';
    case 'sol-haut': return 'Le seul sol trouvé est plus haut que l’organe : le technicien ne peut pas s’y placer.';
    case 'occupe': return `Le sol autour est occupé par ${obstacle ? `« ${obstacle} »` : 'un massif ou un équipement'} : pas de place pour le technicien.`;
    case 'trajet': return removal ? 'La course de retrait occupe toute la place devant la pièce : vérifiez sa longueur et son sens dans la fiche maintenance.' : null;
    default: return `${obstacle ? `« ${obstacle} »` : 'Un obstacle'} occupe la place du technicien.`;
  }
}
