// Vidéo « Battle Navigateur de familles » — LinkedIn 4:5 (1080×1350).
// 1) Course chrono : Revit seul (Charger la famille) contre Revit + BIMaestro (Navigateur), même accélération ×3.
// 2) Rideau « Et c'est pas tout. »  3) Trois cartes : Recherche, Favoris & collections, Rosace.  4) Logo.
// Rushes : Videos/2026-12-01 13-50-13.mp4 (prise 1) et 13-59-33.mp4 (prise 2), découpés par ffmpeg (voir README).
// node gen.mjs → écrit index.html et compositions/*.html
import { writeFileSync } from "node:fs";

const SPEED = 3;
const RS = 1.0;                       // départ de la course
const REV_REAL = 23.6, BIM_REAL = 9.75; // secondes réelles conservées (sans mise à niveau). Revit seul : prise du 2026-12-03 09-14-47 (9,3–23,3 + 24,6–34,2)
const REV = +(REV_REAL / SPEED).toFixed(2), BIM = +(BIM_REAL / SPEED).toFixed(2);
const BIM_END = +(RS + BIM).toFixed(2), REV_END = +(RS + REV).toFixed(2);
const RACE = +(REV_END + 2.3).toFixed(2);    // fin du plan course (le rideau le recouvre)
const CURTAIN = +(RACE - 0.5).toFixed(2), CURTAIN_LEN = 1.95;
const FEAT = +(CURTAIN + 1.5).toFixed(2);

// [fichier, durée active à l'écran, titre, légende]
const chapters = [
  ["recherche", 3.64, "Cherche.", "Tape « porte », <b>c'est trouvé.</b>"],
  ["favoris", 4.14, "Favoris & collections.", "Coche, <b>ajoute à ta collection.</b>"],
  ["rosace", 6.83, "La rosace.", "Tes familles <b>sous le curseur.</b>"],
];
let t = 0.1;
const ch = chapters.map(([f, act, title, cap], i) => {
  const c = { i, f, title, cap, start: +t.toFixed(2), len: +(act + 1.0).toFixed(2) };
  t += c.len;
  return c;
});
const FEAT_LEN = +(t + 0.1).toFixed(2);
const OUTRO = +(FEAT + FEAT_LEN).toFixed(2), OUTRO_LEN = 2.8;
const TOTAL = +(OUTRO + OUTRO_LEN).toFixed(2);
const f2 = (x) => +x.toFixed(2);

// ---------- Course ----------
const race = `<template>
  <style>
    #root { position: absolute; inset: 0; }
    .card { position: absolute; left: 40px; width: 1000px; height: 560px; border-radius: 26px; overflow: hidden; background: #fff; }
    #cr { top: 138px; box-shadow: 0 30px 80px rgba(17,24,39,.16), 0 0 0 2px #D1D5DB; }
    #cb { top: 730px; box-shadow: 0 30px 80px rgba(17,24,39,.2), 0 0 0 6px #0F5132; }
    .media { position: absolute; left: 0; top: 0; width: 1000px; height: 560px; }
    .pill { position: absolute; top: 18px; left: 18px; z-index: 20; font-weight: 900; font-size: 34px; padding: 8px 22px; border-radius: 999px; }
    #pr { background: #E5E7EB; color: #374151; box-shadow: 0 6px 18px rgba(17,24,39,.15); }
    #pb { background: #0F5132; color: #fff; box-shadow: 0 6px 18px rgba(15,81,50,.35); }
    .timer { position: absolute; top: 18px; right: 18px; z-index: 20; min-width: 150px; text-align: center; background: #111827; color: #fff; font-weight: 900; font-size: 40px; padding: 6px 22px; border-radius: 16px; font-variant-numeric: tabular-nums; }
    .stamp { position: absolute; left: 0; right: 0; top: 50%; margin-top: -70px; z-index: 30; text-align: center; opacity: 0; }
    .stamp span { display: inline-block; font-weight: 900; font-size: 84px; letter-spacing: -0.03em; padding: 14px 44px; border-radius: 28px; }
    #sb span { background: #0F5132; color: #fff; box-shadow: 0 0 0 8px #7FD6A6, 0 30px 70px rgba(15,81,50,.45); }
    #sr span { background: #fff; color: #111827; box-shadow: 0 0 0 4px #D1D5DB, 0 30px 70px rgba(17,24,39,.3); }
    #veil { position: absolute; inset: 0; background: rgba(17,24,39,.35); z-index: 25; opacity: 0; }
    #vs { position: absolute; left: 495px; top: 669px; width: 90px; height: 90px; border-radius: 50%; background: #111827; color: #fff; font-weight: 900; font-size: 36px; display: flex; align-items: center; justify-content: center; z-index: 40; box-shadow: 0 0 0 6px #fff; }
    .title { position: absolute; top: 42px; left: 30px; right: 30px; text-align: center; font-weight: 900; font-size: 60px; letter-spacing: -0.035em; color: #111827; white-space: nowrap; opacity: 0; }
    .title b { color: #0F5132; }
    #speed { position: absolute; left: 0; right: 0; top: 1302px; text-align: center; font-weight: 700; font-size: 28px; color: #6B7280; }
  </style>
  <div id="root" data-composition-id="race" data-width="1080" data-height="1350">
    <div id="t0" class="title" style="opacity:1">Charger une <b>famille</b> dans Revit</div>
    <div id="t1" class="title">BIMaestro a <b>déjà fini</b>…</div>
    <div id="t2" class="title"><b>2× plus rapide.</b></div>
    <div id="cr" class="card">
      <img class="media" src="assets/revit0.png" alt="" />
      <video id="vr" class="clip media" src="assets/revit.mp4" data-start="${RS}" data-duration="${f2(RACE - RS)}" data-track-index="2" muted playsinline style="z-index:2"></video>
      <div id="pr" class="pill">Revit</div>
      <div id="tr" class="timer">0 s</div>
      <div id="sr" class="stamp"><span>${Math.round(REV_REAL)} s</span></div>
    </div>
    <div id="cb" class="card">
      <img class="media" src="assets/bimaestro0.png" alt="" />
      <video id="vb" class="clip media" src="assets/bimaestro.mp4" data-start="${RS}" data-duration="${f2(RACE - RS)}" data-track-index="3" muted playsinline style="z-index:2"></video>
      <div id="veil"></div>
      <div id="pb" class="pill">Revit + BIMaestro</div>
      <div id="tb" class="timer">0 s</div>
      <div id="sb" class="stamp"><span>Fini en ${Math.round(BIM_REAL)} s</span></div>
    </div>
    <div id="vs">VS</div>
    <div id="speed">Accéléré ×${SPEED} des deux côtés</div>
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    const fmt = (v, fin) => (v >= fin - 0.01 ? Math.round(fin) : Math.floor(v)) + " s";
    const or = { v: 0 }, ob = { v: 0 };
    const elR = document.getElementById("tr"), elB = document.getElementById("tb");
    tl.fromTo(["#cr", "#cb"], { y: 40, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5, ease: "expo.out", stagger: 0.08 }, 0);
    tl.fromTo("#vs", { scale: 0.6, rotation: -20 }, { scale: 1, rotation: 0, duration: 0.4, ease: "back.out(2.5)" }, 0.2);
    tl.fromTo("#t0", { y: 16 }, { y: 0, duration: 0.4, ease: "expo.out" }, 0);
    tl.to(or, { v: ${REV_REAL}, duration: ${REV}, ease: "none", onUpdate: () => { elR.textContent = fmt(or.v, ${REV_REAL}); } }, ${RS});
    tl.to(ob, { v: ${BIM_REAL}, duration: ${BIM}, ease: "none", onUpdate: () => { elB.textContent = fmt(ob.v, ${BIM_REAL}); } }, ${RS});
    // BIMaestro termine
    tl.to("#veil", { opacity: 1, duration: 0.25 }, ${BIM_END});
    tl.fromTo("#sb", { opacity: 0, scale: 0.5 }, { opacity: 1, scale: 1, duration: 0.45, ease: "back.out(2.2)" }, ${BIM_END});
    tl.to("#tb", { backgroundColor: "#0F5132", duration: 0.2 }, ${BIM_END});
    tl.to("#t0", { opacity: 0, y: -16, duration: 0.2 }, ${f2(BIM_END + 0.05)});
    tl.fromTo("#t1", { opacity: 0, y: 24 }, { opacity: 1, y: 0, duration: 0.35, ease: "expo.out" }, ${f2(BIM_END + 0.2)});
    // Revit termine enfin
    tl.fromTo("#sr", { opacity: 0, scale: 0.6 }, { opacity: 1, scale: 1, duration: 0.4, ease: "back.out(2)" }, ${REV_END});
    tl.to("#t1", { opacity: 0, y: -16, duration: 0.2 }, ${f2(REV_END + 0.05)});
    tl.fromTo("#t2", { opacity: 0, scale: 0.7 }, { opacity: 1, scale: 1, duration: 0.45, ease: "back.out(2)" }, ${f2(REV_END + 0.25)});
    tl.to("#vs", { scale: 0, duration: 0.2, ease: "power2.in" }, ${f2(REV_END + 0.1)});
    window.__timelines["race"] = tl;
  </script>
</template>
`;

// ---------- Rideau ----------
const curtain = `<template>
  <style>
    #root { position: absolute; inset: 0; overflow: hidden; }
    #cu { position: absolute; left: 0; top: 0; width: 1080px; height: 1350px; background: #0F5132; display: flex; align-items: center; justify-content: center; }
    #cu-line { position: absolute; left: 0; right: 0; top: 0; height: 10px; background: #7FD6A6; box-shadow: 0 0 30px #7FD6A6; }
    #cu-t { color: #fff; font-weight: 900; font-size: 96px; letter-spacing: -0.04em; text-align: center; line-height: 1.05; }
    #cu-t b { color: #7FD6A6; }
  </style>
  <div id="root" data-composition-id="curtain" data-width="1080" data-height="1350">
    <div id="cu"><div id="cu-line"></div><div id="cu-t">Et c'est<br/><b>pas tout.</b></div></div>
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    tl.fromTo("#cu", { y: 1350 }, { y: 0, duration: 0.38, ease: "power3.inOut" }, 0);
    tl.fromTo("#cu-t", { opacity: 0, y: 60 }, { opacity: 1, y: 0, duration: 0.4, ease: "expo.out" }, 0.25);
    tl.to("#cu", { y: -1360, duration: 0.4, ease: "power3.inOut" }, 1.5);
    window.__timelines["curtain"] = tl;
  </script>
</template>
`;

// ---------- Fonctions ----------
const cards = ch.map((c) => `    <div id="k${c.i}" class="card">
      <video id="fv${c.i}" class="clip media" src="assets/${c.f}.mp4" data-start="${c.start}" data-duration="${c.len}" data-track-index="${2 + c.i}" muted playsinline></video>
    </div>
    <div id="h${c.i}" class="head"><span>${c.i + 1}/${ch.length}</span>${c.title}</div>
    <div id="c${c.i}" class="cap">${c.cap}</div>`).join("\n");
const ftw = ch.map((c, i) => {
  const last = i === ch.length - 1;
  const out = f2(c.start + c.len - 0.35);
  const lines = [
    `tl.fromTo("#k${i}", { x: 1100, rotation: 6, opacity: 1 }, { x: 0, rotation: 0, duration: 0.55, ease: "expo.out" }, ${c.start});`,
    `tl.fromTo("#h${i}", { opacity: 0, y: 30 }, { opacity: 1, y: 0, duration: 0.35, ease: "expo.out" }, ${f2(c.start + 0.1)});`,
    `tl.fromTo("#c${i}", { opacity: 0, y: 30 }, { opacity: 1, y: 0, duration: 0.35, ease: "expo.out" }, ${f2(c.start + 0.25)});`,
  ];
  if (!last) lines.push(
    `tl.to("#k${i}", { x: -1100, rotation: -6, duration: 0.4, ease: "power2.in" }, ${out});`,
    `tl.to(["#h${i}", "#c${i}"], { opacity: 0, y: -20, duration: 0.2 }, ${out});`);
  else lines.push(`tl.to(["#k${i}", "#h${i}", "#c${i}"], { y: -80, opacity: 0, duration: 0.35, ease: "power2.in" }, ${out});`);
  return lines.join("\n    ");
}).join("\n    ");
const features = `<template>
  <style>
    #root { position: absolute; inset: 0; overflow: hidden; }
    .card { position: absolute; left: 40px; top: 330px; width: 1000px; height: 700px; border-radius: 28px; overflow: hidden; background: #fff; box-shadow: 0 30px 80px rgba(17,24,39,.2), 0 0 0 6px #0F5132; transform: translateX(1100px); }
    .media { position: absolute; left: 0; top: 0; width: 1000px; height: 700px; }
    .head { position: absolute; top: 150px; left: 30px; right: 30px; text-align: center; font-weight: 900; font-size: 76px; letter-spacing: -0.04em; color: #111827; white-space: nowrap; opacity: 0; }
    .head span { display: inline-block; vertical-align: middle; margin-right: 22px; margin-top: -10px; font-size: 30px; letter-spacing: 0; color: #fff; background: #0F5132; padding: 6px 16px; border-radius: 999px; }
    .cap { position: absolute; top: 1085px; left: 30px; right: 30px; text-align: center; font-weight: 800; font-size: 54px; letter-spacing: -0.03em; color: #111827; white-space: nowrap; opacity: 0; }
    .cap b { color: #0F5132; }
  </style>
  <div id="root" data-composition-id="features" data-width="1080" data-height="1350">
${cards}
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    ${ftw}
    window.__timelines["features"] = tl;
  </script>
</template>
`;

const outro = `<template>
  <style>
    #root { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 0 60px; gap: 26px; }
    #ot-logo { width: 280px; height: 280px; border-radius: 60px; background: #fff; padding: 26px; object-fit: contain; box-shadow: 0 30px 80px rgba(17,24,39,.18), 0 0 0 2px #E5E7EB; }
    #ot-name { color: #111827; font-weight: 900; font-size: 96px; letter-spacing: -0.04em; }
    #ot-sub { color: #fff; background: #0F5132; font-weight: 800; font-size: 40px; padding: 14px 30px; border-radius: 999px; }
  </style>
  <div id="root" data-composition-id="outro" data-width="1080" data-height="1350">
    <img id="ot-logo" src="assets/logo.png" alt="BIMaestro" />
    <div id="ot-name">BIMaestro</div>
    <div id="ot-sub">Le plugin Revit qui bosse pour toi</div>
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    tl.fromTo("#ot-logo", { scale: 0.4, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.5, ease: "back.out(1.8)" }, 0);
    tl.fromTo("#ot-name", { y: 40, opacity: 0 }, { y: 0, opacity: 1, duration: 0.4, ease: "expo.out" }, 0.2);
    tl.fromTo("#ot-sub", { y: 30, opacity: 0 }, { y: 0, opacity: 1, duration: 0.4, ease: "expo.out" }, 0.35);
    window.__timelines["outro"] = tl;
  </script>
</template>
`;
writeFileSync("compositions/race.html", race);
writeFileSync("compositions/curtain.html", curtain);
writeFileSync("compositions/features.html", features);
writeFileSync("compositions/outro.html", outro);

// ---------- Son (bruitages seuls, pas de musique) ----------
const sfx = [["pop", 0.15], ["click", RS], ["pop", BIM_END], ["pop", REV_END], ["pop", f2(REV_END + 0.25)],
  ["whoosh", CURTAIN], ["whoosh", f2(CURTAIN + 1.5)]];
ch.forEach((c) => sfx.push(["whoosh", f2(FEAT + c.start)]));
sfx.push(["pop", f2(OUTRO + 0.1)]);
const vol = { click: 0.8, whoosh: 0.7, pop: 0.45 };
const audio = sfx.map(([n, s], i) =>
  `      <audio id="sx${i}" class="clip" src="assets/sfx/${n}.mp3" data-start="${s}" data-duration="${n === "click" ? 0.37 : 0.6}" data-track-index="${5 + (i % 2)}" data-volume="${vol[n]}"></audio>`).join("\n");

writeFileSync("index.html", `<!doctype html>
<html lang="fr">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=1080, height=1350" />
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>
    <style>
      * { margin: 0; padding: 0; box-sizing: border-box; }
      html, body { width: 1080px; height: 1350px; overflow: hidden; background: #FFFFFF; }
      #root { position: relative; width: 100%; height: 100%; font-family: Inter; }
      #bg { position: absolute; inset: 0; background: #FFFFFF; }
      #bg-dots { position: absolute; inset: 0; background-image: radial-gradient(#E5E7EB 2px, transparent 2px); background-size: 40px 40px; opacity: .7; }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="${TOTAL}" data-width="1080" data-height="1350">
      <div id="bg"></div>
      <div id="bg-dots"></div>
      <div id="race" data-composition-id="race" data-composition-src="compositions/race.html" data-start="0" data-duration="${RACE}" data-track-index="1" data-track-kind="graphics" data-width="1080" data-height="1350"></div>
      <div id="features" data-composition-id="features" data-composition-src="compositions/features.html" data-start="${FEAT}" data-duration="${FEAT_LEN}" data-track-index="2" data-track-kind="graphics" data-width="1080" data-height="1350"></div>
      <div id="outro" data-composition-id="outro" data-composition-src="compositions/outro.html" data-start="${OUTRO}" data-duration="${OUTRO_LEN}" data-track-index="1" data-track-kind="graphics" data-width="1080" data-height="1350"></div>
      <div id="curtain" data-composition-id="curtain" data-composition-src="compositions/curtain.html" data-start="${CURTAIN}" data-duration="${CURTAIN_LEN}" data-track-index="3" data-track-kind="graphics" data-width="1080" data-height="1350" style="z-index:50"></div>
${audio}
    </div>
    <script>
      window.__timelines["main"] = gsap.timeline({ paused: true });
    </script>
  </body>
</html>
`);
console.log(JSON.stringify({ TOTAL, BIM_END, REV_END, RACE, CURTAIN, FEAT, OUTRO, ch: ch.map((c) => [c.f, f2(FEAT + c.start)]) }));
