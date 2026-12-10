// Recompile BIMaestro et installe la build dans tes Revit locaux.
//   node scripts/deploy-local.mjs [2023 2024 2025 2026 2027]
// Même principe qu'InstallWelcomeBuild.ps1 : copie dans un nouveau dossier
// %LOCALAPPDATA%\BIMaestro\Bin\Revit<ver>-Build-<hash>, puis le manifeste .addin y pointe
// (sauvegarde .before-build-*.bak). Aucun fichier verrouillé par un Revit ouvert n'est écrasé ;
// la nouvelle version est prise au prochain démarrage de Revit.
// Processus directs, sans shell (voir AGENTS.md).
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const project = path.join(repo, "BIMaestro");
const versions = process.argv.slice(2).length ? process.argv.slice(2) : ["2023", "2024", "2025", "2026", "2027"];
const msbuild = "C:\\Program Files\\Microsoft Visual Studio\\2022\\Community\\MSBuild\\Current\\Bin\\MSBuild.exe";
const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);

function run(exe, args) {
  const r = spawnSync(exe, args, { cwd: project, shell: false, windowsHide: true, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const out = (r.stdout ?? "") + (r.stderr ?? "");
  const errors = [...new Set(out.split(/\r?\n/).filter((l) => / error /.test(l)))];
  if (r.status !== 0) throw new Error(`${path.basename(exe)} a échoué :\n${errors.slice(0, 15).join("\n") || out.slice(-3000)}`);
}

function copyTree(src, dest) {
  if (fs.statSync(src).isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const name of fs.readdirSync(src)) copyTree(path.join(src, name), path.join(dest, name));
  } else fs.copyFileSync(src, dest);
}

for (const version of versions) {
  let output;
  if (version === "2023" || version === "2024") {
    const configuration = version === "2023" ? "Release" : "Release2024";
    run(msbuild, ["BIMaestro.csproj", `-p:Configuration=${configuration}`, "-v:minimal", "-nologo"]);
    output = path.join(project, "bin", configuration);
  } else {
    run("dotnet", ["build", "BIMaestro.Revit2025.csproj", "-c", "Release", `-p:RevitVersion=${version}`,
      `-p:IntermediateOutputPath=obj/Release${version}/`, "-v", "minimal", "-nologo"]);
    output = path.join(project, "bin", `Revit${version}`, "Release");
  }
  const dll = path.join(output, "BIMaestro.dll");
  const hash = crypto.createHash("sha256").update(fs.readFileSync(dll)).digest("hex").slice(0, 12).toUpperCase();
  const destination = path.join(process.env.LOCALAPPDATA, "BIMaestro", "Bin", `Revit${version}-Build-${hash}`);
  copyTree(output, destination);
  const installed = path.join(destination, "BIMaestro.dll");
  if (crypto.createHash("sha256").update(fs.readFileSync(installed)).digest("hex").slice(0, 12).toUpperCase() !== hash)
    throw new Error(`Copie incorrecte pour ${version}`);

  const manifest = path.join(process.env.APPDATA, "Autodesk", "Revit", "Addins", version, "BIMaestro.addin");
  const xml = fs.readFileSync(manifest, "utf8");
  if ((xml.match(/<Assembly>[^<]*<\/Assembly>/g) || []).length !== 1) throw new Error(`Manifeste inattendu : ${manifest}`);
  fs.writeFileSync(`${manifest}.before-build-${stamp}.bak`, xml);
  fs.writeFileSync(manifest, xml.replace(/<Assembly>[^<]*<\/Assembly>/, `<Assembly>${installed}</Assembly>`));
  console.log(`Revit ${version} → ${installed}`);
}
