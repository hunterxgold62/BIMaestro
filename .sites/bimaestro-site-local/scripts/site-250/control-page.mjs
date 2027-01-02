// Standalone diagnostic page. Each colour comes from the actual displayed
// meshes. No footprint, level count or architectural feature is hand drawn.
import fs from 'node:fs';
import path from 'node:path';
import {hasFacade} from '../../lib/site-windows';

const format=n=>n.toLocaleString('fr-FR');
const geometry=loops=>loops.map(r=>'M'+r.map(([x,y])=>x.toFixed(2)+','+(-y).toFixed(2)).join('L')+'Z').join('');

export function writeControl(folder,blocks,infill,info){
  const c=info.coverage;
  const ids=new Set(c.frontage.map(b=>b.id));
  const totals={detailed:0,light:0,protected:0,other:0};
  const shapes=blocks.map((b,i)=>{
    if(b.lidarKind)return '';
    const n=b.architecture?.elements.filter(e=>['porte','fenêtre','vitrine'].includes(e.kind)).length??b.detail?.bays?.length??0;
    const range=infill.ranges[i], count=range?range[1]-range[0]:0;
    const type=n?'detailed':count?'light':!hasFacade(b)?'protected':'other';
    totals[type]++;
    const id=String(b.id).replace(/[^a-z0-9_-]/gi,'');
    return '<path class="'+type+(ids.has(b.id)?' manet':'')+'" d="'+geometry(b.rings)+'"><title>'+id+' · '+n+' baies détaillées · '+count+' fenêtres indicatives</title></path>';
  }).join('');
  c.classification=totals;
  if(!folder)return;
  const time=(info.timeMs.reliefs/1000).toFixed(2).replace('.',',');
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-250 -250 500 500" role="img" aria-label="Les ouvertures calculées sur 500 mètres de côté, nord en haut">
  <style>path{fill-rule:evenodd;stroke:white;stroke-width:.7}.detailed{fill:#006451}.light{fill:#71bfac}.protected{fill:#d3d4d0}.other{fill:#b3b9c1}.manet{stroke:#d66522;stroke-width:1.55}path:hover{fill:#f4b350}</style>
  <rect x="-250" y="-250" width="500" height="500" fill="#f3f4f1"/>${shapes}
  <g fill="none" stroke="#284640" stroke-width="1" pointer-events="none">
    <circle r="249" stroke-dasharray="4 3"/><rect x="-150" y="-150" width="300" height="300" stroke-dasharray="1 3"/>
    <circle r="4" fill="white"/><circle r="1.7" fill="#284640"/>
  </g></svg>`;
  fs.writeFileSync(path.join(folder,'Couverture.svg'),svg);
  const html=`<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' file:">
  <title>Site · Rue Édouard-Manet et deux monuments</title><style>
  *{box-sizing:border-box}body{margin:0 auto;width:min(1140px,93%);font:16px/1.55 "Segoe UI",sans-serif;color:#19352e;background:#fff}
  header,nav{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}
  header{padding:24px 0;border-bottom:1px solid #dfe5e2}header b{font-size:19px;letter-spacing:-.03em}
  a{color:#096450;text-underline-offset:4px}nav a:first-child{background:#096450;color:white;padding:8px 13px;border-radius:6px;text-decoration:none}
  h1{font-size:clamp(29px,4vw,47px);letter-spacing:-.043em;line-height:1.07;margin:40px 0 15px}
  h2{font-size:26px;letter-spacing:-.026em;line-height:1.15}p{max-width:79ch}img,svg{display:block;width:100%}figure{margin:0}
  #compare{position:relative;overflow:hidden;border-radius:8px;--cut:34%;background:#edf1f3}
  #compare img+img,#compare i{position:absolute;inset:0}#compare img+img{clip-path:inset(0 0 0 var(--cut))}
  #compare i{left:var(--cut);border-left:2px solid white;box-shadow:-1px 0 0 #152c2480}
  #compare b{position:absolute;top:12px;left:12px;padding:4px 10px;color:white;background:#19352ee6;border-radius:4px;font-size:14px}
  #compare b:last-child{left:auto;right:12px}input{width:100%;margin:16px 0;accent-color:#096450}
  section{margin:36px 0;padding-top:24px;border-top:1px solid #dfe5e2;display:grid;grid-template-columns:1fr 1fr;gap:4%}
  section h2{margin-top:0}article>img{border-radius:8px}article svg{margin:0}li{margin:7px 0}li::marker{font-size:20px;color:var(--tone)}
  article small,footer,figcaption{color:#49645d}footer{margin:26px 0;font-size:14px}
  @media(max-width:750px){section{grid-template-columns:1fr;gap:24px}nav{font-size:14px}h1{margin-top:28px}}
  </style></head><body>
  <header><b>BIMaestro / Site</b><nav><a href="Site-250m.html">Explorer les 250 m</a><a href="Site-partage.html">Ouvrir un partage</a></nav></header>
  <main><h1>Rue Édouard-Manet, Paris 13ᵉ</h1>
  <p>Sur les cinq façades contrôlées, Site ajoute ${c.frontagePanels} fenêtres indicatives. Les deux rendus utilisent la même géométrie de quartier et le même angle. Déplace le curseur pour comparer.</p>
  <figure><div id="compare"><img src="Manet-avant.png" alt="Reliefs seuls"><img src="Manet-apres.png" alt="Reliefs et fenêtres indicatives"><i></i><b>Avant</b><b>Après</b></div>
  <input type="range" min="0" max="100" value="34" aria-label="Part du rendu avant correction" oninput="document.getElementById('compare').style.setProperty('--cut',this.value+'%')">
  <figcaption>Rendu des triangles de Site sans texture de rue. Les dimensions et le rythme des baies sont estimés. Le numéro 19 reste à confirmer.</figcaption></figure>
  <section><article>${svg}</article><article><h2>${c.withOpenings} volumes avec ouvertures sur ${c.shells}</h2>
  <p>La carte montre le carré de 500 m chargé autour de la Halle. Le cercle délimite un rayon de 250 m. Le carré en pointillés correspond au nuage de points archivé. Le contour orange repère les façades contrôlées.</p>
  <ul><li style="--tone:#006451">${totals.detailed} avec des baies détaillées, parfois complétées</li><li style="--tone:#71bfac">${totals.light} avec des fenêtres indicatives seules</li><li style="--tone:#d3d4d0">${totals.protected} exclus du remplissage selon les données d’usage ou de niveaux</li><li style="--tone:#b3b9c1">${totals.other} sans ouverture retenue après les autres contrôles</li></ul>
  <p>Sur ${format(c.simple)} fenêtres indicatives, ${format(c.inside250)} se trouvent dans le cercle, dont ${format(c.byRadius[4].panels)} entre 200 et 250 m. Les autres sont sur les parties de bâtiment au-delà du cercle.</p>
  <p>Calcul local en ${time} s sur archives, hors affichage WebGL. L’échange Revit contient ${format(c.exported)} fenêtres indicatives. Sur un même bâtiment, les reliefs 3D ont priorité à l’export.</p>
  <small><a href="controle.json">Mesures du test</a> · <a href="Porche-apres.png">Passage de cour</a></small></article></section>
  <h2>Deux essais automatiques sur des extraits LiDAR</h2><p>Le nouveau calcul utilise les emprises IGN et les retours LiDAR disponibles. Aucune fenêtre n’a été identifiée sur ces deux extraits. Les parois sans indice restent lisses.</p>
  <p><a href="../Monuments-auto/Monuments.html">Explorer les deux extraits en 3D</a> · <a href="../Facades-observees/Facades.html">Comparer trois façades aux vues Panoramax</a></p>
  <section><article><h2>Grand Palais</h2><img src="../Monuments-auto/Palais.png" alt="Partie de la nef et coupole du Grand Palais"><p>La nef est tronquée par les bords du relevé. <a href="../Monuments-auto/Palais-facade.png">Voir le pan de façade</a></p></article>
  <article><h2>Secteur du musée Bourdelle</h2><img src="../Monuments-auto/Bourdelle.png" alt="Bâtiment central isolé dans son emprise IGN"><p>L’emprise centrale est séparée des toits mitoyens. Cinq bandeaux restent à vérifier. <a href="../Monuments-auto/Bourdelle-facade.png">Voir le pan de façade</a></p></article></section>
  </main><footer>Sources locales · Halle, IGN BD TOPO et LiDAR HD · <a href="../Monuments-auto/mesures.json">Mesures des deux extraits</a></footer>
  </body></html>`;
  fs.writeFileSync(path.join(folder,'Comparaison.html'),html);
}
