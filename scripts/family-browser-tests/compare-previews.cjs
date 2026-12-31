'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const project = path.resolve(__dirname, '../../BIMaestro/commands/Dossier famille');
const frameworks = path.join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)',
    'Reference Assemblies/Microsoft/Framework/.NETFramework/v4.8');
const csc = process.env.CSC_EXE || ['Community', 'Professional', 'Enterprise', 'BuildTools']
    .map(edition => path.join(process.env.ProgramFiles || 'C:/Program Files',
        'Microsoft Visual Studio/2022', edition, 'MSBuild/Current/Bin/Roslyn/csc.exe'))
    .find(file => fs.existsSync(file));
if (!csc || !fs.existsSync(frameworks))
    throw new Error('Installer les outils de compilation VS 2022 et le kit .NET 4.8. CSC_EXE permet de choisir csc.exe.');

// Alignement sur le contour utile, sans déformation. Une différence de cadrage
// reste mesurée à part. Le miroir sert uniquement à repérer une face possible.
function match(a, b, transform = 'identity') {
  let total = 0, same = 0, inkA = 0, inkB = 0;
  for (let i = 0; i < a.length; i++) {
    const col = i % 96, row = Math.floor(i / 96);
    let at = i;
    if (transform === 'mirror') at = i + 95 - 2 * col;
    if (transform === 'right') at = (95 - col) * 96 + row;
    if (transform === 'left') at = col * 96 + 95 - row;
    if (transform === 'half') at = a.length - 1 - i;
    // La même plage blanche est parfois opaque dans un PNG et
    // transparente dans l'autre. Mesurer la silhouette sur fond blanc.
    const x = a[i] >= 250 ? 0 : a[i], y = b[at] >= 250 ? 0 : b[at];
    // Une zone blanche peut être transparente dans la photo et opaque
    // dans l'export. Comparer aussi leur aspect sur fond blanc.
    const u = x ? 255 - x : 0, v = y ? 255 - y : 0;
    inkA += 2 * Math.min(u, v);
    inkB += u + v;
    if (x || y) total++;
    if (x && y) same += 1 - .3 * Math.abs(x - y) / 255;
  }
  if (!total) return a.some(Boolean) && b.some(Boolean) ? 100 : 0;
  const silhouette = same / total;
  const tones = inkB ? inkA / inkB : silhouette;
  return Math.round(100 * (.65 * silhouette + .35 * tones));
}

function compare(ref, img) {
  if (!ref?.mask || !img?.mask) return null;
  const score = match(ref.mask, img.mask);
  const flip = match(ref.mask, img.mask, 'mirror');
  const rotation = Math.max(...['left', 'right', 'half'].map(t => match(ref.mask, img.mask, t)));
  const flags = [];
  if (img.edge > 0) flags.push('Bord touché');
  if (img.span < 720 || Math.abs(img.span - ref.span) > 160) flags.push('Cadrage');
  if (img.dark > ref.dark + 120) flags.push('Noirs');
  if (img.contrast < 14 && ref.contrast >= 28) flags.push('Contraste faible');
  if (img.density > ref.density + 180 && score < 70 && ref.dark < 800) flags.push('Support ou volume en plus ?');
  if (rotation > flip && rotation >= score + 10) flags.push('Rotation possible');
  else if (flip >= score + 10) flags.push('Orientation inversée ?');
  if (score < 60) flags.push('Silhouette différente');
  return { score, flip, rotation, flags };
}

function families(root, dir = '') {
  const names = [];
  for (const entry of fs.readdirSync(path.join(root, dir), {withFileTypes: true})) {
    if (entry.isSymbolicLink()) continue;
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) names.push(...families(root, rel));
    if (entry.isFile() && /\.rfa$/i.test(rel) && !/\.\d{4}\.rfa$/i.test(rel)) names.push(rel);
  }
  return names;
}

function readAll(exe, files) {
  const result = new Map();
  for (let i = 0; i < files.length; i += 32) {
    const group = files.slice(i, i + 32);
    const lines = execute(exe, [], group.join('\n') + '\n').trim().split(/\r?\n/);
    if (lines.length !== group.length) throw Error('Mesures incomplètes');
    lines.forEach((line, j) => {
      const file = group[j];
      if (line.startsWith('!')) return result.set(file, {error: line.slice(1)});
      const parts = line.split(',');
      const [width,height,span,dark,contrast,dx,dy,edge,density] = parts.slice(0,9).map(Number);
      const mask = Buffer.from(parts[9], 'base64');
      if (mask.length !== 96 * 96) throw Error('Masque invalide');
      result.set(file, { width,height,span,dark,contrast,dx,dy,edge,density,mask });
    });
  }
  return result;
}

function execute(exe, args, input) {
  const r = spawnSync(exe, args, { input, shell: false, windowsHide: true, encoding: 'utf8', maxBuffer: 8 << 20 });
  if (r.error) throw r.error;
  if (r.status !== 0) throw Error(r.stderr || r.stdout || exe + ' a échoué');
  return r.stdout;
}

function main(args) {
  if (args.length < 4 || args.length > 5 || !/\.html$/i.test(args[3]))
    throw Error('Arguments attendus : familles photos rendus rapport.html [anciens-rendus]');
  const [library, refRoot, newRoot, output, oldRoot] = args.map(a => path.resolve(a));
  for (const root of [library, refRoot, newRoot, oldRoot].filter(Boolean)) {
    if (!fs.statSync(root).isDirectory()) throw Error(root + ' doit être un dossier.');
    if (path.resolve(fs.realpathSync(path.dirname(output)),path.basename(output)).toLowerCase()
          .startsWith(fs.realpathSync(root).toLowerCase() + path.sep))
      throw Error('Choisir un rapport hors des bibliothèques.');
  }
  if (fs.existsSync(output)) throw Error('Le rapport existe déjà. Choisir un autre nom.');
  const files = new Set();
  const rows = families(library).sort().map(name => {
    const row = {name};
    for (const [k, dir] of Object.entries({ref: refRoot, current: newRoot, old: oldRoot})) {
      if (!dir) continue;
      const file = path.join(dir,name.replace(/\.rfa$/i, '.png'));
      if (fs.existsSync(file)) { files.add(file); row[k] = file; }
    }
    return row;
  });
  const temp = path.resolve(__dirname, '../../tmp');
  fs.mkdirSync(temp, {recursive:true});
  const folder = fs.mkdtempSync(path.join(temp,'measure-'));
  const exe = path.join(folder, 'MeasurePreviews.exe');
  let measured;
  try {
    execute(csc, ['/nologo','/noconfig','/nostdlib+','/langversion:latest','/target:exe','/out:' + exe,
      ...['mscorlib','System','System.Core','WindowsBase','PresentationCore'].map(name =>
        '/reference:' + path.join(frameworks, name + '.dll')),
      path.join(project,'Photo auto/PreviewBackground.cs'),path.join(__dirname,'MeasurePreviews.cs')]);
    measured = readAll(exe, [...files]);
  } finally {
    fs.rmSync(exe, {force:true});
    fs.rmdirSync(folder);
  }
  for (const row of rows) {
    for (const k of ['ref','old','current']) {
      if (!row[k]) continue;
      const file = row[k];
      const m = measured.get(file);
      row[k] = m.error ? m : {...m, data:fs.readFileSync(file).toString('base64')};
    }
    row.now = compare(row.ref,row.current);
    row.before = compare(row.ref,row.old);
    for (const k of ['ref','old','current']) if (row[k]) delete row[k].mask;
  }
  const template = fs.readFileSync(path.join(__dirname,'comparison.html'),'utf8');
  const data = JSON.stringify({rows, withOld:!!oldRoot}).replace(/</g,'\\u003c');
  fs.writeFileSync(output, template.replace('__DATA__', () => data), {flag:'wx'});
  console.log(JSON.stringify({ families:rows.length, references:rows.filter(r=>r.ref?.data).length,
    pairs:rows.filter(r=>r.now).length, warnings:rows.filter(r=>r.now?.flags.length).length,
    errors:rows.filter(r=>r.ref?.error||r.current?.error||r.old?.error).map(r=>r.name) }));
}

if (require.main === module) main(process.argv.slice(2));
module.exports = {match, compare};
