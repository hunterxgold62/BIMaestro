// Analyse les journaux du banc d'essai.
//   node scripts/perf-test/analyze.mjs <dossier output/perf-test>
// Lit chaque <version>-<mode>/perf.tsv et écrit rapport.md dans le dossier.
import fs from "node:fs";
import path from "node:path";

const root = process.argv[2] ?? "output/perf-test";
const runs = fs.readdirSync(root, { withFileTypes: true })
  .filter((d) => d.isDirectory() && fs.existsSync(path.join(root, d.name, "perf.tsv")))
  .map((d) => d.name).sort();

const parse = (file) => fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map((l) => {
  const [time, kind, start, dur, ...name] = l.split("\t");
  return { time, kind, start: +start, dur: +dur, name: name.join("\t") };
});
const category = (label) => {
  if (label.startsWith("family open")) return "Ouvrir une famille";
  if (label.startsWith("family close")) return "Fermer une famille";
  if (label.startsWith("switch")) return "Revenir au projet / changer de projet";
  if (label.startsWith("view ")) return "Changer de vue";
  if (label.startsWith("edit famille")) return "Modifier une famille";
  if (label.startsWith("edit projet")) return "Modifier le projet";
  if (label.startsWith("open")) return "Ouvrir un projet";
  return null;
};
// Top-level BIMaestro work only (sub-steps are nested inside the *.Total records).
const isTop = (n) => n.endsWith(".Total") || n.startsWith("Idling.") || n.startsWith("Minuterie.");
const f = (ms) => (ms >= 1000 ? (ms / 1000).toFixed(1) + " s" : Math.round(ms) + " ms");
const pct = (arr, p) => { if (!arr.length) return 0; const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };

const summary = {};
let md = `# Banc d'essai BIMaestro — ${new Date().toLocaleString("fr-FR")}\n\n`;
for (const run of runs) {
  const rows = parse(path.join(root, run, "perf.tsv"));
  const info = rows.find((r) => r.kind === "I")?.name ?? "";
  const steps = rows.filter((r) => r.kind === "S" && r.name !== "END");
  const handlers = rows.filter((r) => r.kind === "H");
  const stalls = rows.filter((r) => r.kind === "F");
  const errors = rows.filter((r) => r.kind === "E");
  const dialogs = rows.filter((r) => r.kind === "D");
  md += `## ${run}\n\n${info}\n\n${steps.length} étapes, ${errors.length} erreurs, ${dialogs.length} dialogues fermés automatiquement.\n\n`;

  // Per step: window = from its start to the next step's start.
  const perCat = {};
  steps.forEach((s, i) => {
    const end = i + 1 < steps.length ? steps[i + 1].start : s.start + s.dur + 3000;
    const cat = category(s.name);
    if (!cat) return;
    const inWin = (r) => r.start >= s.start && r.start < end;
    const bim = handlers.filter((h) => inWin(h) && isTop(h.name)).reduce((a, h) => a + h.dur, 0);
    const frozen = stalls.filter(inWin);
    const stallSum = frozen.reduce((a, h) => a + h.dur, 0);
    const stallMax = frozen.reduce((a, h) => Math.max(a, h.dur), 0);
    (perCat[cat] ??= []).push({ name: s.name, wall: s.dur, bim, stallSum, stallMax });
  });
  summary[run] = perCat;
  md += "| Action | Nb | Durée Revit (médiane / max) | Travail BIMaestro (médiane / max) | Gel UI après coup (max) |\n|---|---|---|---|---|\n";
  for (const [cat, list] of Object.entries(perCat)) {
    md += `| ${cat} | ${list.length} | ${f(pct(list.map((x) => x.wall), 0.5))} / ${f(Math.max(...list.map((x) => x.wall)))} | ${f(pct(list.map((x) => x.bim), 0.5))} / ${f(Math.max(...list.map((x) => x.bim)))} | ${f(Math.max(...list.map((x) => x.stallMax)))} |\n`;
  }

  // Per handler.
  const byName = {};
  for (const h of handlers) (byName[h.name] ??= []).push(h.dur);
  const ranked = Object.entries(byName).map(([n, d]) => ({ n, count: d.length, sum: d.reduce((a, b) => a + b, 0), max: Math.max(...d), p95: pct(d, 0.95) }))
    .sort((a, b) => b.sum - a.sum);
  if (ranked.length) {
    md += "\n**Traitements BIMaestro (≥ 2 ms), par temps total :**\n\n| Traitement | Appels | Total | p95 | Max |\n|---|---|---|---|---|\n";
    for (const r of ranked.slice(0, 25)) md += `| ${r.n} | ${r.count} | ${f(r.sum)} | ${f(r.p95)} | ${f(r.max)} |\n`;
  }

  // Worst freezes with what ran inside them.
  const worst = [...stalls].sort((a, b) => b.dur - a.dur).slice(0, 12);
  if (worst.length) {
    md += "\n**Plus longs gels de l'interface :**\n\n| Gel | Pendant l'étape | BIMaestro dans ce gel |\n|---|---|---|\n";
    for (const st of worst) {
      const stepOf = [...steps].reverse().find((s) => s.start <= st.start);
      const inside = handlers.filter((h) => h.start < st.start + st.dur && h.start + h.dur > st.start && isTop(h.name))
        .map((h) => `${h.name} ${f(h.dur)}`);
      md += `| ${f(st.dur)} | ${stepOf?.name ?? "démarrage"} | ${inside.join(", ") || "—"} |\n`;
    }
  }
  if (errors.length) md += "\n**Erreurs :**\n\n" + errors.slice(0, 15).map((e) => "- " + e.name).join("\n") + "\n";
  if (dialogs.length) md += "\n**Dialogues :** " + [...new Set(dialogs.map((d) => d.name.replace("dialogue ", "")))].join(", ") + "\n";
  md += "\n";
}

// BIMaestro vs baseline, per version.
const versions = [...new Set(runs.map((r) => r.split("-")[0]))];
for (const v of versions) {
  const a = summary[`${v}-bimaestro`], b = summary[`${v}-baseline`];
  if (!a || !b) continue;
  md += `## ${v} : avec BIMaestro vs Revit seul\n\n| Action | Revit seul (médiane) | Avec BIMaestro (médiane) | Écart |\n|---|---|---|---|\n`;
  for (const cat of Object.keys(a)) {
    if (!b[cat]) continue;
    const total = (l) => pct(l.map((x) => x.wall + Math.max(0, x.stallSum)), 0.5);
    const ta = total(a[cat]), tb = total(b[cat]);
    md += `| ${cat} | ${f(tb)} | ${f(ta)} | ${ta - tb >= 0 ? "+" : ""}${f(ta - tb)} |\n`;
  }
  md += "\n";
}
fs.writeFileSync(path.join(root, "rapport.md"), md);
console.log(md);
