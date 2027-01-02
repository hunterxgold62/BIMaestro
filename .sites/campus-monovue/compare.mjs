import fs from 'node:fs/promises';
import path from 'node:path';
const file=n=>path.join(import.meta.dirname,n);
const image=async n=>'data:image/png;base64,'+(await fs.readFile(file(n))).toString('base64');
const before=await image('Campus-avant.png'),after=await image('Campus-apres.png');
const data=JSON.parse(await fs.readFile(file('controle.json'),'utf8'));
const number=n=>n.toLocaleString('fr-FR',{maximumFractionDigits:2});
const html=`<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:">
<title>Arts et Métiers · Comparaison des façades</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f5f4ed;color:#173c33;font:16px/1.45 'Segoe UI',sans-serif}
main{width:min(94%,1310px);margin:clamp(16px,3vw,46px) auto}
header,footer,nav,section{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}
small{font-size:12px;font-weight:650;letter-spacing:.14em;text-transform:uppercase;color:#44695d}
h1{font-size:clamp(24px,3.8vw,48px);font-weight:550;line-height:1.12;letter-spacing:-.043em;margin:6px 0}
a,button{font:inherit;cursor:pointer;color:inherit;text-underline-offset:4px}nav{gap:18px}
a:first-child,button{font-weight:550;border-radius:8px;padding:9px 16px;text-decoration:none}
a:first-child,button[aria-pressed=true]{background:#145e4e;color:white;border:1px solid #145e4e}
button{border:1px solid #abbeb6;background:transparent}a:hover,button:hover{opacity:.83}
figure{position:relative;overflow:hidden;border-radius:12px;margin:20px 0 12px;box-shadow:0 1px 5px #14322b15;--f:25%}
img{display:block;width:100%;user-select:none;pointer-events:none}
#ancienne{position:absolute;inset:0;clip-path:inset(0 calc(100% - var(--f)) 0 0)}
input{position:absolute;inset:0;margin:0;width:100%;height:100%;opacity:0;cursor:ew-resize}
figure:focus-within{outline:3px solid #14755c;outline-offset:3px}
#trait{position:absolute;top:0;bottom:0;left:var(--f);width:3px;background:#fff;box-shadow:0 0 7px #0005;transform:translateX(-50%);pointer-events:none}
#trait i{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);height:44px;width:44px;display:grid;place-items:center;font:23px sans-serif;background:#174e41;border:2px solid #fff;color:white;border-radius:50%}
figure b{position:absolute;top:12px;background:#122e28df;padding:5px 12px;border-radius:6px;font-size:13px;font-weight:550;color:white}
#g{left:12px}#d{right:12px}p{margin:0;max-width:76ch;color:#485e57}footer{margin-top:22px;border-top:1px solid #b1bdb5;padding:18px 0;align-items:flex-start}
footer strong{font-size:19px;font-weight:600}footer div{flex:1;min-width:min(100%,360px)}section nav{gap:6px}
@media(max-width:600px){figure b{top:5px;font-size:11px;padding:3px 6px}#trait i{width:30px;height:30px}button{padding:7px 10px}body{font-size:14px}}
</style></head>
<body><main>
<header><div><small>BIMaestro &nbsp; / &nbsp; Site · Paris 13ᵉ · 100 m</small>
<h1>Arts et Métiers · L’entrée de cour</h1></div>
<nav><a href="Site-Paris.html">Ouvrir Site en 3D ↗</a><a href="Entree.ifc" download>IFC de l’aile</a></nav></header>
<figure>
<img src="${after}" alt="Façade avec six baies, bandeau de briques et grille estimée dans le porche">
<img id="ancienne" src="${before}" alt="V8 avec le porche et sans fenêtres">
<b id="g">V8</b><b id="d">Photo + LiDAR</b>
<div id="trait"><i>↔</i></div>
<input type="range" min="0" max="100" value="25" aria-label="Part de la V8 visible" id="part">
</figure>
<section><nav><button data-pos="100">V8</button><button data-pos="25">Comparer</button><button data-pos="0">Photo + LiDAR</button></nav>
<p>Fais glisser la séparation pour comparer les deux rendus 3D.</p></section>
<footer><div><strong>${data.cuts.length} baies localisées sur une photo</strong><p>Le calcul retrouve les quatre fenêtres hautes et les deux petites baies. Le porche était déjà présent dans la V8. Le LiDAR estime son ouverture à ${number(data.access.width)} × ${number(data.access.height)} m.</p></div>
<div><strong>Un essai sur une seule aile</strong><p>Le cliché a été choisi manuellement. Les creux, la grille, la porte et l’appareillage sont estimés. Les autres bâtiments conservent leur état initial.</p></div></footer>
</main><script>
const part=document.querySelector('#part'),buttons=document.querySelectorAll('button');
function display(value){
  part.value=value;document.querySelector('figure').style.setProperty('--f',value+'%');
  document.querySelector('#trait').hidden=value==0||value==100;
  document.querySelector('#g').hidden=value<12;document.querySelector('#d').hidden=value>75;
  buttons.forEach(el=>el.setAttribute('aria-pressed',String(+el.dataset.pos===+value)));
}
buttons.forEach(b=>b.onclick=()=>display(b.dataset.pos));part.oninput=()=>display(part.value);display(part.value);
</script></body></html>`;
await fs.writeFile(file('Comparer.html'),html);
