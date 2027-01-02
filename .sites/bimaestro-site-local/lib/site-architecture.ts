import type { Bay, Survey } from './site-bays';
import { readSurvey, inset } from './site-bays';
import type { Target } from './site-street';
import type { Survey as Analysis, PanoramaWall } from './site-panorama-detect';

export type Level = 1 | 2 | 3 | 4;
export type Status =
  | 'lidar'
  | 'photogrammetry'
  | 'photograph'
  | 'map'
  | 'estimated'
  | 'unknown';
export type Category =
  | 'fenêtre'
  | 'porte'
  | 'vitrine'
  | 'enseigne'
  | 'corniche'
  | 'fronton'
  | 'balcon'
  | 'pilier'
  | 'appui'
  | 'encadrement'
  | 'garde-corps'
  | 'colonne'
  | 'volet'
  | 'soubassement'
  | 'moulure'
  | 'auvent'
  | 'arche'
  | 'archivolte'
  | 'passage';
export type Stereo = { depth: number; uncertainty: number; support: number };
export type Feature = Bay & {
  kind: Category;
  confidence: 'strong' | 'review' | 'manual';
  centerDiff?: number;
  stereo?: Stereo;
  monoDepth?: number;
  segmented?: boolean;
  railEvidence?: boolean;
  localPair?: boolean;
  projection?: number;
  confirmedExit?: boolean;
  support?: number;
  counts?: number[];
  hostWall?: PanoramaWall;
  // Procedural finish on an observed or estimated feature, independent of
  // the confidence in its position. Never implies a traversable opening.
  finish?: 'casement' | 'portal' | 'french' | 'ashlar' | 'pediment' | 'ironwork';
  courtDistance?: number;
  rise?: number;
  crest?: number[];
  archBand?: number;
  balusters?: number;
  // Observed diagonal rail members, horizontal fractions at top and bottom.
  braces?: [number,number][];
  rolling?: boolean;
  // Supplementary contour in a rectified stereo mosaic. It has not been
  // independently matched across both cameras and remains an estimate.
  imageContour?: boolean;
  divisions?: {vertical:number[];horizontal:number[]};
  // Additional evidence from the rectified strip. Applied only to the
  // estimated section. No image data is retained in the survey.
  repeatedBars?: Feature['divisions'];
  bandExtent?: {cx:number;width:number};
  // Retain original observations when displaying a regularised family.
  fittedFrom?: Pick<Bay,'cx'|'cy'|'width'|'height'> & {divisions?: Feature['divisions']};
  fittedTo?: Pick<Bay,'cx'|'cy'>;
};
export type Proof = {
  // An inference from two elevations, with no claim of a surveyed exit.
  estimatedAccess?: import('./site-facade-access').Access & {status:'estimated';method:'lidar-paired-ground'};
  reliefMode?: 'estimated';
  appearance?: {status:'estimated';material:string};
  photoWalls?: {wall:PanoramaWall;viewIds:string[];median:number|null;p90:number|null;matches:number;coverage:number|null}[];
  solidView?: boolean;
  automatic?:boolean;
  exitEvidence?:'paired-images';
  sectionStatus?: 'estimated';
  wall: PanoramaWall;
  method: 'Panoramax · deux vues redressées' | 'IGN LiDAR HD · automatique' | 'Gabarit du bâtiment · estimation' | 'CityJSON · ouvertures municipales';
  citySource?:{file:string; crs:string; title?:string; identifier?:string; date?:string; producer?:string; license?:string};
  courtCandidate?: {distance:number; court:number; offset:number};
  status: Status;
  sources: {
    id: string;
    author: string;
    date: string;
    updated: string;
    license: string;
    url: string;
  }[];
  median: number | null;
  p90: number | null;
  matches: number;
  anchored: boolean;
  coverage: number | null;
  elements: (Feature & { status: Status; depthStatus: Status })[];
};
export type Architecture = {
  proof: Proof;
  texture?: NonNullable<Analysis['texture']>;
};
export const maxWalls = 8;
export function isOpening(kind: Category) {
  return ['fenêtre', 'porte', 'vitrine'].includes(kind);
}
export function isPassage(kind: Category) {
  return kind === 'arche' || kind === 'passage';
}

// Authorised textures are session-only. Serialized surveys cannot supply an
// image URL, a camera or a trusted depth to the viewer.
// A worker can discard all pixels before returning geometry. The projection
// checks and image licences are still mandatory for this compact record.
export type PhotoRegistration = Pick<Analysis,'viewIds'|'status'|'median'|'matches'|'p90'> & {
  texture: Pick<NonNullable<Analysis['texture']>,'coverage'|'anchored'>;
};
export function makeSurvey(
  target: Target,
  data: Analysis | PhotoRegistration,
  features: Feature[],
  level: Level,
  solidView = false,
): Survey {
  const { buildingId, wall } = target;
  const { texture, matches, median, p90 } = data;
  if (
    level === 1 ||
    !texture ||
    data.status !== 'review' ||
    data.viewIds.length !== 2 ||
    data.viewIds[0] === data.viewIds[1] ||
    !Number.isFinite(texture.coverage) ||
    texture.coverage <= 0 ||
    texture.coverage > 1 ||
    features.length > 150
  )
    throw Error('Recalage ou couverture insuffisante.');
  const sources = data.viewIds.map((id) => {
    const v = target.views.find((c) => c.id === id);
    if (
      !v ||
      v.instance !== 'https://panoramax.ign.fr' ||
      v.license.toLowerCase() !== 'etalab-2.0' ||
      !v.author ||
      !v.date ||
      !v.updated
    )
      throw Error('Origine ou licence de la photographie non vérifiée.');
    return {
      id,
      author: v.author,
      date: v.date,
      updated: v.updated,
      license: v.license,
      url: v.instance + '/api/pictures/' + encodeURIComponent(id),
    };
  });
  const elements: Proof['elements'] = (level === 2 ? [] : features).map((f) => {
    const { stereo, ...rest } = f;
    if (
      ![f.cx, f.cy, f.height, f.width].every(Number.isFinite) ||
      f.width <= 0 ||
      f.height <= 0 ||
      Math.abs(f.cx) + f.width / 2 > wall.width / 2 + 1e-6 ||
      f.cy + f.height / 2 > wall.height + 1e-6 ||
      f.cy - f.height / 2 < -1e-6
    )
      throw Error('Contour hors façade.');
    if (f.balusters != null &&
        (!Number.isInteger(f.balusters)||f.balusters < 0||f.balusters > Math.min(60,Math.floor(f.width/.05))))
      throw Error('Vérifie le nombre de barreaux.');
    if(f.braces&&(f.kind!=='garde-corps'||f.braces.length>32||
        f.braces.some(([a,b])=>!(a>0&&a<1&&b>0&&b<1&&Math.abs(a-b)*f.width>=.1))))
      throw Error('Croisillons hors du garde-corps.');
    if(f.divisions)for(const parts of [f.divisions.vertical,f.divisions.horizontal]){
      const bars=f.kind==='garde-corps'&&parts===f.divisions.vertical;
      if(parts.length>(bars?60:12)||(bars&&parts.length!==f.balusters)||
          parts.some((n,i)=>!(n>0 && n<1 && (!i||n>parts[i-1]))))
        throw Error('Vérifie les divisions de la menuiserie.');
    }
    if(f.kind==='archivolte'&&
       !(f.archBand!=null&&f.archBand>=.05&&f.archBand<=.6&&
         f.rise!=null&&f.rise>=.2&&f.rise<=Math.min(f.height-.5,f.width/2+1e-6)&&
         Math.abs(f.cx)+f.width/2+f.archBand<=wall.width/2&&
         f.cy+f.height/2+f.archBand<=wall.height))
      throw Error('Contour extérieur de l’archivolte incomplet.');
    if (isPassage(f.kind)) {
      if(f.courtDistance!=null&&!(f.courtDistance>=1 && f.courtDistance<=80))
        throw Error('Distance jusqu’à la cour hors limites.');
      if(features.some(v=>isPassage(v.kind)&&v.courtDistance!==f.courtDistance))
        throw Error('Toutes les traversées d’une même aile doivent aboutir au même mur.');
      if(features.some(v=>!isPassage(v.kind) &&
          Math.abs(f.cx-v.cx)<(v.width+f.width)/2 &&
          v.cy-v.height/2<f.cy+f.height/2))
        throw Error('Un relief recouvre le passage. Vérifie les contours.');
      if(f.rise!=null&&!(f.rise>=.2&&f.rise<=Math.min(f.height-.5,f.width/2+1e-6)))
        throw Error('La flèche doit tenir dans la demi-largeur de la baie.');
      if(f.archBand!=null&&!(f.archBand>=.05 && f.archBand<=.6 &&
          Math.abs(f.cx)+f.width/2+f.archBand<=wall.width/2 &&
          f.cy+f.height/2+f.archBand<=wall.height))
        throw Error('Vérifie la largeur de l’archivolte et la place disponible.');
      if (
        level !== 4 ||
        !f.confirmedExit ||
        features.some(v=>isOpening(v.kind)) ||
        f.cy - f.height / 2 > 0.25
      )
        throw Error(
          'Confirme les deux accès, trace depuis le sol et désélectionne les fenêtres, vitrines et portes de ce mur.',
        );
      const height = f.cy + f.height / 2;
      return {
        ...rest,
        height,
        cy: height / 2,
        status: 'photograph',
        depthStatus: 'estimated',
      };
    }
    const opening = isOpening(f.kind);
    const measured =
      opening &&
      level === 4 &&
      texture.anchored &&
      stereo &&
      stereo.depth >= 0.1 &&
      stereo.depth <= 0.36 &&
      stereo.uncertainty < stereo.depth / 2;
    if (
      !opening &&
      !(f.projection && f.projection >= 0.02 && f.projection <= 2.5)
    )
      throw Error('Renseigne la saillie estimée entre 2 et 250 cm.');
    return {
      ...rest,
      stereo: measured ? stereo : undefined,
      status: 'photograph',
      depth: opening ? (measured ? stereo.depth :
        f.monoDepth!=null&&f.monoDepth>=.10&&f.monoDepth<=.36?f.monoDepth:inset) : f.projection,
      depthStatus: measured ? 'photogrammetry' : 'estimated',
    };
  });
  const openings = elements.filter((f) => isOpening(f.kind));
  const row: Survey = {
    buildingId,
    originL93: [wall.east, wall.north],
    axisL93: [wall.ux, wall.uy],
    wallWidth: wall.width,
    openings,
  };
  if (openings.length) readSurvey([row]); // Same bounds, spacing and Revit caps.
  row.architecture = {
    proof: {
      wall,
      method: 'Panoramax · deux vues redressées',
      status: 'photograph',
      sources,
      median,
      p90,
      matches,
      anchored: texture.anchored,
      coverage: texture.coverage,
      elements,
      ...(level>=3?{solidView,sectionStatus:'estimated' as const}:{}),
    },
    texture: 'pixels' in texture && 'width' in texture && 'height' in texture
      ? texture as NonNullable<Analysis['texture']> : undefined,
  };
  return row;
}

// Pixel coordinates are fractions of the uncropped rectified image.
// Snap neither to neighbours nor to an assumed storey grid.
export function traceFeature(
  wall: PanoramaWall,
  start: number[],
  end: number[],
  kind: Category,
  projection: number,
): Feature {
  const [x0, y0] = start,
    [x1, y1] = end;
  const w = Math.abs(x1 - x0) * wall.width,
    h = Math.abs(y1 - y0) * wall.height;
  if (
    ![...start, ...end].every((v) => v >= 0 && v <= 1) ||
    w < 0.06 ||
    h < 0.06
  )
    throw Error('Trace deux coins opposés sur la photographie.');
  return {
    kind,
    cx: ((x0 + x1) / 2 - 0.5) * wall.width,
    cy: (1 - (y0 + y1) / 2) * wall.height,
    width: w,
    height: h,
    confidence: 'manual',
    projection: isOpening(kind) || isPassage(kind) ? undefined : projection,
  };
}
