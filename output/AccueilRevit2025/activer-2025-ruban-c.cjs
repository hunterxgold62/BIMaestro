// Activation unique de la version Ruban C Revit 2025. Aucun processus enfant.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const source = path.resolve(__dirname, '../../tmp/AccueilRevit/BIMaestro/bin/Revit2025/AccueilC');
const dest = path.resolve(process.env.LOCALAPPDATA || path.join(require('node:os').homedir(), 'AppData', 'Local'), 'BIMaestro/Bin/Revit2025-Accueil-D04B4AE97C89');
const manifest = path.resolve(process.env.APPDATA || path.join(require('node:os').homedir(), 'AppData', 'Roaming'), 'Autodesk/Revit/Addins/2025/BIMaestro.addin');
const backup = manifest + '.avant-accueil-D04B4AE97C89.bak';
const previous = '12D1F47DD8EEE9997DDEA03A83BD20E89E99AD6D788800ABAD16B59E322F29DB';
const hash = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex').toUpperCase();
const check = (v, message) => { if (!v) throw new Error(message); };
check(hash(manifest) === previous, 'Manifeste modifié depuis la vérification');
check(hash(path.join(source,'BIMaestro.dll')) === 'D04B4AE97C89BAEF74245B7F3FC6ABB74692FB6F69A87908F78ADC0B61137753', 'Version inattendue');
const original = fs.readFileSync(manifest, 'utf8');
const xml = original.replace(/<Assembly>[^<]+<\/Assembly>/, '<Assembly>' + path.join(dest,'BIMaestro.dll') + '</Assembly>');
check(xml !== original && !fs.existsSync(dest) && !fs.existsSync(backup), 'Vérifier la destination et le manifeste');
const entries = fs.readdirSync(source,{recursive:true,withFileTypes:true});
check(entries.every(e => e.isDirectory() || e.isFile()), 'Contenu inattendu');
const files = entries.filter(e => e.isFile());
check(files.length === 283, 'Dossier de compilation incomplet');
fs.copyFileSync(manifest, backup, fs.constants.COPYFILE_EXCL);
check(hash(backup) === previous, 'Sauvegarde non conforme');
fs.mkdirSync(dest);
for (const e of files) {
  const file = path.join(e.parentPath,e.name);
  const target = path.join(dest,path.relative(source,file));
  fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.copyFileSync(file,target,fs.constants.COPYFILE_EXCL);
  check(hash(target) === hash(file),'Copie non conforme '+target);
}
const temp = manifest+'.accueil-D04B4AE97C89.tmp';
fs.writeFileSync(temp,xml,{flag:'wx'});
check(fs.readFileSync(temp,'utf8')===xml && hash(manifest)===previous,'Manifeste non conforme');
fs.renameSync(temp,manifest);
check(fs.readFileSync(manifest,'utf8')===xml,'Activation non confirmée');
console.log('Revit 2025 : '+files.length+' fichiers vérifiés. Manifeste activé. Sauvegarde : '+backup);
