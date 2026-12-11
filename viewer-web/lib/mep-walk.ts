import * as THREE from 'three';

const groundNormal = new THREE.Vector3();
const normalMatrix = new THREE.Matrix3();
const groundClearance = .04;
const down = new THREE.Vector3(0, -1, 0);

export function findLandingFootY(
  position: THREE.Vector3,
  objects: THREE.Object3D[],
  isHitVisible: (hit: THREE.Intersection) => boolean,
  maxDistance = Infinity,
) {
  // Tiles can contain both a steep face near the camera and a floor below it.
  const ray = new THREE.Raycaster(position, down, 0, maxDistance);
  let fallback: THREE.Intersection | undefined;
  for (const hit of ray.intersectObjects(objects, false)) {
    if (!isHitVisible(hit)) continue;
    const up = supportNormalY(hit);
    if (up > .45) return hit.point.y + groundClearance;
    if (up > .01) fallback ??= hit;
  }
  return fallback ? fallback.point.y + groundClearance : null;
}

function supportNormalY(hit: THREE.Intersection) {
  return hit.face
    ? groundNormal.copy(hit.face.normal).applyNormalMatrix(normalMatrix.getNormalMatrix(hit.object.matrixWorld)).y
    : 0;
}

type VisibleHit = (hit: THREE.Intersection) => boolean;

export function findSupportFootY(
  ray: THREE.Raycaster,
  objects: THREE.Object3D[],
  isHitVisible: VisibleHit,
) {
  // Ignore vertical faces but accept upward slopes and the tops of equipment.
  const support = ray.intersectObjects(objects, false).find(hit => supportNormalY(hit) > .01 && isHitVisible(hit));
  return support ? support.point.y + groundClearance : null;
}

export function findRespawnFoot(
  preferred: THREE.Vector3,
  bounds: THREE.Box3,
  meshes: THREE.Object3D[],
  isHitVisible: VisibleHit,
) {
  const ray = new THREE.Raycaster(preferred.clone().add(new THREE.Vector3(0, .86, 0)), down);
  const preferredY = findSupportFootY(ray, meshes, isHitVisible);
  if (preferredY !== null) return new THREE.Vector3(preferred.x, preferredY, preferred.z);

  // If the previous support disappeared (or there never was one), use model geometry.
  ray.ray.origin.set(preferred.x, bounds.max.y + 1, preferred.z);
  const localY = findSupportFootY(ray, meshes, isHitVisible);
  if (localY !== null) return new THREE.Vector3(preferred.x, localY, preferred.z);

  const box = new THREE.Box3();
  for (const mesh of meshes) {
    box.setFromObject(mesh);
    if (box.isEmpty()) continue;
    // Off-centre samples also handle hollow objects and meshes with several parts.
    for (const [x, z] of [[.5, .5], [.2, .5], [.8, .5], [.5, .2], [.5, .8], [.2, .2], [.8, .8]]) {
      ray.ray.origin.set(THREE.MathUtils.lerp(box.min.x, box.max.x, x), box.max.y + 1, THREE.MathUtils.lerp(box.min.z, box.max.z, z));
      const y = findSupportFootY(ray, [mesh], isHitVisible);
      if (y !== null) return new THREE.Vector3(ray.ray.origin.x, y, ray.ray.origin.z);
    }
  }
  return null;
}

export function isFloorCategory(category: string) {
  return /^(sols?|floors?|ost_floors|dalles?|slabs?|ifcslab|radier[s]?)$/i.test(category.trim());
}

/**
 * Surfaces où un opérateur se tient, comme dans Revit (Maintenance MEP) : sols,
 * escaliers, rampes et terrain. Un massif d'équipement (Fondations) n'en est pas un.
 */
export function isWalkableCategory(category: string) {
  return isFloorCategory(category) || /^(escaliers?|stairs?|ost_stairs\w*|vol[ée]es?( d'escalier)?|runs?|paliers?|landings?|rampes?|ramps?|ost_ramps|topographie|topography|ost_topography|solides? topographiques?|toposolids?|ost_toposolid|ifcstair\w*|ifcramp\w*)$/i.test(category.trim());
}
