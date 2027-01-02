import type { Survey } from './site-bays';
import { courtAxis } from './site-facade-portal';
import type { Target } from './site-street';

export const streetBudgets = {
  6: { radius: 150, duration: 90_000 },
  12: { radius: 200, duration: 135_000 },
  24: { radius: 250, duration: 180_000 },
  48: { radius: 100, duration: 180_000 },
  240: { radius: 250, duration: 45 * 60_000 },
};
export type StreetBudget = keyof typeof streetBudgets;

// The original per-document "yes" covered six pairs. A higher budget
// requires an explicit selection. Missing or unknown values never opt in.
export function readStreetPreference(
  value: string | null,
): StreetBudget | null {
  switch (value) {
    case 'yes':
      return 6;
    case 'yes:12':
      return 12;
    case 'yes:24':
      return 24;
    case 'yes:240':
      return 240;
    default:
      return null;
  }
}

type District = {
  east: number;
  north: number;
  blocks: { id: string; rings: number[][][] }[];
};
type Observed = {
  target: Target;
  arches: { kind: string; cx: number; width: number }[];
};

export function sameWall(a: Target['wall'], b: Target['wall']) {
  return (
    Math.hypot(a.east - b.east, a.north - b.north) < 0.1 &&
    a.ux * b.ux + a.uy * b.uy > 0.999
  );
}

// Cover distinct buildings before spending the budget on alternative walls.
// Quality, distance and any LiDAR evidence are compared within each round.
export function streetOrder(queue: Target[], rows: Survey[]) {
  const proofs = new Map(
    rows.map((r) => [r.buildingId, r.architecture?.proof]),
  );
  const ranked = queue
    .map((target) => {
      const proof = proofs.get(target.buildingId);
      let bonus = 0;
      if (proof) {
        if (proof.courtCandidate && sameWall(proof.wall, target.wall))
          bonus = 2;
        for (const f of proof.elements) {
          if (!sameWall(f.hostWall ?? proof.wall, target.wall)) continue;
          bonus = Math.max(bonus, f.kind === 'fronton' ? 1 : 0.35);
        }
      }
      return { target, score: target.score - bonus };
    })
    .sort(
      (a, b) =>
        a.score - b.score ||
        a.target.buildingId.localeCompare(b.target.buildingId),
    );
  const counts = new Map<string, number>();
  const rounds: Target[][] = [];
  for (const { target } of ranked) {
    const n = counts.get(target.buildingId) ?? 0;
    (rounds[n] ??= []).push(target);
    counts.set(target.buildingId, n + 1);
  }
  return rounds.flat();
}

// An arch in the first pair justifies a second look on its axis. It does
// not establish a passage. The second observation still needs its own
// matching geometry and two other cameras before assembly can use it.
export function reverseIndex(queue: Target[], observation: Observed, site: District) {
  const { target, arches } = observation;
  if (!arches.length) return -1;
  const rings = site.blocks.find((b) => b.id === target.buildingId)?.rings;
  if (!rings?.length) return -1;
  const w = target.wall;
  for (const arch of arches) {
    if (arch.kind !== 'arche') continue;
    const axis = courtAxis(w, site.east, site.north, rings, arch.cx);
    if (rings.length > 1 && !axis) continue;
    const index = queue.findIndex((other) => {
      if (
        other.buildingId !== target.buildingId ||
        new Set([...target.views, ...other.views].map((v) => v.id)).size !== 4
      )
        return false;
      const back = other.wall;
      if (back.ux * w.ux + back.uy * w.uy > -0.9996) return false;
      const dx = back.east - w.east - arch.cx * w.ux,
        dy = back.north - w.north - arch.cx * w.uy;
      const depth = dy * w.ux - dx * w.uy;
      return (
        depth >= 1 &&
        depth <= 80 &&
        (!axis || Math.abs(axis.distance - depth) <= 0.15) &&
        Math.abs(dx * w.ux + dy * w.uy) + arch.width / 2 <=
          back.width / 2 + 0.18
      );
    });
    if (index >= 0) return index;
  }
  return -1;
}

export async function streetBatch<T extends Observed>(
  site: District,
  queue: Target[],
  rows: Survey[],
  budget: StreetBudget,
  cancelled: AbortSignal,
  deadline: AbortSignal,
  observe: (
    target: Target,
    signal: AbortSignal,
    index: number,
    total: number,
  ) => Promise<T | undefined>,
  onAccepted?: (observed: readonly T[],attempted:number) => void,
) {
  cancelled.throwIfAborted();
  const ordered = streetOrder(queue, rows);
  const long=budget===240;
  const total = Math.min(ordered.length+(long?ordered.filter(t=>t.alternate).length:0), budget);
  const observed: T[] = [];
  let attempted = 0, retries=0, rejected=0,
    failed = 0;
  const secondLook=new Set<Target>();
  while (ordered.length && attempted < total && !deadline.aborted) {
    cancelled.throwIfAborted();
    const target = ordered.shift()!;
    if(secondLook.has(target))retries++;
    // Keep only one pair of full panoramas in memory at a time.
    const pair = AbortSignal.any([
      cancelled,
      deadline,
      AbortSignal.timeout(long?50_000:30_000),
    ]);
    let row:T|undefined;
    try {
      row = await observe(target, pair, ++attempted, total);
      if (!row || pair.aborted) rejected++;
    } catch {
      failed++;
    }
    cancelled.throwIfAborted();
    if(!row||pair.aborted){
      // Only a second independent pair can rescue an unregistered elevation.
      // Never spend a second slot repeating a request for the same images.
      const alt=target.alternate;
      if(long&&alt&&!secondLook.has(target)&&alt.buildingId===target.buildingId&&
        sameWall(alt.wall,target.wall)&&new Set([...target.views,...alt.views].map(v=>v.id)).size===4){
        secondLook.add(alt);
        // Give a few other buildings priority, but keep a chance to retry
        // even in neighbourhoods that contain more walls than the budget.
        ordered.splice(Math.min(4,ordered.length),0,alt);
      }
      continue;
    }
    observed.push(row);
    const reverse = reverseIndex(ordered, row, site);
    if (reverse > 0) ordered.unshift(...ordered.splice(reverse, 1));
    onAccepted?.(observed.slice(),attempted);
  }
  cancelled.throwIfAborted();
  return { observed, attempted, failed, rejected, retries, timedOut: deadline.aborted };
}

// Each photographic survey already includes the measured details of its building.
export function mergedSurveys(lidar: Survey[], photos: Survey[]) {
  const ids = new Set(photos.map((row) => row.buildingId));
  return [...lidar.filter((row) => !ids.has(row.buildingId)), ...photos];
}
