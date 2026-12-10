// Pub générale BIMaestro — 30 s, 4:5 (1080×1350). Voir SPEC.md.
// node gen.mjs → écrit index.html et compositions/*.html
import { writeFileSync } from "node:fs";

const W = 1080, H = 1350;
const f2 = (x) => +x.toFixed(2);
const SWEEP = 0.32;

// ---------- Plans de démonstration ----------
// [id, fichier, durée à l'écran, titre, étiquette, carte, [débuts dans le rush (un par look)]]
// carte : "wide" (rush 1000 px de large, hauteur h) ou "tall" (rush 476×1128 affiché à 620 de large)
const shots = [
  ["nav", "bimaestro.mp4", 3.2, "Tes familles <b>en 2 clics.</b>", "Navigateur de familles", { kind: "wide", vw: 1240, vh: 694, vx: -120 }, [0.0]],
  ["ros", "rosace.mp4", 3.4, "La rosace, <b>sous ton curseur.</b>", "Rosace de familles", { kind: "wide", vw: 1200, vh: 840, vx: -200 }, [1.6]],
  ["arb", "arbo.mp4", 5.6, "Ton arborescence,<br/><b>ton style.</b>", "Apparence du projet", { kind: "tall" }, [1.5, 6.8, 20.6, 26.6]],
  ["pro", "props.mp4", 4.2, "Des propriétés<br/><b>enfin lisibles.</b>", "Palette Propriétés", { kind: "tall" }, [1.0, 12.4, 32.6]],
  ["ia", "ia.mp4", 3.4, "L'IA crée<br/><b>tes familles.</b>", "Assistant familles IA", { kind: "ia" }, [0.3]],
];

const HOOK_LEN = 2.6;
const FEAT = 2.4;                       // début des démonstrations
let t = 0.0;
const S = shots.map(([id, file, dur, title, label, card, looks], i) => {
  const s = { i, id, file, dur, title, label, card, looks, start: f2(t) };
  t += dur;
  return s;
});
const FEAT_LEN = f2(t + 0.4);
const CURTAIN = f2(FEAT + t - 0.2), CURTAIN_LEN = 2.0;
const WALL = f2(CURTAIN + 1.2), WALL_LEN = 4.0;
const OUTRO = f2(WALL + WALL_LEN - 0.2), OUTRO_LEN = 2.9;
const TOTAL = f2(OUTRO + OUTRO_LEN);

// ---------- Accroche ----------
const hook = `<template>
  <style>
    #root { position: absolute; inset: 0; }
    #hk { position: absolute; left: 0; right: 0; top: 430px; text-align: center; }
    #hk-tag { display: inline-block; font-weight: 800; font-size: 34px; color: #0F5132; background: #fff; border: 3px solid #0F5132; padding: 8px 26px; border-radius: 999px; margin-bottom: 40px; }
    .hk-l { font-weight: 900; font-size: 150px; letter-spacing: -0.05em; line-height: 1.0; color: #111827; }
    #hk-l2 { color: #0F5132; margin-top: 10px; }
    #hk-mark { position: relative; display: inline-block; z-index: 0; }
    #hk-hl { position: absolute; left: -14px; right: -14px; bottom: 6px; height: 56px; background: #7FD6A6; border-radius: 10px; z-index: -1; transform-origin: 0 50%; }
  </style>
  <div id="root" data-composition-id="hook" data-width="${W}" data-height="${H}">
    <div id="hk">
      <div id="hk-tag">Pour Revit 2022 → 2027</div>
      <div id="hk-l1" class="hk-l">Ton Revit,</div>
      <div id="hk-l2" class="hk-l">en mode <span id="hk-mark">turbo.<span id="hk-hl"></span></span></div>
    </div>
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    tl.fromTo("#hk-tag", { opacity: 0, y: -20 }, { opacity: 1, y: 0, duration: 0.35, ease: "expo.out" }, 0.05);
    tl.fromTo("#hk-l1", { opacity: 1, y: 0 }, { opacity: 1, y: 0, duration: 0.1 }, 0);
    tl.fromTo("#hk-l2", { opacity: 0, y: 60 }, { opacity: 1, y: 0, duration: 0.45, ease: "expo.out" }, 0.45);
    tl.fromTo("#hk-hl", { scaleX: 0 }, { scaleX: 1, duration: 0.45, ease: "power3.inOut" }, 0.95);
    tl.fromTo("#hk", { x: 0, rotation: 0 }, { x: -1250, rotation: -5, duration: 0.42, ease: "expo.in", immediateRender: false }, ${f2(HOOK_LEN - 0.5)});
    window.__timelines["hook"] = tl;
  </script>
</template>
`;

// ---------- Démonstrations ----------
function geom(card) {
  if (card.kind === "wide") return { cw: 1000, ch: card.vh, left: 40, top: Math.round(330 + (880 - card.vh) / 2), vw: card.vw, vh: card.vh, vx: card.vx };
  if (card.kind === "tall") return { cw: 620, ch: 880, left: 230, top: 330, vw: 620, vh: 1469 };
  return { cw: 1000, ch: 563, left: 40, top: 500, vw: 1000, vh: 563 }; // ia (640×360 agrandi)
}
let css = "", html = "", js = "", track = 1;
const sweepTimes = [];
for (const s of S) {
  const g = geom(s.card);
  const n = s.looks.length, L = s.dur / n;
  const end = s.dur + 0.4;
  css += `#k${s.i} { left:${g.left}px; top:${g.top}px; width:${g.cw}px; height:${g.ch}px; }\n`;
  let vids = "";
  s.looks.forEach((m, k) => {
    const vs = f2(s.start + k * L - (k ? 0 : 0.1));
    const vd = f2(s.start + end - vs);
    vids += `      <video id="v${s.i}_${k}" class="clip media" src="assets/${s.file}" data-start="${Math.max(0, vs)}" data-duration="${vd}" data-media-start="${m}" data-track-index="${track++}" style="left:${g.vx || 0}px;width:${g.vw}px;height:${g.vh}px;z-index:${k + 1}" muted playsinline></video>\n`;
    if (k) {
      const at = f2(s.start + k * L);
      js += `    tl.fromTo("#v${s.i}_${k}", { clipPath: "inset(0% 0% 100% 0%)" }, { clipPath: "inset(0% 0% 0% 0%)", duration: ${SWEEP}, ease: "power3.inOut" }, ${at});\n`;
      js += `    tl.fromTo("#ln${s.i}", { y: 0, opacity: 1 }, { y: ${g.ch}, opacity: 1, duration: ${SWEEP}, ease: "power3.inOut", immediateRender: false }, ${at});\n`;
      js += `    tl.to("#ln${s.i}", { opacity: 0, duration: 0.03 }, ${f2(at + SWEEP)});\n`;
      sweepTimes.push(f2(FEAT + at));
    }
  });
  html += `    <div id="k${s.i}" class="card">
${vids}      <div id="ln${s.i}" class="line"></div>
      <div class="bar"></div>
    </div>
    <div id="h${s.i}" class="title"><div>${s.title}</div></div>
    <div id="p${s.i}" class="lab" style="top:${g.top + g.ch + 34}px"><span class="num">0${s.i + 1}</span>${s.label}</div>
`;
  const out = f2(s.start + s.dur - 0.1);
  js += `    tl.set("#k${s.i}", { x: 1250, rotation: 6 }, 0);
    tl.fromTo("#k${s.i}", { x: 1250, rotation: 6 }, { x: 0, rotation: 0, duration: 0.55, ease: "expo.out", immediateRender: false }, ${f2(s.start)});
    tl.fromTo("#h${s.i}", { opacity: 0, y: 40 }, { opacity: 1, y: 0, duration: 0.4, ease: "expo.out" }, ${f2(s.start + 0.1)});
    tl.fromTo("#p${s.i}", { opacity: 0, y: 24 }, { opacity: 1, y: 0, duration: 0.35, ease: "expo.out" }, ${f2(s.start + 0.25)});
`;
  if (s.i < S.length - 1) js += `    tl.to("#k${s.i}", { x: -1300, rotation: -6, duration: 0.42, ease: "expo.in" }, ${out});
    tl.to(["#h${s.i}", "#p${s.i}"], { opacity: 0, y: -30, duration: 0.25, ease: "power2.in" }, ${f2(out + 0.05)});
`;
}
const features = `<template>
  <style>
    #root { position: absolute; inset: 0; overflow: hidden; }
    .card { position: absolute; border-radius: 28px; overflow: hidden; background: #fff; box-shadow: 0 30px 80px rgba(17,24,39,.18), 0 0 0 3px #E5E7EB; }
    .media { position: absolute; left: 0; top: 0; object-fit: fill; }
    .bar { position: absolute; left: 0; top: 0; bottom: 0; width: 10px; background: #0F5132; z-index: 51; }
    .line { position: absolute; left: 0; right: 0; top: 0; height: 8px; background: #0F5132; box-shadow: 0 0 24px #7FD6A6; z-index: 50; opacity: 0; }
    .title { position: absolute; left: 40px; right: 40px; top: 92px; height: 200px; display: flex; align-items: center; justify-content: center; text-align: center; font-weight: 900; font-size: 84px; line-height: 1.02; letter-spacing: -0.045em; color: #111827; opacity: 0; }
    .title b { color: #0F5132; }
    .lab { position: absolute; left: 0; right: 0; text-align: center; font-weight: 800; font-size: 34px; color: #374151; opacity: 0; }
    .num { display: inline-block; background: #0F5132; color: #fff; font-weight: 900; font-size: 28px; padding: 4px 14px; border-radius: 999px; margin-right: 14px; vertical-align: 3px; }
${css}  </style>
  <div id="root" data-composition-id="features" data-width="${W}" data-height="${H}" data-layout-allow-overflow data-layout-allow-overlap>
${html}  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
${js}    window.__timelines["features"] = tl;
  </script>
</template>
`;

// ---------- Rideau ----------
const curtain = `<template>
  <style>
    #root { position: absolute; inset: 0; overflow: hidden; }
    #cu { position: absolute; left: 0; top: 0; width: ${W}px; height: ${H}px; background: #0F5132; display: flex; align-items: center; justify-content: center; }
    #cu-line { position: absolute; left: 0; right: 0; top: 0; height: 10px; background: #7FD6A6; box-shadow: 0 0 30px #7FD6A6; }
    #cu-t { color: #fff; font-weight: 900; font-size: 120px; letter-spacing: -0.045em; text-align: center; line-height: 1.02; }
    #cu-t b { color: #7FD6A6; }
  </style>
  <div id="root" data-composition-id="curtain" data-width="${W}" data-height="${H}">
    <div id="cu"><div id="cu-line"></div><div id="cu-t">Et c'est<br/><b>pas tout.</b></div></div>
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    tl.fromTo("#cu", { y: ${H} }, { y: 0, duration: 0.38, ease: "power3.inOut" }, 0);
    tl.fromTo("#cu-t", { opacity: 0, y: 60 }, { opacity: 1, y: 0, duration: 0.4, ease: "expo.out" }, 0.25);
    tl.to("#cu", { y: -${H + 10}, duration: 0.4, ease: "power3.inOut" }, 1.5);
    window.__timelines["curtain"] = tl;
  </script>
</template>
`;

// ---------- Mur d'outils (vrais noms de boutons du ruban) ----------
const tools = [
  "Auto Réservation", "Export DWG", "Qui a fait ça ??", "Clash 3D", "Rendu plan IA", "Purge",
  "Calcul des canalisations", "Bride auto", "Export de nomenclature", "Gestion Excel", "Analyse de poids",
  "Audit texte IA", "Phases rapides", "Surcharges", "Organisateur", "Temps par projet", "Suivi maquette",
  "Dynamo Auto", "Face 3D", "Peinture", "Correction de texte IA", "Trad. IA", "Sélection d'éléments", "Ouvrir la vue",
];
const green = new Set([0, 2, 4, 6, 10, 16, 21]);
const order = tools.map((_, i) => (i * 7) % tools.length); // ordre d'apparition dispersé, déterministe
const chips = tools.map((n, i) => `      <span id="c${i}" class="chip${green.has(i) ? " g" : ""}">${n}</span>`).join("\n");
let wjs = "";
order.forEach((ci, k) => {
  wjs += `    tl.fromTo("#c${ci}", { opacity: 0, scale: 0.5, y: 30 }, { opacity: 1, scale: 1, y: 0, duration: 0.35, ease: "back.out(2)" }, ${f2(0.75 + k * 0.055)});\n`;
});
const WALL_POP = [0.15, 0.75, 1.3, 1.9];
const wall = `<template>
  <style>
    #root { position: absolute; inset: 0; overflow: hidden; }
    #wl { position: absolute; left: 0; right: 0; top: 0; bottom: 0; }
    #wl-t { position: absolute; left: 0; right: 0; top: 120px; text-align: center; font-weight: 900; font-size: 120px; letter-spacing: -0.05em; line-height: 1.0; color: #111827; }
    #wl-t b { color: #0F5132; }
    #wl-n { display: inline-block; min-width: 260px; text-align: right; font-variant-numeric: tabular-nums; }
    #chips { position: absolute; left: 50px; right: 50px; top: 430px; display: flex; flex-wrap: wrap; justify-content: center; gap: 18px 16px; }
    .chip { display: inline-block; font-weight: 800; font-size: 36px; color: #111827; background: #fff; padding: 14px 26px; border-radius: 999px; box-shadow: 0 10px 26px rgba(17,24,39,.10), 0 0 0 2px #D1D5DB; opacity: 0; }
    .chip.g { background: #0F5132; color: #fff; box-shadow: 0 10px 26px rgba(15,81,50,.30), 0 0 0 4px #7FD6A6; }
  </style>
  <div id="root" data-composition-id="wall" data-width="${W}" data-height="${H}" data-layout-allow-overflow>
    <div id="wl">
      <div id="wl-t"><span id="wl-n">+40</span> outils.<br/><b>1 seul onglet.</b></div>
      <div id="chips">
${chips}
      </div>
    </div>
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    const cnt = { v: 0 };
    tl.fromTo("#wl-t", { opacity: 0, y: 50 }, { opacity: 1, y: 0, duration: 0.45, ease: "expo.out" }, 0.1);
    tl.fromTo(cnt, { v: 0 }, { v: 40, duration: 1.6, ease: "power2.out", onUpdate: () => { document.querySelector("#wl-n").textContent = "+" + Math.round(cnt.v); } }, 0.1);
${wjs}    tl.to("#wl", { x: -1250, rotation: -4, duration: 0.42, ease: "expo.in" }, ${f2(WALL_LEN - 0.55)});
    window.__timelines["wall"] = tl;
  </script>
</template>
`;

// ---------- Fin ----------
const outro = `<template>
  <style>
    #root { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 28px; }
    #ot-logo { width: 300px; height: 300px; border-radius: 64px; background: #fff; padding: 28px; object-fit: contain; box-shadow: 0 30px 80px rgba(17,24,39,.18), 0 0 0 2px #E5E7EB; }
    #ot-name { color: #111827; font-weight: 900; font-size: 120px; letter-spacing: -0.045em; line-height: 1; }
    #ot-sub { color: #fff; background: #0F5132; font-weight: 800; font-size: 42px; padding: 16px 34px; border-radius: 999px; box-shadow: 0 0 0 6px #7FD6A6; }
    #ot-url { color: #6B7280; font-weight: 800; font-size: 40px; margin-top: 18px; }
    #ot-url b { color: #111827; }
  </style>
  <div id="root" data-composition-id="outro" data-width="${W}" data-height="${H}">
    <img id="ot-logo" src="assets/logo.png" alt="BIMaestro" />
    <div id="ot-name">BIMaestro</div>
    <div id="ot-sub">Le plugin Revit qui bosse pour toi</div>
    <div id="ot-url">À télécharger sur <b>bimaestro.fr</b></div>
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    tl.fromTo("#ot-logo", { scale: 0.4, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.5, ease: "back.out(1.8)" }, 0);
    tl.fromTo("#ot-name", { y: 40, opacity: 0 }, { y: 0, opacity: 1, duration: 0.4, ease: "expo.out" }, 0.2);
    tl.fromTo("#ot-sub", { y: 30, opacity: 0 }, { y: 0, opacity: 1, duration: 0.4, ease: "expo.out" }, 0.38);
    tl.fromTo("#ot-url", { y: 20, opacity: 0 }, { y: 0, opacity: 1, duration: 0.4, ease: "expo.out" }, 0.6);
    window.__timelines["outro"] = tl;
  </script>
</template>
`;

// ---------- Sons ----------
const sfx = [];
const add = (kind, at) => sfx.push([kind, f2(at)]);
add("pop", 0.1); add("pop", 0.5); add("click", 1.0);
add("whoosh", HOOK_LEN - 0.5);
for (const s of S) add("whoosh", FEAT + s.start);
for (const at of sweepTimes) add("click", at);
add("whoosh", CURTAIN); add("pop", CURTAIN + 0.3);
add("whoosh", WALL + 0.45);
WALL_POP.forEach((d) => add("pop", WALL + 0.5 + 0.75 + d * 0.6));
add("whoosh", WALL + WALL_LEN - 0.55);
add("pop", OUTRO + 0.05); add("pop", OUTRO + 0.45);
const VOL = { click: 0.8, whoosh: 0.7, pop: 0.45 };
const LEN = { click: 0.37, whoosh: 0.6, pop: 0.6 };
const audio = sfx
  .sort((a, b) => a[1] - b[1])
  .map(([k, at], i) => `      <audio id="sx${i}" class="clip" src="assets/sfx/${k === "whoosh" ? "whoosh" : k}.mp3" data-start="${at}" data-duration="${LEN[k]}" data-track-index="${10 + (i % 3)}" data-volume="${VOL[k]}"></audio>`)
  .join("\n");

const host = (id, start, dur, ti, z) =>
  `      <div id="${id}" data-composition-id="${id}" data-composition-src="compositions/${id}.html" data-start="${start}" data-duration="${dur}" data-track-index="${ti}" data-track-kind="graphics" data-width="${W}" data-height="${H}"${z ? ` style="z-index:${z}"` : ""}></div>`;

const index = `<!doctype html>
<html lang="fr">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=${W}, height=${H}" />
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>
    <style>
      * { margin: 0; padding: 0; box-sizing: border-box; }
      html, body { width: ${W}px; height: ${H}px; overflow: hidden; background: #FFFFFF; }
      #root { position: relative; width: 100%; height: 100%; font-family: Inter; }
      #bg { position: absolute; inset: 0; background: #FFFFFF; }
      #bg-dots { position: absolute; inset: 0; background-image: radial-gradient(#E5E7EB 2px, transparent 2px); background-size: 40px 40px; opacity: .7; }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="${TOTAL}" data-width="${W}" data-height="${H}">
      <div id="bg"></div>
      <div id="bg-dots"></div>
${host("hook", 0, HOOK_LEN, 1)}
${host("features", FEAT, FEAT_LEN, 2)}
${host("curtain", CURTAIN, CURTAIN_LEN, 3, 50)}
${host("wall", WALL, WALL_LEN, 1)}
${host("outro", OUTRO, OUTRO_LEN, 2)}
${audio}
    </div>
    <script>
      window.__timelines["main"] = gsap.timeline({ paused: true });
    </script>
  </body>
</html>
`;

writeFileSync("index.html", index);
writeFileSync("compositions/hook.html", hook);
writeFileSync("compositions/features.html", features);
writeFileSync("compositions/curtain.html", curtain);
writeFileSync("compositions/wall.html", wall);
writeFileSync("compositions/outro.html", outro);
console.log({ FEAT_LEN, CURTAIN, WALL, OUTRO, TOTAL, sweeps: sweepTimes });
