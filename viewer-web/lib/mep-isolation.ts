import * as THREE from 'three';
import { isObjectVisible } from './mep-visibility';

// Keep the original geometry intact for collision, streaming and reservation edits.
export function isolatedGeometry(source: THREE.BufferGeometry, ids: ReadonlySet<number>) {
  const elements = source.getAttribute('_element') || source.getAttribute('_ELEMENT');
  if (!elements) return null;
  const attributes = Object.entries(source.attributes);
  const output = new THREE.BufferGeometry();
  const vertices: number[] = [];
  const count = source.index?.count ?? source.getAttribute('position').count;
  const vertexAt = (offset: number) => source.index?.getX(offset) ?? offset;
  const drawStart = source.drawRange.start, drawEnd = Math.min(count, drawStart + source.drawRange.count);
  const groups = source.groups.length ? source.groups : [{ start: 0, count, materialIndex: 0 }];
  for (const group of groups) {
    const start = vertices.length;
    const end = Math.min(drawEnd, group.start + group.count);
    for (let offset = Math.max(group.start, drawStart); offset + 2 < end; offset += 3) {
      const first = vertexAt(offset);
      if (ids.has(Math.round(elements.getX(first)))) vertices.push(first, vertexAt(offset + 1), vertexAt(offset + 2));
    }
    if (source.groups.length && vertices.length > start) output.addGroup(start, vertices.length - start, group.materialIndex);
  }
  if (!vertices.length) return null;
  for (const [name, attr] of attributes) {
    const values = new Float32Array(vertices.length * attr.itemSize);
    vertices.forEach((vertex, i) => {
      for (let component = 0; component < attr.itemSize; component++) {
        values[i * attr.itemSize + component] = attr.getComponent(vertex, component);
      }
    });
    output.setAttribute(name, new THREE.BufferAttribute(values, attr.itemSize));
  }
  return output;
}

export class ElementIsolation {
  readonly group = new THREE.Group();
  readonly meshes: THREE.Mesh[] = [];
  private ids = new Set<number>();
  private entries = new Map<THREE.Mesh, { geometry: THREE.BufferGeometry; filtered: THREE.Mesh | null }>();

  set(ids: Set<number>) {
    this.clear();
    this.ids = ids;
  }

  sync(sources: THREE.Object3D[]) {
    if (!this.ids.size) return;
    const retained = new Set(sources);
    for (const [source, entry] of this.entries) if (!retained.has(source)) {
      this.remove(entry.filtered);
      this.entries.delete(source);
    }
    const ids = [...this.ids];
    for (const source of sources) {
      if (!(source instanceof THREE.Mesh)) continue;
      let entry = this.entries.get(source);
      if (!entry || entry.geometry !== source.geometry) {
        this.remove(entry?.filtered ?? null);
        let tile = source.parent;
        while (tile && !(tile.userData.selectionElements instanceof Set)) tile = tile.parent;
        const geometry = tile && !ids.some(id => tile!.userData.selectionElements.has(id)) ? null : isolatedGeometry(source.geometry, this.ids);
        const filtered = geometry ? new THREE.Mesh(geometry, source.material) : null;
        if (filtered && geometry) {
          geometry.computeBoundsTree({ indirect: true });
          filtered.castShadow = source.castShadow;
          filtered.receiveShadow = source.receiveShadow;
          filtered.matrixAutoUpdate = false;
          this.meshes.push(filtered);
          this.group.add(filtered);
        }
        entry = { geometry: source.geometry, filtered };
        this.entries.set(source, entry);
      }
      const mesh = entry.filtered;
      if (!mesh) continue;
      source.updateWorldMatrix(true, false);
      mesh.matrix.copy(source.matrixWorld);
      mesh.matrixWorld.copy(source.matrixWorld);
      mesh.visible = isObjectVisible(source);
    }
  }

  private remove(mesh: THREE.Mesh | null) {
    if (!mesh) return;
    this.group.remove(mesh);
    this.meshes.splice(this.meshes.indexOf(mesh), 1);
    mesh.geometry.disposeBoundsTree();
    mesh.geometry.dispose();
  }

  clear() {
    this.entries.forEach(entry => this.remove(entry.filtered));
    this.entries.clear();
    this.ids.clear();
  }
}
