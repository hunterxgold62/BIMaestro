// Compile la version « banc d'essai » de BIMaestro (BIMAESTRO_PERFTEST) pour une version de Revit.
//   node scripts/perf-test/build.mjs 2026 [Dossier]
// Sortie séparée : BIMaestro/bin/Revit<ver>/PerfTest*/ — ne touche pas la release.
// Processus direct, sans shell (voir AGENTS.md).
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const version = process.argv[2] ?? "2026";
const folder = process.argv[3] ?? "PerfTest";
const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "BIMaestro");
const args = [
  "build", "BIMaestro.Revit2025.csproj", "-c", "Release",
  `-p:RevitVersion=${version}`, "-p:BimaestroPerfTest=true",
  `-p:OutputPath=bin/Revit${version}/${folder}/`, `-p:IntermediateOutputPath=obj/PerfTest${version}/`,
  "-v", "minimal", "-nologo",
];
const p = spawn("dotnet", args, { cwd: repo, shell: false, windowsHide: true });
let out = "";
p.stdout.on("data", (d) => (out += d));
p.stderr.on("data", (d) => (out += d));
p.on("exit", (code) => {
  const lines = out.split(/\r?\n/).filter((l) => / error |->|échec|failed/i.test(l));
  console.log([...new Set(lines)].slice(-30).join("\n"));
  console.log("exit", code);
  process.exit(code ?? 1);
});
