# -*- coding: utf-8 -*-
"""Montage LinkedIn - Maquette 3D web BIMaestro.
Usage : python montage.py            -> rend la video complete
        python montage.py --verif    -> rend + planche de verification
"""
import os, shutil, subprocess, sys

ICI = os.path.dirname(os.path.abspath(__file__))
TMP = os.path.join(ICI, "_tmp")
WEB = os.path.join(os.path.expanduser("~"), "Videos", "2026-11-10 18-06-31.mp4")
REVIT = os.path.join(os.path.expanduser("~"), "Videos", "2026-11-10 18-23-23.mp4")
SORTIE = os.path.join(ICI, "BIMaestro-maquette-web-linkedin.mp4")
W, H, FPS = 1920, 1080, 30

# Recadrages (coordonnees source 2560x1600)
CROP_WEB = (2496, 1404, 64, 100)      # sans barre d'adresse (lien de partage) ni barre des taches
CROP_REVIT = (2560, 1440, 0, 48)      # sans barre de titre (identifiant) ni barre des taches
ZOOM_RUBAN = (1280, 720, 0, 48)       # bouton "Maquette MEP" dans le ruban
ZOOM_PARTAGE = (1600, 900, 960, 40)   # panneau Fluides MEP + bouton "Partager sur le web"
ZOOM_DIALOGUE = (1440, 810, 560, 690)  # fenetre de partage centree : liens actifs + bouton "Publier"
FLOU_LIENS = [(722, 970, 1000, 60), (722, 1072, 1000, 60)]  # champs de liens dans "Partager la maquette MEP"

# (source, debut, fin, vitesse, chapitre, legende, recadrage, flous, options)
# options : "cadre" = (x, y, l, h, t0, t1) en coordonnees de sortie 1920x1080, temps relatifs au morceau
SEQ = [
    ("web", 267, 272, 1.0, "", "", CROP_WEB, [], {"titre": "Votre maquette MEP,\nvivante, dans un navigateur."}),

    ("revit", 5.6, 7.6, 1.0, "01 · DE REVIT AU WEB", "Dans Revit : un clic sur « Maquette MEP »", ZOOM_RUBAN, [], {}),
    ("revit", 40.0, 51.5, 1.5, "01 · DE REVIT AU WEB", "La visionneuse s'ouvre : 14 réseaux MEP, 986 éléments, 83 vannes", CROP_REVIT, [], {}),
    ("revit", 52.0, 54.6, 1.0, "01 · DE REVIT AU WEB", "Un clic sur « Partager sur le web »", ZOOM_PARTAGE, [],
     {"cadre": (1345, 475, 550, 80, 0.2, 9)}),
    ("revit", 58.0, 60.5, 1.0, "01 · DE REVIT AU WEB", "Un lien visiteur + un lien modification (édition collaborative)", ZOOM_DIALOGUE, FLOU_LIENS,
     {"cadre": (165, 295, 1525, 290, 0.2, 9)}),
    ("revit", 60.5, 63.0, 1.0, "01 · DE REVIT AU WEB", "Pour publier : un seul bouton", ZOOM_DIALOGUE, FLOU_LIENS,
     {"cadre": (1326, 740, 396, 90, 0.2, 9)}),

    ("web", 12, 24, 1.5, "02 · VUE D'ENSEMBLE", "Toute la maquette dans le navigateur, sans installation", CROP_WEB, [], {}),

    ("web", 49, 53, 1.0, "03 · FLUX ANIMÉS", "Flux ON : arrivées, retours et sens de circulation", CROP_WEB, [], {}),
    ("web", 53, 57, 1.5, "03 · FLUX ANIMÉS", "On choisit un départ… et la caméra suit le fluide", CROP_WEB, [], {}),
    ("web", 120, 162, 3.0, "03 · FLUX ANIMÉS", "Du départ chaudière jusqu'au retour", CROP_WEB, [], {}),

    ("web", 173, 178, 1.0, "04 · À HAUTEUR D'HOMME", "Mode visite + mini-plan : on sait toujours où l'on est", CROP_WEB, [],
     {"cadre": (88, 70, 318, 390, 0.2, 9)}),
    ("web", 178, 186, 1.5, "04 · À HAUTEUR D'HOMME", "Portes ouvrables, circulation réelle", CROP_WEB, [], {}),
    ("web", 186, 206, 2.0, "04 · À HAUTEUR D'HOMME", "Clic sur un réseau : le flux le parcourt en direct", CROP_WEB, [], {}),
    ("web", 206, 231, 2.0, "04 · À HAUTEUR D'HOMME", "Pompes, vannes, collecteurs : tout se lit en 3D", CROP_WEB, [], {}),

    ("web", 232, 244, 1.5, "05 · RÉSERVATIONS", "Une réservation créée et cotée directement sur le mur", CROP_WEB, [], {}),
    ("web", 244, 254, 1.5, "05 · RÉSERVATIONS", "Réservations exploitables et exportables en IFC", CROP_WEB, [], {}),

    ("web", 254, 264, 1.5, "", "", CROP_WEB, [], {"fin": "BIMaestro\nDe Revit au web, en un clic.\nPlugin Revit gratuit · lien dans le post"}),
]

FONT = "segoeuib.ttf"
FONT_R = "segoeui.ttf"
VERT = "0x2FBF71"
FOND = "0x0B1A13"


def prep_polices():
    os.makedirs(TMP, exist_ok=True)
    for f in (FONT, FONT_R):
        dst = os.path.join(TMP, f)
        if not os.path.exists(dst):
            shutil.copy(os.path.join(r"C:\Windows\Fonts", f), dst)


def fichier_texte(nom, txt):
    p = os.path.join(TMP, nom)
    with open(p, "w", encoding="utf-8") as fh:
        fh.write(txt)
    return nom


def filtre(i, seq):
    src, d, f, v, chap, leg, crop, flous, opt = seq
    dur = (f - d) / v
    parts = []
    lbl = "[0:v]"
    if flous:
        n = len(flous)
        parts.append(f"{lbl}split={n + 1}" + "".join(f"[s{k}]" for k in range(n + 1)))
        base = "[s0]"
        for k, (x, y, w, h) in enumerate(flous, 1):
            parts.append(f"[s{k}]crop={w}:{h}:{x}:{y},boxblur=14:4:10:4[b{k}]")
            parts.append(f"{base}[b{k}]overlay={x}:{y}[o{k}]")
            base = f"[o{k}]"
        lbl = base
    cw, ch, cx, cy = crop
    chain = [f"crop={cw}:{ch}:{cx}:{cy}", f"scale={W}:{H}:flags=lanczos", f"setpts=(PTS-STARTPTS)/{v}", f"fps={FPS}"]
    if "cadre" in opt:
        x, y, w, h, t0, t1 = opt["cadre"]
        chain.append(f"drawbox=x={x}:y={y}:w={w}:h={h}:color={VERT}:t=6:enable='between(t,{t0},{t1})'")
    if chap:
        tc = fichier_texte(f"c{i}.txt", chap)
        tl = fichier_texte(f"l{i}.txt", leg)
        chain += [
            f"drawbox=x=0:y={H-150}:w={W}:h=150:color={FOND}@0.82:t=fill",
            f"drawbox=x=0:y={H-150}:w=10:h=150:color={VERT}:t=fill",
            f"drawtext=fontfile={FONT}:textfile={tc}:x=60:y={H-128}:fontsize=30:fontcolor={VERT}",
            f"drawtext=fontfile={FONT}:textfile={tl}:x=60:y={H-84}:fontsize=46:fontcolor=white",
        ]
        if v > 1.05:
            tb = fichier_texte(f"v{i}.txt", f"▶▶ x{v:g}")
            chain.append(f"drawtext=fontfile=seguisym.ttf:textfile={tb}:x=w-tw-50:y={H-100}:fontsize=36:fontcolor=white@0.85")
    if "titre" in opt:
        tt = fichier_texte(f"t{i}.txt", opt["titre"])
        chain += [
            f"drawbox=x=0:y=0:w={W}:h={H}:color=black@0.35:t=fill",
            f"drawtext=fontfile={FONT}:textfile={tt}:x=(w-tw)/2:y=(h-th)/2:fontsize=84:fontcolor=white:line_spacing=18",
        ]
    if "fin" in opt:
        tt = fichier_texte(f"t{i}.txt", opt["fin"])
        chain += [
            f"drawbox=x=0:y=0:w={W}:h={H}:color={FOND}@0.70:t=fill",
            f"drawtext=fontfile={FONT}:textfile={tt}:x=(w-tw)/2:y=(h-th)/2:fontsize=70:fontcolor=white:line_spacing=26:"
            f"alpha='min(1,t/0.8)'",
            f"fade=t=out:st={dur-0.8:.2f}:d=0.8",
        ]
    if i == 0:
        pass
    parts.append(f"{lbl}{','.join(chain)}[out]")
    return ";".join(parts), dur


def rendre():
    prep_polices()
    morceaux, t = [], 0.0
    for i, s in enumerate(SEQ):
        fc, dur = filtre(i, s)
        src = WEB if s[0] == "web" else REVIT
        out = f"m{i:02d}.mp4"
        cmd = ["ffmpeg", "-v", "error", "-y", "-ss", str(s[1]), "-t", f"{s[2]-s[1]:.3f}", "-i", src,
               "-filter_complex", fc, "-map", "[out]", "-an", "-c:v", "libx264", "-preset", "medium",
               "-crf", "19", "-pix_fmt", "yuv420p", "-r", str(FPS), out]
        subprocess.run(cmd, cwd=TMP, check=True)
        print(f"{i:02d}  {t:6.1f}s  +{dur:5.1f}s  {s[4] or s[8]}")
        morceaux.append(out)
        t += dur
    with open(os.path.join(TMP, "liste.txt"), "w", encoding="utf-8") as fh:
        fh.writelines(f"file '{m}'\n" for m in morceaux)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", "liste.txt",
                    "-c", "copy", "-movflags", "+faststart", SORTIE], cwd=TMP, check=True)
    import musique
    wav = musique.generer(t)
    muet = os.path.join(TMP, "video_muette.mp4")
    os.replace(SORTIE, muet)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", muet, "-i", wav, "-map", "0:v", "-map", "1:a",
                    "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", SORTIE],
                   check=True)
    print(f"Durée totale ≈ {t:.1f} s -> {SORTIE}")
    return t


if __name__ == "__main__":
    total = rendre()
    if "--verif" in sys.argv:
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", SORTIE, "-vf",
                        f"fps=1/4,scale=480:-1,tile=6x{int(total // 24) + 1}", "-frames:v", "1",
                        os.path.join(ICI, "verification.jpg")], check=True)
