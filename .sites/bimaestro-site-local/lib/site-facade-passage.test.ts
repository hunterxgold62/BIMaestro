import * as T from 'three';
import { it, expect } from 'vitest';
import { cutArcade, cutEstimatedAccess, cutPassage } from './site-facade-passage';
import { cutOpenings } from './site-facade-cut-openings';
import { recessWall } from './site-bays';

const east = 700000,
  north = 6600000;
const wall = { east, north, width: 10, height: 7, ux: 1, uy: 0 };
const profile = {
  cx: 0.5,
  width: 3,
  height: 4,
  arch: true,
  confirmedExit: true,
};
const make = () =>
  new T.BoxGeometry(10, 8, 9).toNonIndexed().translate(0, 4, 4.5);

function through(g: T.BufferGeometry, x: number, z: number) {
  const mesh = new T.Mesh(g, new T.MeshBasicMaterial({ side: T.DoubleSide }));
  const ray = new T.Raycaster(new T.Vector3(x, -1, z), new T.Vector3(0, 1, 0));
  return ray.intersectObject(mesh).length === 0;
}

function volume(g: T.BufferGeometry) {
  const p = g.getAttribute('position');
  const at = (i: number) => new T.Vector3().fromBufferAttribute(p, i);
  let vol = 0;
  for (let i = 0; i < p.count; i += 3)
    vol += at(i).dot(at(i + 1).cross(at(i + 2))) / 6;
  return vol;
}

it('cuts an estimated entrance in a rotated tapered wing while retaining the lintel and both piers',()=>{
  const shape=new T.Shape([[-8.75,0],[8.75,0],[8.71,6.776],[-8.75,6.708]].map(([x,y])=>new T.Vector2(x,y)));
  const g=new T.ExtrudeGeometry(shape,{depth:7.1,bevelEnabled:false});
  const angle=-.46;
  g.rotateZ(angle).translate(-26,17,0);
  const w={east:east-26,north:north+17,width:17.5,height:5.1,ux:Math.cos(angle),uy:Math.sin(angle)};
  const access={cx:-5.3,width:5.5,height:4,distance:6.72,front:9,back:13,low:0};
  const entrance={...profile,arch:false,cx:access.cx,width:access.width,confirmedExit:false};
  expect(cutArcade(g,w,east,north,[entrance],access.distance)).toBeUndefined();
  const depth=6.708+(access.cx+8.75)*(6.776-6.708)/(8.71+8.75);
  const before=volume(g);
  expect(cutEstimatedAccess(g,w,east,north,access)?.length).toBeCloseTo(depth,4);
  expect(before-volume(g)).toBeCloseTo(depth*access.width*(2+access.height),2);
  g.translate(26,-17,0).rotateZ(-angle);
  for(const z of [.2,2,5.95])expect(through(g,access.cx,z)).toBe(true);
  expect(through(g,access.cx,6.05)).toBe(false);
  for(const x of [-8.4,-2])expect(through(g,x,3)).toBe(false);
  // The automatic reveal pass runs next, in feet and without the plinth.
  const feet=(v:number)=>+(v/.3048).toFixed(5);
  const p=g.attributes.position;
  const envelope=Array.from({length:p.count},(_,i)=>[
    feet(p.getX(i)),feet(p.getY(i)),feet(Math.max(0,p.getZ(i)-2)),
  ]);
  const windows=cutOpenings({
    loops:[shape.getPoints().map(v=>[feet(v.x),feet(v.y),0])],envelope,
  },{origin:[east/.3048,north/.3048,0],xAxis:[1,0,0]},
    [2,access.cx].map(cx=>({wall:{...wall,width:w.width,height:w.height},cx,cy:1.75,width:1,height:1.3,depth:.17})));
  expect(windows.accepted).toEqual([0]);
  expect(windows.rejected[0].index).toBe(1);
  const final=new T.BufferGeometry().setAttribute('position',new T.Float32BufferAttribute(windows.envelope.flat(),3));
  expect(through(final,feet(access.cx),feet(1))).toBe(true);
  expect(through(final,feet(2),feet(1.75))).toBe(false);
});

it('never changes the shell when either ground trace is missing, blocked or geometrically inconsistent',()=>{
  const g=make(),before=g.attributes.position;
  const access={cx:0,width:4,height:3,distance:8,front:10,back:10,low:0};
  for(const override of [{front:0},{back:1},{low:1},{front:NaN},{distance:7},{width:NaN},{height:7},{cx:3}]){
    expect(cutEstimatedAccess(g,wall,east,north,{...access,...override})).toBeUndefined();
    expect(g.attributes.position).toBe(before);
  }
  expect(cutEstimatedAccess(g,wall,east,north,access)?.length).toBeCloseTo(8);
});

it('keeps the intermediate piers closed between distinct confirmed arches', () => {
  const g = make();
  const right = { ...profile, cx: 3.2, width: 2.4 };
  const left = { ...right, cx: -3.2, rise: 0.35 };
  const middle = { ...profile, arch: false, height: 3, width: 2, cx: 0 };
  const inputs = [right, left, middle];
  expect(cutArcade(g, wall, east, north, inputs)?.length).toBeCloseTo(8);
  expect(inputs[0]).toBe(right);
  for (const x of [-3.2, 0, 3.2]) expect(through(g, x, 3)).toBe(true);
  for (const x of [-4.7, -1.6, 1.6, 4.7]) {
    expect(through(g, x, 2.2)).toBe(false);
    expect(through(g, x, 4.65)).toBe(false);
  }
  expect(through(g, 0, 5.1)).toBe(false);
  expect(through(g, -3.2 + 0.95, 5.68)).toBe(true);
  expect(through(g, 3.2 + 0.95, 5.68)).toBe(false);
  // Every half-edge must have exactly one reverse, even where an
  // abutment meets the bottom after clipping the buried 2 m for Revit.
  const p = g.getAttribute('position');
  for (const exported of [false, true]) {
    const edges = new Map<string, number>();
    const key = (i: number) =>
      [p.getX(i), p.getY(i), exported ? Math.max(0, p.getZ(i) - 2) : p.getZ(i)].join(',');
    for (let i = 0; i < p.count; i += 3)
      for (let j = 0; j < 3; j++) {
        const a = key(i + j), b = key(i + ((j + 1) % 3));
        const edge = a < b ? a + '|' + b : b + '|' + a;
        const direction = a < b ? 1 : 2;
        expect((edges.get(edge) ?? 0) & direction).toBe(0);
        edges.set(edge, (edges.get(edge) ?? 0) | direction);
      }
    expect([...edges.values()].every((pair) => pair === 3)).toBe(true);
  }
});

it('refuses the whole arcade on overlap, a thin pier or an unconfirmed exit', () => {
  const g = make(), original = g.attributes.position;
  const left = { ...profile, cx: -2 };
  const right = { ...profile, cx: 2 };
  for (const override of [
    { confirmedExit: false }, { cx: 0.9 }, { cx: 1.1 },
    { rise: -0.5 }, { rise: 1.7 }, { rise: NaN },
  ]) {
    expect(cutArcade(g, wall, east, north, [left, { ...right, ...override }])).toBeUndefined();
    expect(g.attributes.position).toBe(original);
  }
  expect(cutArcade(g, wall, east, north, [])).toBeUndefined();
});

it.each([true, false])(
  'cuts an open passage across both walls and preserves the roof, arch %s',
  (arch) => {
    const g = make();
    expect(
      cutPassage(g, wall, east, north, { ...profile, arch })?.length,
    ).toBeCloseTo(8);
    expect(through(g, 0.5, 2.4)).toBe(true);
    expect(through(g, 0.5, 5.9)).toBe(true);
    expect(through(g, 1.8, 5.8)).toBe(!arch);
    expect(through(g, 0.5, 6.1)).toBe(false);
    expect(through(g, -1.2, 3)).toBe(false);
    const area = arch ? 3 * 4.5 + 8 * 1.5 ** 2 * Math.sin(Math.PI / 16) : 18;
    expect(volume(g)).toBeCloseTo(720 - 8 * area, 3);
    const detail = recessWall(
      g,
      {
        buildingId: 'BATIMENT1',
        axisL93: [1, 0],
        originL93: [east, north],
        wallWidth: 10,
        openings: [{ cx: -3, cy: 3, width: 1, height: 1.5 }],
      },
      east,
      north,
    );
    expect(detail?.bays).toHaveLength(1);
    expect(through(g, 0.5, 4)).toBe(true);
  },
);

it('preserves a sloping roof on a rotated extruded footprint', () => {
  const shape = new T.Shape(
    [
      [-5, 0],
      [5, 0],
      [5, 8],
      [-5, 8],
    ].map(([x, y]) => new T.Vector2(x, y)),
  );
  const g = new T.ExtrudeGeometry(shape, { depth: 9, bevelEnabled: false });
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++)
    if (p.getZ(i) > 0) p.setZ(i, 9 + p.getY(i) * 0.15);
  g.rotateZ(0.42).translate(24, -11, 0);
  const rotated = {
    ...wall,
    east: east + 24,
    north: north - 11,
    ux: Math.cos(0.42),
    uy: Math.sin(0.42),
  };
  expect(cutPassage(g, rotated, east, north, profile)?.length).toBeCloseTo(
    8,
    4,
  );
  expect(g.boundingBox!.max.z).toBeCloseTo(10.2);
  g.translate(-24, 11, 0).rotateZ(-0.42);
  expect(through(g, 0.5, 3)).toBe(true);
});

it('refuses missing exit evidence, overhangs, ambiguous walls and open meshes without changing positions', () => {
  const g = make(),
    before = g.attributes.position;
  for (const opts of [
    { confirmedExit: false },
    { cx: 4 },
    { width: NaN },
    { height: 7 },
  ]) {
    expect(
      cutPassage(g, wall, east, north, { ...profile, ...opts }),
    ).toBeUndefined();
    expect(g.attributes.position).toBe(before);
  }
  expect(
    cutPassage(g, { ...wall, ux: -1 }, east, north, profile),
  ).toBeUndefined();
  const skewed = make(),
    p = skewed.getAttribute('position');
  for (let i = 0; i < p.count; i++)
    if (p.getY(i) > 0) p.setY(i, 8 + p.getX(i) * 0.1);
  const missing = make();
  missing.setAttribute(
    'position',
    new T.BufferAttribute(new Float32Array(before.array.slice(9)), 3),
  );
  const outline = new T.Shape(
    [
      [-5, 0],
      [5, 0],
      [5, 8],
      [-5, 8],
    ].map(([x, y]) => new T.Vector2(x, y)),
  );
  outline.holes = [
    new T.Path(
      [
        [-2, 2],
        [-2, 5],
        [2, 5],
        [2, 2],
      ].map(([x, y]) => new T.Vector2(x, y)),
    ),
  ];
  const court = new T.ExtrudeGeometry(outline, {
    depth: 9,
    bevelEnabled: false,
  });
  for (const bad of [skewed, missing, court]) {
    const original = bad.attributes.position;
    expect(cutPassage(bad, wall, east, north, profile)).toBeUndefined();
    expect(bad.attributes.position).toBe(original);
  }
});
