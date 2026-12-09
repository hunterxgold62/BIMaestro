import * as THREE from 'three';

export const floorTileSize = 64;
export const floorBandSize = .75;
const pixels = 128;
const maxTiles = 512;

export function floorBand(footY: number) {
  return Math.floor((footY + floorBandSize / 2) / floorBandSize);
}

type Tile = { canvas: OffscreenCanvas; context: OffscreenCanvasRenderingContext2D };
const keyOf = (band: number, x: number, z: number) => `${band}:${x}:${z}`;

function clipAtY(vertices: THREE.Vector3[], y: number, sign: 1 | -1) {
  const clipped: THREE.Vector3[] = [];
  let previous = vertices.at(-1);
  if (!previous) return clipped;
  for (const point of vertices) {
    const a = (previous.y - y) * sign, b = (point.y - y) * sign;
    if ((a >= 0) !== (b >= 0)) clipped.push(previous.clone().lerp(point, a / (a - b)));
    if (b >= 0) clipped.push(point);
    previous = point;
  }
  return clipped;
}

export class MiniMapFloorAtlas {
  private tiles = new Map<string, Tile>();

  async image(band: number, x: number, z: number) {
    const tile = this.tiles.get(keyOf(band, x, z));
    return tile ? createImageBitmap(tile.canvas) : null;
  }

  add(geometry: THREE.BufferGeometry, matrix: THREE.Matrix4, ignored: ReadonlySet<number>) {
    if (typeof OffscreenCanvas === 'undefined') return;
    const positions = geometry.getAttribute('position');
    const indices = geometry.getIndex();
    const elements = geometry.getAttribute('_element') || geometry.getAttribute('_ELEMENT');
    if (!positions) return;
    const triangle = new THREE.Triangle();
    const normal = new THREE.Vector3();
    const vertex = (offset: number) => indices?.getX(offset) ?? offset;
    const count = indices?.count ?? positions.count;
    const touched = new Set<Tile>();
    for (let offset = 0; offset + 2 < count; offset += 3) {
      const first = vertex(offset);
      if (elements && ignored.has(Math.round(elements.getX(first)))) continue;
      triangle.a.fromBufferAttribute(positions, first).applyMatrix4(matrix);
      triangle.b.fromBufferAttribute(positions, vertex(offset + 1)).applyMatrix4(matrix);
      triangle.c.fromBufferAttribute(positions, vertex(offset + 2)).applyMatrix4(matrix);
      if (triangle.getNormal(normal).y < .65) continue;
      const vertices = [triangle.a, triangle.b, triangle.c];
      const firstBand = floorBand(Math.min(triangle.a.y, triangle.b.y, triangle.c.y));
      const lastBand = floorBand(Math.max(triangle.a.y, triangle.b.y, triangle.c.y));
      if (lastBand - firstBand > 32) continue;
      for (let band = firstBand; band <= lastBand; band++) {
        const lower = (band - .5) * floorBandSize, upper = lower + floorBandSize;
        const polygon = firstBand === lastBand ? vertices : clipAtY(clipAtY(vertices, lower, 1), upper, -1);
        if (polygon.length < 3) continue;
        this.paint(band, polygon, touched);
      }
    }
    for (const tile of touched) tile.context.fill();
  }

  private paint(band: number, polygon: THREE.Vector3[], touched: Set<Tile>) {
    const firstX = Math.floor(Math.min(...polygon.map(point => point.x)) / floorTileSize);
    const lastX = Math.floor(Math.max(...polygon.map(point => point.x)) / floorTileSize);
    const firstZ = Math.floor(Math.min(...polygon.map(point => point.z)) / floorTileSize);
    const lastZ = Math.floor(Math.max(...polygon.map(point => point.z)) / floorTileSize);
    if ((lastX - firstX + 1) * (lastZ - firstZ + 1) > maxTiles) return;
    for (let z = firstZ; z <= lastZ; z++) for (let x = firstX; x <= lastX; x++) {
      const key = keyOf(band, x, z);
      let tile = this.tiles.get(key);
      if (!tile) {
        if (this.tiles.size >= maxTiles) continue;
        const canvas = new OffscreenCanvas(pixels, pixels);
        const context = canvas.getContext('2d');
        if (!context) return;
        context.fillStyle = '#9ddbaf';
        tile = { canvas, context };
        this.tiles.set(key, tile);
      }
      const context = tile.context;
      if (!touched.has(tile)) { context.beginPath(); touched.add(tile); }
      polygon.forEach((point, index) => {
        const px = (point.x / floorTileSize - x) * pixels, pz = (point.z / floorTileSize - z) * pixels;
        if (index) context.lineTo(px, pz);
        else context.moveTo(px, pz);
      });
      context.closePath();
    }
  }
}
