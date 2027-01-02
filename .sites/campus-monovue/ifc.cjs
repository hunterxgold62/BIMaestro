'use strict';

// Independent IFC4 study. Source axes are right, up, outwards, in metres.
// The result has a right-handed local frame only. No surveying coordinates.
const {randomUUID} = require('node:crypto');

function guid() {
  const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
  let n = BigInt('0x' + randomUUID().replaceAll('-', '')), id = '';
  for (let i = 0; i < 22; i++, n >>= 6n) id = alphabet[Number(n & 63n)] + id;
  return "'" + id + "'";
}

function str(s) {
  // Keep the STEP exchange file ASCII, including accents in object labels.
  return "'" + s.replace(/['\\]|[^\x20-\x7e]/g, c =>
    c === "'" ? "''" : '\\X2\\' + c.charCodeAt(0).toString(16).padStart(4,'0').toUpperCase() + '\\X0\\') + "'";
}

function real(n) {
  if (!Number.isFinite(n) || Math.abs(n) > 1e9) throw new RangeError('Mesure IFC invalide');
  return n.toFixed(7).replace(/0+$/, '');
}

function point(p) {
  if (!Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite))
    throw new TypeError('Sommet IFC invalide');
  return [p[0], -p[2], p[1]].map(real).join(',');
}

function groups(parts) {
  const index = new Map();
  for (const p of parts) {
    if (!/^#[a-f0-9]{6}$/i.test(p.color)) throw new TypeError('Teinte IFC attendue en #rrggbb');
    const color = p.color.toLowerCase(), type = String(p.type || 'Façade');
    const key = color + type;
    if (!index.has(key)) index.set(key, {color, type, parts:[]});
    index.get(key).parts.push(p);
  }
  return index.values();
}

module.exports = function toIfc(boxes, triangles = []) {
  const lines = [], objects = [], styles = new Map(), profiles = new Map();
  function add(data) {
    const ref = '#' + (lines.length + 1);
    lines.push(ref + '=' + data + ';');
    return ref;
  }
  function frame(p) {
    const o = add('IFCCARTESIANPOINT((' + point(p) + '))');
    return add('IFCAXIS2PLACEMENT3D(' + o + ',$,$)');
  }
  const axes = frame([0,0,0]);
  const context = add("IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,0.000001," + axes + ',$)');
  const up = add('IFCDIRECTION((0.,0.,1.))');
  const units = add('IFCUNITASSIGNMENT((' + add('IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)') + '))');
  const project = add('IFCPROJECT(' + guid() + ",$,'BIMaestro',$,$,$,$,(" + context + '),' + units + ')');
  const local = parent => add('IFCLOCALPLACEMENT(' + parent + ',' + axes + ')');
  const sitePos = local('$'), buildingPos = local(sitePos), levelPos = local(buildingPos);
  const site = add('IFCSITE(' + guid() + ",$,'Etude locale',$,$," + sitePos + ',$,$,.ELEMENT.,$,$,$,$,$)');
  const building = add('IFCBUILDING(' + guid() + ",$,'Facades',$,$," + buildingPos + ',$,$,.ELEMENT.,$,$,$)');
  const level = add('IFCBUILDINGSTOREY(' + guid() + ",$,'Sol',$,$," + levelPos + ',$,$,.ELEMENT.,0.)');
  for (const [a,b] of [[project,site],[site,building],[building,level]])
    add('IFCRELAGGREGATES(' + guid() + ',$,$,$,' + a + ',(' + b + '))');

  function product({color, type}, items, repType) {
    if (!items.length) return;
    if (!styles.has(color)) {
      const rgb = color.slice(1).match(/../g).map(c => real(parseInt(c,16) / 255));
      const paint = add('IFCCOLOURRGB($,' + rgb.join(',') + ')');
      const shader = add('IFCSURFACESTYLESHADING(' + paint + ',0.)');
      styles.set(color, add('IFCSURFACESTYLE($,.BOTH.,(' + shader + '))'));
    }
    for (const item of items) add('IFCSTYLEDITEM(' + item + ',(' + styles.get(color) + '),$)');
    const rep = add('IFCSHAPEREPRESENTATION(' + context + ",'Body'," + str(repType) + ',(' + items.join(',') + '))');
    const shape = add('IFCPRODUCTDEFINITIONSHAPE($,$,(' + rep + '))');
    objects.push(add('IFCBUILDINGELEMENTPROXY(' + guid() + ',$,' + str(type) + ',$,$,' +
                     local(levelPos) + ',' + shape + ',$,.NOTDEFINED.)'));
  }

  for (const g of groups(boxes)) {
    const solids = g.parts.map(({x,y,z,w,h,d}) => {
      if (![x,y,z,w,h,d].every(Number.isFinite) || Math.min(w,h,d) <= 1e-6)
        throw new RangeError('Pavé IFC invalide pour ' + g.type);
      const key = real(w) + ',' + real(d);
      if (!profiles.has(key)) profiles.set(key,add('IFCRECTANGLEPROFILEDEF(.AREA.,$,$,' + key + ')'));
      const centre = frame([x + w/2, y, z + d/2]);
      return add('IFCEXTRUDEDAREASOLID(' + profiles.get(key) + ',' + centre + ',' + up + ',' + real(h) + ')');
    });
    product(g, solids, 'SweptSolid');
  }

  for (const g of groups(triangles)) {
    const ids = new Map(), faces = [];
    for (const {points} of g.parts) {
      if (!Array.isArray(points) || points.length !== 3) throw new TypeError('Triangle IFC invalide');
      const vertices = points.map(point);
      const [a,b,c] = vertices.map(v => v.split(',').map(Number));
      const u = b.map((x,i) => x-a[i]), v = c.map((x,i) => x-a[i]);
      const area2 = Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]);
      // Some terrain triangles collapse after rounding to the export grid.
      if (area2 <= 1e-12) continue;
      const indices = vertices.map(v => {
        if (!ids.has(v)) ids.set(v, ids.size + 1);
        return ids.get(v);
      });
      faces.push('(' + indices.join(',') + ')');
    }
    if (!faces.length) continue;
    const coords = add('IFCCARTESIANPOINTLIST3D(((' + Array.from(ids.keys()).join('),(') + ')))');
    const mesh = add('IFCTRIANGULATEDFACESET(' + coords + ',$,.F.,(' + faces.join(',') + '),$)');
    product(g, [mesh], 'Tessellation');
  }

  if (!objects.length) throw new Error('Export IFC vide');
  add('IFCRELCONTAINEDINSPATIALSTRUCTURE(' + guid() + ',$,$,$,(' + objects.join(',') + '),' + level + ')');
  return ['ISO-10303-21;', 'HEADER;', "FILE_DESCRIPTION(('BIMaestro - Facade locale'),'2;1');",
    "FILE_NAME('Facade.ifc','" + new Date().toISOString().slice(0,19) + "',('BIMaestro'),('BIMaestro'),'BIMaestro','Site','');",
    "FILE_SCHEMA(('IFC4'));", 'ENDSEC;', 'DATA;', ...lines, 'ENDSEC;', 'END-ISO-10303-21;', ''].join('\n');
};
