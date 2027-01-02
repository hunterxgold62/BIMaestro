import * as T from 'three';
import type { Architecture, Feature } from './site-architecture';
import { reliefMesh } from './site-facade-solids';
import { isOpening, isPassage } from './site-architecture';
import type { PanoramaWall } from './site-panorama-projection';

type Pair = [number, number];
// Clip each existing triangle independently. Concavities, gables and actual
// openings survive because no new wall polygon is inferred from its bounds.
function clip(poly: Pair[], axis: 0 | 1, edge: number, sign: 1 | -1) {
  const result: Pair[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i],
      b = poly[(i + 1) % poly.length];
    const inside = (a[axis] - edge) * sign >= 0;
    if (inside) result.push(a);
    if (inside !== (b[axis] - edge) * sign >= 0) {
      const t = (edge - a[axis]) / (b[axis] - a[axis]);
      result.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
    }
  }
  return result;
}
export function wallMap(
  positions: ArrayLike<number>,
  w: PanoramaWall,
  east: number,
  north: number,
) {
  const x = w.east - east,
    y = w.north - north;
  const xyz: number[] = [],
    uv: number[] = [];
  if (
    positions.length % 9 ||
    !(w.width > 0 && w.height > 0) ||
    Math.abs(Math.hypot(w.ux, w.uy) - 1) > 0.0005
  )
    return;
  for (let i = 0; i < positions.length; i += 9) {
    let poly: Pair[] = [];
    for (const j of [i, i + 3, i + 6]) {
      const dx = positions[j] - x,
        dy = positions[j + 1] - y;
      if (Math.abs(dx * w.uy - dy * w.ux) > 0.003) break;
      poly.push([dx * w.ux + dy * w.uy, positions[j + 2] - 2]);
    }
    if (poly.length !== 3) continue;
    poly = clip(
      clip(clip(clip(poly, 0, -w.width / 2, 1), 0, w.width / 2, -1), 1, 0, 1),
      1,
      w.height,
      -1,
    );
    for (let k = 2; k < poly.length; k++) {
      const [a, b, c] = [poly[0], poly[k - 1], poly[k]];
      if ((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]) <= 1e-8)
        continue;
      for (const [u, v] of [a, b, c]) {
        xyz.push(x + w.ux * u, y + w.uy * u, 2 + v);
        uv.push(0.5 + u / w.width, 1 - v / w.height);
      }
    }
  }
  if (!xyz.length) return;
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(xyz, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

function projection(
  f: Feature,
  w: PanoramaWall,
  east: number,
  north: number,
  matrix: T.Matrix4,
) {
  const d = f.projection!;
  const g = new T.BoxGeometry(f.width, f.height, d);
  if (f.kind === 'enseigne') {
    // Project in wall coordinates. The returns sample the edge of the
    // observation instead of repeating all the lettering on each side.
    const { position, uv } = g.attributes;
    for (let i = 0; i < position.count; i++) {
      uv.setXY(
        i,
        0.5 + (f.cx + position.getX(i)) / w.width,
        1 - (f.cy + position.getY(i)) / w.height,
      );
    }
  }
  // Local right, up and outward. A drawn balcony indicates its slab, never
  // a guessed guardrail, support grid or a second floor.
  const m = new T.Matrix4()
    .makeBasis(
      new T.Vector3(w.ux, w.uy, 0),
      new T.Vector3(0, 0, 1),
      new T.Vector3(w.uy, -w.ux, 0),
    )
    .setPosition(
      w.east - east + w.ux * f.cx + (w.uy * d) / 2,
      w.north - north + w.uy * f.cx - (w.ux * d) / 2,
      2 + f.cy,
    );
  g.applyMatrix4(m).applyMatrix4(matrix);
  return g;
}

// Keep original shutters, glazing colours and visible subdivisions on the
// recessed infill only. site-windows places glass at depth - 20 mm. Mount
// this observed surface 3 mm in front of it and behind the physical frame.
function glazing(
  architecture: Architecture,
  east: number,
  north: number,
  matrix: T.Matrix4,
) {
  const { wall: w, elements } = architecture.proof;
  const xyz: number[] = [],
    uv: number[] = [];
  for (const f of elements) {
    if (!isOpening(f.kind) || f.depth == null) continue;
    for (const [a, b] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      const u = f.cx + a * f.width * 0.44,
        z = f.cy + b * f.height * 0.44,
        d = f.depth - 0.023;
      xyz.push(
        w.east - east + w.ux * u - w.uy * d,
        w.north - north + w.uy * u + w.ux * d,
        2 + z,
      );
      uv.push(0.5 + u / w.width, 1 - z / w.height);
    }
  }
  if (!xyz.length) return;
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(xyz, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g.applyMatrix4(matrix);
}
export function architectureMesh(
  positions: ArrayLike<number>,
  matrix: T.Matrix4,
  east: number,
  north: number,
  architecture: Architecture,
  id: string,
) {
  const { texture, proof } = architecture,
    w = proof.wall;
  if (!proof.solidView && (!texture ||
      texture.width * texture.height * 4 !== texture.pixels.length ||
      texture.width > 1200 || texture.height > 1150)) return;
  const geometry = wallMap(positions, w, east, north);
  if (!geometry) return;
  if(proof.solidView){
    geometry.dispose();
    return reliefMesh(proof,east,north,matrix);
  }
  if(!texture){geometry.dispose();return}
  geometry.applyMatrix4(matrix);
  const map = new T.DataTexture(
    new Uint8Array(
      texture.pixels.buffer,
      texture.pixels.byteOffset,
      texture.pixels.length,
    ),
    texture.width,
    texture.height,
    T.RGBAFormat,
  );
  map.colorSpace = T.SRGBColorSpace;
  map.magFilter = T.LinearFilter;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  const mat = new T.MeshLambertMaterial({
    map,
    alphaTest: 0.5,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  });
  const surface = new T.Mesh(geometry, mat);
  surface.name = 'Façade · ' + id;
  surface.userData.architecture = proof;
  surface.receiveShadow = true;
  const panes = glazing(architecture, east, north, matrix);
  if (panes) {
    const glass = new T.Mesh(
      panes,
      new T.MeshLambertMaterial({ map, alphaTest: 0.5 }),
    );
    glass.name = 'Vitrages observés';
    surface.add(glass);
  }
  for (const f of proof.elements) {
    if (isOpening(f.kind) || isPassage(f.kind)) continue;
    const g = projection(f, w, east, north, matrix);
    const material = new T.MeshLambertMaterial({ color: 0xd9d3c7 });
    // Preserve visible lettering/colour on the front plane of a traced sign.
    if (f.kind === 'enseigne') {
      material.color.set(0xffffff);
      material.map = map;
      material.alphaTest = 0.5;
    }
    const part = new T.Mesh(g, material);
    part.name = f.kind + ' · saillie estimée';
    part.userData.observation = f;
    part.castShadow = part.receiveShadow = true;
    surface.add(part);
  }
  return surface;
}
export function releaseArchitecture(root: T.Object3D) {
  for (const child of root.children)
    if (child instanceof T.Mesh && child.userData.architecture) {
      child.material.map?.dispose();
      child.traverse((o) => {
        if (o instanceof T.Mesh) {
          o.geometry.dispose();
          o.material.dispose();
        }
      });
    }
}
