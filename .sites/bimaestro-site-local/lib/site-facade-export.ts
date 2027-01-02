import { isOpening, isPassage, type Proof } from './site-architecture';
import { cutOpenings, type Opening } from './site-facade-cut-openings';
import { revitSolids, type Solid } from './site-facade-solids';

const foot = 0.3048;
type Feature = Proof['elements'][number];
type Rev = (x: number, y: number, z: number) => number[];
export type PhotoShell = { positions: Float32Array; proof: Proof };

function strong(f: Feature) {
  return (
    f.kind === 'fenêtre' &&
    f.status === 'photograph' &&
    f.confidence === 'strong'
  );
}

// Keep the original, uncut shell only for calibrated photographs. The preview
// mesh already has stepped reveals. Cutting it again would duplicate their backs.
// Do not carry pixel arrays or cameras to the export worker.
export function photoShell(
  positions: Float32Array,
  raw: Proof,
  visible: Proof,
): PhotoShell | undefined {
  if (
    raw.method !== 'Panoramax · deux vues redressées' ||
    raw.status !== 'photograph' ||
    !raw.anchored ||
    raw.sources.length !== 2 ||
    raw.sources[0].id === raw.sources[1].id ||
    raw.exitEvidence ||
    raw.elements.some((f) => isPassage(f.kind)) ||
    !raw.elements.some(strong)
  )
    return;
  // The legacy preview has a lower triangle limit. Retry only confirmed
  // windows there. An unvalidated or manual bay must never be added here.
  const proof = raw.solidView
    ? {
        ...raw,
        elements: raw.elements.filter(
          (f) => strong(f) || visible.elements.includes(f),
        ),
      }
    : visible;
  if (!proof.elements.some(strong)) return;
  return { positions, proof };
}

// The export transform handles origin, project rotation and CC/Lambert scale.
// Work in a local right-handed frame first so the same transform applies to
// every point of the recess, frame and glass, including on calibrated projects.
export function photoFacade(
  source: PhotoShell,
  block: { base: number; rings: number[][][] },
  site: { east: number; north: number },
  rev: Rev,
  includeWindows: boolean,
  available: number,
) {
  const { positions: p, proof } = source;
  if (
    available < 1 ||
    (!proof.solidView && !includeWindows) ||
    proof.elements.length > 300 ||
    !p.length ||
    p.length % 9 ||
    p.length > 3 * 24000
  )
    return;
  const openings: Opening[] = [],
    indices: number[] = [];
  for (const [index, f] of proof.elements.entries()) {
    if (!isOpening(f.kind)) continue;
    if (!proof.solidView && !strong(f)) return;
    if (f.depth == null || !(f.depth >= 0.1 && f.depth <= 0.36)) return;
    const { cx, cy, width, height, depth } = f;
    openings.push({
      cx,
      cy,
      width,
      height,
      depth,
      wall: f.hostWall ?? proof.wall,
      rise: f.rise,
    });
    indices.push(index);
  }
  if (!indices.length) return;
  // z=2 is grade in the viewer. Remove this buried plinth once before
  // cutting. block.base and the third argument of rev are already in feet.
  const shell = Array.from({ length: p.length / 3 }, (_, i) => [
    p[3 * i] / foot,
    p[3 * i + 1] / foot,
    Math.max(0, p[3 * i + 2] - 2) / foot,
  ]);
  const loops = block.rings.map((loop) =>
    loop.map(([x, y]) => [x / foot, y / foot, 0]),
  );
  const shared = {
    origin: [site.east / foot, site.north / foot, 0],
    xAxis: [1, 0, 0],
  };
  const cut = cutOpenings({ loops, envelope: shell }, shared, openings);
  // A failed rebuild must never erase a previous opening, provenance or
  // measured trim. Keep the entire old export in that case.
  if (cut.rejected.length) return;

  // Keep the preview's exact parametric sections. A legacy texture-only
  // survey exports just the confirmed openings, with their original indices.
  const keep=proof.solidView?proof.elements.map((_,i)=>i):cut.accepted.map(k=>indices[k]);
  const subset={...proof,elements:keep.map(i=>proof.elements[i])};
  let pieces:Solid[];
  try{
    pieces=revitSolids(subset,site.east,site.north,block.base,rev)
      .map(s=>({...s,feature:keep[s.feature]}));
  }catch{
    // A retried opening can exceed the solid budget. The earlier packet
    // already has a consistent shell and its associated evidence.
    return;
  }
  if(!pieces.length||pieces.length>Math.min(4000,available))return;
  return {
    envelope: cut.envelope.map(([x, y, z]) =>
      rev(x * foot, y * foot, block.base + z),
    ),
    facadeEvidence: { ...proof, sectionStatus: 'estimated' as const },
    facadeSolids: pieces,
  };
}
