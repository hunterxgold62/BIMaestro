import * as THREE from 'three';
import { computeBoundsTree, disposeBoundsTree } from 'three-mesh-bvh';
import { triangleSubset } from './mep-cutouts';
import { packGeometry, unpackGeometry, geometryTransfers, type GeometryWire } from './mep-geometry-wire';
import { MiniMapFloorAtlas } from './mep-minimap-floor';
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
let blockers = new Set<number>(), ignored = new Set<number>();
const atlas = new MiniMapFloorAtlas();
function repairLegacyNormals(geometry: THREE.BufferGeometry) {
  const positions = geometry.getAttribute('position');
  const normals = geometry.getAttribute('normal');
  if (!positions) return false;
  geometry.computeBoundingBox();
  const size = geometry.boundingBox?.getSize(new THREE.Vector3()) || new THREE.Vector3();
  const scale = Math.max(size.x, size.y, size.z, 1);
  const isVolume = [size.x, size.y, size.z].filter((extent) => extent > scale * .001).length === 3;
  let invalid = !normals || normals.count !== positions.count;
  if (!invalid && isVolume && normals.count > 3) {
    const first = new THREE.Vector3().fromBufferAttribute(normals, 0).normalize();
    const stride = Math.max(1, Math.floor(normals.count / 96));
    let different = false;
    const sample = new THREE.Vector3();
    for (let index = stride; index < normals.count; index += stride) {
      sample.fromBufferAttribute(normals, index).normalize();
      if (Math.abs(first.dot(sample)) < .995) { different = true; break; }
    }
    invalid = !different;
  }
  if (!invalid) return false;
  geometry.computeVertexNormals();
  geometry.normalizeNormals();
  return true;
}

self.onmessage = async ({ data }: MessageEvent<{ blockers?: number[]; railIds?: number[]; id: number; geometry: GeometryWire; angle: number | null; floorMatrix?: number[]; floorKey?: string; band: number; x: number; z: number }>) => {
  if (data.blockers) { blockers = new Set(data.blockers); ignored = new Set(data.railIds); return; }
  if (data.floorKey) {
    const floorImage = await atlas.image(data.band, data.x, data.z).catch(() => null);
    self.postMessage({ floorKey: data.floorKey, floorImage }, { transfer: floorImage ? [floorImage] : [] });
    return;
  }
  const source = unpackGeometry(data.geometry);
  let proxy: THREE.BufferGeometry | undefined, edges: THREE.BufferGeometry | undefined;
  try {
    repairLegacyNormals(source);
    if (source.getAttribute('position').count) source.computeBoundsTree({ targetLeafSize: 24, indirect: true });
    const hasIds = source.hasAttribute('_element') || source.hasAttribute('_ELEMENT');
    if (hasIds) {
      proxy = triangleSubset(source, id => blockers.has(id));
      if (proxy.getAttribute('position').count) proxy.computeBoundsTree({ targetLeafSize: 24, indirect: true });
    }
    if (data.angle !== null) edges = new THREE.EdgesGeometry(source, data.angle);
    const result = { id: data.id, geometry: packGeometry(source), proxy: proxy ? packGeometry(proxy) : null, edges: edges ? packGeometry(edges) : null };
    self.postMessage(result, { transfer: [result.geometry, result.proxy, result.edges].flatMap(item => item ? geometryTransfers(item) : []) });
    if (data.floorMatrix) {
      try { atlas.add(source, new THREE.Matrix4().fromArray(data.floorMatrix), ignored); }
      catch { /* Optional display layer: geometry and navigation are already available. */ }
    }
  } catch (error) { self.postMessage({ id: data.id, error: String(error) }); }
  finally { for (const geometry of [source, proxy, edges]) { geometry?.disposeBoundsTree(); geometry?.dispose(); } }
};
