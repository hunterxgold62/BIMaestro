// Lance une session Revit pilotée par le banc d'essai BIMaestro et attend la fin.
//   node scripts/perf-test/run.mjs <2025|2026|2027> <bimaestro|baseline> [nbFamilles] [dossierSortie]
// Prérequis : node scripts/perf-test/build.mjs <version>.
// - Données BIMaestro : copie bac à sable (préférences + journal), jamais le vrai journal du temps.
// - Le manifeste BIMaestro.addin de la version est remis en place dès que Revit a chargé l'add-in.
// - Processus directs, sans shell (voir AGENTS.md).
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [version = "2026", mode = "bimaestro", familyArg = "24", outArg] = process.argv.slice(2);
const familyCount = Number(familyArg);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const outRoot = outArg ?? path.join(repo, "output", "perf-test");
// BIMAESTRO_PERFTEST_DLL / _LABEL : tester une autre build (ex. une ancienne version greffée).
const runDir = path.join(outRoot, `${version}-${process.env.BIMAESTRO_PERFTEST_LABEL ?? mode}`);
const dll = process.env.BIMAESTRO_PERFTEST_DLL ?? path.join(repo, "BIMaestro", "bin", `Revit${version}`, "PerfTest", "BIMaestro.dll");
const addin = path.join(process.env.APPDATA, "Autodesk", "Revit", "Addins", version, "BIMaestro.addin");
const revitExe = `C:\\Program Files\\Autodesk\\Revit ${version}\\Revit.exe`;
const realData = path.join(os.homedir(), "OneDrive", "Documents", "BIMaestro_Revit");

if (!fs.existsSync(dll)) throw new Error(`DLL absente : ${dll} (lancer build.mjs ${version})`);
fs.rmSync(runDir, { recursive: true, force: true });
fs.mkdirSync(runDir, { recursive: true });

// fs.cpSync fait planter Node 22 sous Windows sur ces dossiers : copie fichier par fichier.
function copyTree(src, dest) {
  if (fs.statSync(src).isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const name of fs.readdirSync(src)) copyTree(path.join(src, name), path.join(dest, name));
  } else fs.copyFileSync(src, dest);
}

// 1. Bac à sable : préférences et journal copiés (le coût réel d'écriture Excel reste mesuré).
const sandboxDocs = path.join(runDir, "Documents");
const sandboxData = path.join(sandboxDocs, "BIMaestro_Revit");
fs.mkdirSync(sandboxData, { recursive: true });
for (const item of ["SauvegardePréférence", "License", "Historique_Temps_Revit.xlsx", "TimeTracking.xml", ".bimaestro-migration-v1"]) {
  const src = path.join(realData, item);
  if (fs.existsSync(src)) copyTree(src, path.join(sandboxData, item));
}
// Versions ≤ 1.0.6.4 lisent leurs préférences dans Documents\RevitLogs.
copyTree(path.join(sandboxData, "SauvegardePréférence"), path.join(sandboxDocs, "RevitLogs", "SauvegardePréférence"));

// 2. Modèles : copies modifiables des exemples Autodesk.
const samples = `C:\\Program Files\\Autodesk\\Revit ${version}\\Samples`;
const models = path.join(runDir, "Modeles");
fs.mkdirSync(models, { recursive: true });
const copyModel = (name) => {
  const dest = path.join(models, name);
  fs.copyFileSync(path.join(samples, name), dest);
  fs.chmodSync(dest, 0o666);
  return dest;
};
const arch = copyModel("Snowdon Towers Sample Architectural.rvt");
const hvac = copyModel("Snowdon Towers Sample HVAC.rvt");

// 3. Familles : les plus lourdes + un échantillon régulier de la bibliothèque française.
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.toLowerCase().endsWith(".rfa") ? [path.join(dir, e.name)] : []);
const library = path.join(`C:\\ProgramData\\Autodesk\\RVT ${version}`, "Libraries", "French");
const all = walk(library).sort();
const heavy = [...all].sort((a, b) => fs.statSync(b).size - fs.statSync(a).size).slice(0, Math.ceil(familyCount / 3));
const rest = all.filter((f) => !heavy.includes(f));
const step = Math.max(1, Math.floor(rest.length / (familyCount - heavy.length)));
const families = [...heavy, ...rest.filter((_, i) => i % step === 0).slice(0, familyCount - heavy.length)];

// 4. Scénario.
const lines = [`open|${arch}`, "views|6", "edit", `open|${hvac}`, "views|3", `switch|${arch}`];
families.forEach((f, i) => {
  lines.push(`family|${f}`);
  if (i % 8 === 7) lines.push("views|2", "edit", `switch|${hvac}`, `switch|${arch}`);
});
lines.push("wait|5000", "exit");
const scenario = path.join(runDir, "scenario.txt");
fs.writeFileSync(scenario, lines.join("\n") + "\n");
const tsv = path.join(runDir, "perf.tsv");

// 5. Manifeste : pointer vers la DLL de test le temps du chargement.
const originalAddin = fs.readFileSync(addin, "utf8");
const backup = addin + ".perftest-bak";
fs.writeFileSync(backup, originalAddin);
let restored = false;
const restoreAddin = () => {
  if (restored) return;
  fs.writeFileSync(addin, originalAddin);
  fs.rmSync(backup, { force: true });
  restored = true;
  console.log("Manifeste BIMaestro.addin restauré.");
};
process.on("exit", restoreAddin);
process.on("SIGINT", () => { restoreAddin(); process.exit(130); });
fs.writeFileSync(addin, originalAddin.replace(/<Assembly>[^<]*<\/Assembly>/, `<Assembly>${dll}</Assembly>`));

const env = {
  ...process.env,
  BIMAESTRO_PERFTEST: scenario,
  BIMAESTRO_PERFTEST_OUT: tsv,
  BIMAESTRO_PERFTEST_DOCUMENTS: sandboxDocs,
  BIMAESTRO_PERFTEST_BASELINE: mode === "baseline" ? "1" : "0",
};
console.log(`Revit ${version} (${mode}), ${families.length} familles → ${runDir}`);
const started = Date.now();
const revit = spawn(revitExe, ["/language", "FRA"], { env, shell: false, detached: false, stdio: "ignore" });
let exited = false;
revit.on("exit", (code) => { exited = true; console.log(`Revit terminé (code ${code}) après ${Math.round((Date.now() - started) / 1000)} s`); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = () => (fs.existsSync(tsv) ? fs.readFileSync(tsv, "utf8") : "");
let lastSize = -1, lastChange = Date.now(), endSeen = 0;
while (!exited) {
  await sleep(3000);
  const text = read();
  if (!restored && text.includes("\tI\t")) restoreAddin();
  if (!restored && Date.now() - started > 4 * 60_000) { restoreAddin(); console.log("Add-in jamais chargé ?"); }
  if (text.length !== lastSize) { lastSize = text.length; lastChange = Date.now(); }
  const steps = (text.match(/\tS\t/g) || []).length;
  process.stdout.write(`\r${Math.round((Date.now() - started) / 1000)} s, ${steps} étapes   `);
  if (text.includes("\tEND") && !endSeen) endSeen = Date.now();
  const stuck = Date.now() - lastChange > 6 * 60_000;
  const late = endSeen && Date.now() - endSeen > 90_000;
  if (stuck || late || Date.now() - started > 75 * 60_000) {
    console.log(stuck ? "\nPlus aucune activité depuis 6 min : arrêt forcé." : "\nArrêt forcé de Revit.");
    spawn("taskkill", ["/PID", String(revit.pid), "/T", "/F"], { shell: false, windowsHide: true });
    await sleep(5000);
    break;
  }
}
restoreAddin();
console.log(`\nRésultat : ${tsv}`);
