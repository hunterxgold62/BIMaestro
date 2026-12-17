"""Regenerate the December 2026 tooltip animations (Pillow + ffmpeg).

De STEP à Revit, Outils famille, Partager sur le web, Mes maquettes WEB et
Importer du WEB. Schémas illustratifs : aucune commande métier n'est lancée.
"""
from pathlib import Path
import argparse
import math
import shutil
import subprocess

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2] / 'BIMaestro/Content/ToolTipExamples'
BG, INK, MUTED, BLUE, GREEN = '#F4F7FB', '#263548', '#65758A', '#2378E1', '#4F9862'
ORANGE, LINE = '#E5873A', '#D7E2EE'
FONT = ImageFont.truetype('C:/Windows/Fonts/segoeui.ttf', 22)
SMALL = ImageFont.truetype('C:/Windows/Fonts/segoeui.ttf', 18)
TINY = ImageFont.truetype('C:/Windows/Fonts/segoeui.ttf', 15)
BOLD = ImageFont.truetype('C:/Windows/Fonts/segoeuib.ttf', 24)
SEMI = ImageFont.truetype('C:/Windows/Fonts/seguisb.ttf', 18)


def base(title, footer):
    im = Image.new('RGB', (640, 360), BG)
    d = ImageDraw.Draw(im)
    d.text((24, 18), title, font=BOLD, fill=INK)
    d.text((24, 325), footer, font=SMALL, fill=MUTED)
    return im, d


def card(d, rect, fill='white', outline=LINE, width=2):
    d.rounded_rectangle(rect, radius=9, fill=fill, outline=outline, width=width)


def smooth(value):
    v = max(0, min(1, value))
    return v * v * (3 - 2 * v)


def mix(a, b, k):
    a, b = a.lstrip('#'), b.lstrip('#')
    ca = [int(a[i:i + 2], 16) for i in (0, 2, 4)]
    cb = [int(b[i:i + 2], 16) for i in (0, 2, 4)]
    return '#%02X%02X%02X' % tuple(round(x + (y - x) * k) for x, y in zip(ca, cb))


def iso_box(d, x, y, w, h, depth, top, left, right, outline='#5E7390'):
    """Isometric block whose front-bottom corner sits at (x, y)."""
    dx, dy = depth * .87, depth * .5
    wx, wy = w * .87, w * .5
    front = [(x, y), (x + wx, y - wy), (x + wx, y - wy - h), (x, y - h)]
    side = [(x, y), (x - dx, y - dy), (x - dx, y - dy - h), (x, y - h)]
    roof = [(x, y - h), (x + wx, y - wy - h), (x + wx - dx, y - wy - dy - h), (x - dx, y - dy - h)]
    d.polygon(side, fill=left, outline=outline)
    d.polygon(front, fill=right, outline=outline)
    d.polygon(roof, fill=top, outline=outline)


def iso_cylinder(d, x, y, r, h, fill, outline='#5E7390'):
    d.rectangle((x - r, y - h, x + r, y), fill=fill)
    d.line((x - r, y - h, x - r, y), fill=outline)
    d.line((x + r, y - h, x + r, y), fill=outline)
    d.ellipse((x - r, y - r * .5, x + r, y + r * .5), fill=fill, outline=outline)
    d.ellipse((x - r, y - h - r * .5, x + r, y - h + r * .5), fill=mix(fill, '#FFFFFF', .35), outline=outline)


def tick(d, x, y, color=GREEN):
    """Hand-drawn check mark (Segoe UI has no ✓ glyph)."""
    d.line((x, y + 7, x + 5, y + 12, x + 14, y + 1), fill=color, width=3, joint='curve')


def appear(t, start, length=.45):
    return smooth((t - start) / length)


# --- De STEP à Revit ------------------------------------------------------

def step_to_revit(t):
    im, d = base('Du fichier STEP à la famille Revit', 'STEP / SAT → 3 niveaux de détail → raccordements cliqués')
    # Fabricant file.
    k = appear(t, .1, .6)
    fx = int(-80 + 104 * k)
    card(d, (fx, 120, fx + 92, 236))
    d.polygon([(fx + 66, 120), (fx + 92, 146), (fx + 66, 146)], fill='#DCE6F1')
    d.rounded_rectangle((fx + 12, 176, fx + 80, 202), radius=5, fill=BLUE)
    d.text((fx + 20, 178), '.STEP', font=SEMI, fill='white')
    d.text((fx + 10, 245), 'Fichier CAO', font=TINY, fill=INK)
    d.text((fx + 10, 264), 'fabricant', font=TINY, fill=MUTED)
    if t > .8:
        d.text((128, 165), '→', font=BOLD, fill=BLUE)

    levels = (('Grossier', 1.0), ('Moyen', 1.9), ('Fin', 2.8))
    for i, (label, start) in enumerate(levels):
        x0 = 160 + i * 156
        k = appear(t, start)
        on = k > 0
        current = on and (i == 2 or t < levels[i + 1][1])
        card(d, (x0, 76, x0 + 144, 306), 'white' if on else BG,
             BLUE if current and t < 3.6 else LINE, 3 if current and t < 3.6 else 2)
        d.text((x0 + 12, 84), label, font=SEMI, fill=INK if on else '#A9B6C5')
        if not on:
            continue
        cx, cy = x0 + 62, 250 - int(10 * (1 - k))
        if i == 0:
            iso_box(d, cx - 6, cy, 52, 92, 50, '#DDE7F2', '#B8C8DA', '#CCD9E7')
        elif i == 1:
            iso_box(d, cx - 6, cy, 52, 70, 50, '#C9DBF0', '#93B2D6', '#ADC6E3')
            iso_cylinder(d, cx + 8, cy - 92, 14, 26, '#A7C1DD')
            iso_box(d, cx + 40, cy - 22, 18, 14, 12, '#C9DBF0', '#93B2D6', '#ADC6E3')
        else:
            iso_box(d, cx - 6, cy, 52, 70, 50, '#F0F3F7', '#B9C3CE', '#DCE2E9', '#6E7C8C')
            d.rounded_rectangle((cx + 4, cy - 58, cx + 34, cy - 40), radius=3, fill='#2E3B4C')
            d.ellipse((cx + 8, cy - 54, cx + 16, cy - 46), fill='#7ED1A0')
            iso_cylinder(d, cx + 8, cy - 92, 14, 26, '#D9534F', '#8F3330')
            for j in range(3):
                d.line((cx - 30 + j * 7, cy - 32 + j * 4, cx - 30 + j * 7, cy - 6 + j * 4), fill='#8E9BA9', width=2)
            # Connectors appear once the three levels are generated.
            pulse = appear(t, 3.7, .4)
            if pulse > 0:
                ring = 6 + 3 * (0.5 + 0.5 * math.sin(t * 7))
                for px, py, name in ((cx + 50, cy - 4, 'Départ'), (cx + 50, cy - 26, 'Retour')):
                    d.line((px - 6, py, px + 14, py), fill='#5E7390', width=6)
                    d.ellipse((px + 14 - ring, py - ring, px + 14 + ring, py + ring), outline=GREEN, width=3)
                    d.ellipse((px + 10, py - 4, px + 18, py + 4), fill=GREEN)
                d.text((x0 + 12, 270), 'Raccords cliqués', font=TINY, fill=GREEN)
    return im


# --- Outils famille -------------------------------------------------------

def family_tools(t):
    im, d = base('Tous les outils famille réunis', 'Une seule fenêtre • chaque outil affiche son résultat sur place')
    card(d, (24, 66, 615, 310))
    d.rounded_rectangle((26, 68, 613, 106), radius=8, fill=GREEN)
    d.rectangle((26, 92, 613, 106), fill=GREEN)
    d.text((42, 72), 'Outils famille', font=SEMI, fill='white')
    tabs = ('Convertir', 'Purge', 'Traduction', 'Unités')
    page = min(3, int(t / 1.5))
    local = t - page * 1.5
    for i, label in enumerate(tabs):
        y = 118 + i * 44
        if i == page:
            d.rounded_rectangle((36, y, 176, y + 36), radius=6, fill=mix(GREEN, '#FFFFFF', .82))
            d.rectangle((36, y, 40, y + 36), fill=GREEN)
        d.text((52, y + 6), label, font=SMALL, fill=INK)
    d.line((188, 112, 188, 300), fill=LINE, width=2)
    x0 = 206
    if page == 0:
        d.text((x0, 116), 'Paramètres partagés', font=SEMI, fill=INK)
        for j, name in enumerate(('Largeur · Type', 'Hauteur · Instance', 'Débit · Instance')):
            y = 152 + j * 38
            done = local > .5 + j * .25
            d.rounded_rectangle((x0, y, x0 + 380, y + 30), radius=5, fill='#EEF5EF' if done else BG)
            d.text((x0 + 12, y + 4), name, font=SMALL, fill=INK)
            d.text((x0 + 250, y + 4), 'famille' if done else 'partagé', font=SMALL,
                   fill=GREEN if done else '#8656BA')
            if done:
                tick(d, x0 + 322, y + 8)
        d.rounded_rectangle((x0, 266, x0 + 300, 296), radius=6, fill=GREEN)
        d.text((x0 + 14, 269), 'Convertir en paramètres de famille', font=TINY, fill='white')
    elif page == 1:
        d.text((x0, 116), 'Paramètres inutilisés', font=SEMI, fill=INK)
        for j, name in enumerate(('Ancien repère', 'Cote test', 'Commentaire 2')):
            y = 152 + j * 38
            d.rectangle((x0, y + 6, x0 + 18, y + 24), outline='#8E9BA9', width=2)
            d.line((x0 + 3, y + 15, x0 + 8, y + 21, x0 + 16, y + 9), fill=GREEN, width=3)
            d.text((x0 + 30, y + 2), name, font=SMALL, fill=INK)
            if local > .6 + j * .2:
                d.line((x0 + 30, y + 15, x0 + 30 + d.textlength(name, font=SMALL), y + 15), fill='#C0504D', width=2)
        d.rounded_rectangle((x0, 266, x0 + 190, 296), radius=6, fill=GREEN)
        d.text((x0 + 14, 269), 'Purger la sélection', font=TINY, fill='white')
        d.text((x0 + 206, 270), 'sauvegarde avant purge', font=TINY, fill=MUTED)
    elif page == 2:
        d.text((x0, 116), 'Traduction IA', font=SEMI, fill=INK)
        for j, (src, dst) in enumerate((('Width', 'Largeur'), ('Flow rate', 'Débit'), ('Front view', 'Vue de face'))):
            y = 152 + j * 38
            k = appear(local, .4 + j * .25, .35)
            d.text((x0 + 4, y + 2), src, font=SMALL, fill=MUTED)
            d.text((x0 + 150, y + 2), '→', font=SMALL, fill=BLUE)
            d.text((x0 + 186, y + 2), dst, font=SMALL, fill=mix(BG, INK, k))
        d.rounded_rectangle((x0, 266, x0 + 186, 296), radius=6, fill=GREEN)
        d.text((x0 + 14, 269), 'Traduire les paramètres', font=TINY, fill='white')
        d.rounded_rectangle((x0 + 198, 266, x0 + 340, 296), radius=6, outline=GREEN, width=2)
        d.text((x0 + 212, 269), 'Traduire les vues', font=TINY, fill=GREEN)
    else:
        d.text((x0, 116), 'Unités', font=SEMI, fill=INK)
        for j, (name, value) in enumerate((('Longueur', 'mm · 0 déc.'), ('Débit', 'l/s · 2 déc.'), ('Angle', '° · 1 déc.'))):
            y = 152 + j * 38
            d.text((x0 + 4, y + 2), name, font=SMALL, fill=INK)
            d.rounded_rectangle((x0 + 170, y, x0 + 330, y + 30), radius=5, fill=BG, outline=LINE)
            d.text((x0 + 182, y + 3), value, font=SMALL, fill=INK)
        pressed = local > .7
        d.rounded_rectangle((x0, 266, x0 + 180, 296), radius=6, fill=mix(GREEN, INK, .25) if pressed else GREEN)
        d.text((x0 + 14, 269), 'Appliquer mes unités', font=TINY, fill='white')
        if pressed:
            d.text((x0 + 196, 270), 'Référence appliquée', font=TINY, fill=GREEN)
            tick(d, x0 + 340, 272)
    return im


# --- Partager sur le web --------------------------------------------------

def mini_model(d, x, y, scale=1.0, angle=0.0):
    s = scale
    iso_box(d, x, y, 70 * s, 34 * s, 60 * s, '#E9EEF4', '#C5D0DC', '#D8E0E9', '#7A8CA3')
    off = 10 * math.sin(angle)
    d.line((x - 40 * s, y - 40 * s + off * .2, x + 56 * s, y - 70 * s + off * .2), fill='#D9534F', width=max(2, int(5 * s)))
    d.line((x - 30 * s, y - 28 * s, x + 66 * s, y - 58 * s), fill=BLUE, width=max(2, int(5 * s)))


def publish_web(t):
    im, d = base('Partager la vue 3D sur le web', 'Vue 3D active → préparation → liens de consultation et d’édition')
    card(d, (24, 74, 262, 306))
    d.text((40, 84), 'Revit · Vue 3D', font=SEMI, fill=INK)
    mini_model(d, 130, 238, 1.15)
    prog = smooth((t - .4) / 2.0)
    d.rounded_rectangle((40, 274, 246, 284), radius=5, fill='#E1E8F0')
    if prog > 0:
        d.rounded_rectangle((40, 274, 40 + int(206 * prog), 284), radius=5, fill='#34B3A8')
    d.text((40, 250), 'Préparation…' if prog < 1 else 'Prête', font=TINY, fill=MUTED if prog < 1 else GREEN)
    if prog >= 1:
        tick(d, 82, 254)

    k = appear(t, 2.4, .5)
    if k > 0:
        ax = 268 + int(14 * k)
        d.text((ax, 172), '→', font=BOLD, fill=BLUE)
    bx = 316
    card(d, (bx, 74, 615, 306), 'white' if k > 0 else BG)
    d.rectangle((bx + 2, 76, 613, 100), fill='#E8EEF5')
    for j, c in enumerate(('#E06C5A', '#E8B54A', '#6BBF73')):
        d.ellipse((bx + 12 + j * 16, 82, bx + 22 + j * 16, 92), fill=c)
    d.rounded_rectangle((bx + 70, 80, 600, 96), radius=7, fill='white')
    d.text((bx + 80, 79), 'Site BIMaestro', font=TINY, fill=MUTED)
    if k > 0:
        mini_model(d, bx + 150, 228 - int(10 * (1 - k)), 1.0, t * 1.6)
    for j, label in enumerate(('Lien de consultation', 'Lien d’édition')):
        kk = appear(t, 3.4 + j * .5, .4)
        if kk <= 0:
            continue
        y = 244 + j * 30
        d.rounded_rectangle((bx + 14, y, 600, y + 24), radius=6, fill=mix('#FFFFFF', '#EAF3FC', kk), outline=LINE)
        d.text((bx + 24, y + 2), label, font=TINY, fill=INK)
        d.rounded_rectangle((530, y + 3, 596, y + 21), radius=4, fill=BLUE)
        d.text((541, y + 1), 'Copier', font=TINY, fill='white')
    return im


# --- Mes maquettes WEB ----------------------------------------------------

def web_storage(t):
    im, d = base('Mes maquettes WEB', 'Revit et Navisworks • un stockage partagé • valeurs illustratives')
    card(d, (24, 66, 615, 310))
    used = 412 * smooth((t - .2) / 1.4)
    d.text((40, 76), 'Stockage utilisé   %d Mo / 1 Go   ·   3 maquettes' % used, font=SMALL, fill=INK)
    d.rounded_rectangle((40, 106, 598, 118), radius=6, fill='#E1E8F0')
    if used > 0:
        d.rounded_rectangle((40, 106, 40 + int(558 * used / 1000), 118), radius=6, fill=BLUE)
    d.rectangle((40, 130, 598, 156), fill='#E8EEF5')
    for x, label in ((50, 'Maquette'), (328, 'Stockage'), (446, 'Expiration')):
        d.text((x, 132), label, font=TINY, fill=MUTED)
    rows = (('Bâtiment A', 'Revit', '180 Mo', '12/01/2027'),
            ('Local technique', 'Navisworks', '140 Mo', '03/02/2027'),
            ('Réseaux CVC', 'Revit', '92 Mo', '28/12/2026'))
    sel = 2 if t > 2.2 else -1
    for j, (name, app, size, date) in enumerate(rows):
        y = 160 + j * 34
        if j == sel:
            d.rectangle((40, y, 598, y + 32), fill='#DCEBFB')
        d.text((50, y + 5), name, font=SMALL, fill=INK)
        tag = '#7A5BC6' if app == 'Navisworks' else BLUE
        tw = d.textlength(app, font=TINY) + 14
        nx = 58 + d.textlength(name, font=SMALL)
        d.rounded_rectangle((nx, y + 8, nx + tw, y + 26), radius=4, fill=mix(tag, '#FFFFFF', .82))
        d.text((nx + 7, y + 7), app, font=TINY, fill=tag)
        d.text((328, y + 5), size, font=SMALL, fill=INK)
        d.text((446, y + 5), date, font=SMALL, fill=INK)
    pressed = 3.2 < t < 3.6
    d.rounded_rectangle((40, 270, 236, 300), radius=6,
                        fill=mix(GREEN, INK, .25) if pressed else (GREEN if sel >= 0 else '#B9C6D3'))
    d.text((54, 273), 'Nettoyer les maquettes', font=TINY, fill='white')
    d.rounded_rectangle((248, 270, 352, 300), radius=6, outline=LINE, width=2, fill='white')
    d.text((266, 273), 'Actualiser', font=TINY, fill=INK)
    if t > 3.6:
        k = appear(t, 3.6, .4)
        d.text((370, 268), 'Annotations retirées', font=TINY, fill=mix('#FFFFFF', GREEN, k))
        d.text((370, 285), 'Maquette 3D conservée', font=TINY, fill=mix('#FFFFFF', GREEN, k))
        tick(d, 540, 289, mix('#FFFFFF', GREEN, k))
    return im


# --- Importer du WEB ------------------------------------------------------

def import_web(t):
    im, d = base('Importer depuis le web', 'Fichier site ou réservations → volumes créés dans le projet Revit')
    card(d, (24, 74, 214, 306))
    d.text((40, 84), 'Site BIMaestro', font=SEMI, fill=INK)
    # Web view with annotated openings.
    d.rectangle((44, 122, 194, 222), fill='#EEF2F7', outline='#AFBDCC')
    d.rectangle((110, 122, 122, 222), fill='#B8C4D1')
    d.line((44, 164, 194, 164), fill=BLUE, width=5)
    d.line((44, 196, 194, 196), fill='#D9534F', width=5)
    for y in (164, 196):
        d.rounded_rectangle((104, y - 11, 128, y + 11), radius=3, outline=ORANGE, width=3)
    d.text((44, 230), 'Réservations en ligne', font=TINY, fill=MUTED)

    card(d, (326, 74, 615, 306))
    d.text((342, 84), 'Revit · projet d’origine', font=SEMI, fill=INK)
    d.rectangle((346, 122, 596, 256), fill='#F7F9FB', outline='#AFBDCC')
    d.rectangle((462, 122, 480, 256), fill='#C3CDD8', outline='#8E9BA9')
    d.line((346, 170, 596, 170), fill=BLUE, width=6)
    d.line((346, 214, 596, 214), fill='#D9534F', width=6)
    # File travels from the web card to Revit (drawn above both cards).
    k = smooth((t - .6) / 1.4)
    fx = int(44 + 300 * k)
    fy = int(266 - 60 * math.sin(math.pi * k))
    if t < 2.5:
        d.rounded_rectangle((fx, fy, fx + 150, fy + 28), radius=6, fill='white', outline=BLUE, width=2)
        d.text((fx + 10, fy + 3), '.bimaestro… .json', font=TINY, fill=BLUE)
    created = 0
    for j, y in enumerate((170, 214)):
        kk = appear(t, 2.6 + j * .5, .4)
        if kk <= 0:
            continue
        created += 1
        g = int(4 * (1 - kk))
        d.rounded_rectangle((456 - g, y - 16 - g, 486 + g, y + 16 + g), radius=3,
                            fill=mix('#F7F9FB', '#F6C9A2', kk), outline=ORANGE, width=3)
    if created:
        d.text((346, 266), '%d volume%s de réservation créé%s' % (created, 's' if created > 1 else '',
                                                                 's' if created > 1 else ''), font=TINY, fill=INK)
        d.text((346, 284), 'Réservation web · Lot 2', font=TINY, fill=ORANGE)
    return im


SCENES = {'BetaStepToRevit': step_to_revit, 'FamilyToolsWindow': family_tools,
          'BetaPublishWeb': publish_web, 'BetaWebStorage': web_storage,
          'BetaImportWeb': import_web}
POSTER_FRAME = {'BetaStepToRevit': 100, 'FamilyToolsWindow': 20, 'BetaPublishWeb': 100,
                'BetaWebStorage': 90, 'BetaImportWeb': 100}


def generate(name):
    ffmpeg = shutil.which('ffmpeg')
    if not ffmpeg:
        raise RuntimeError('ffmpeg must be on PATH')
    ROOT.mkdir(parents=True, exist_ok=True)
    command = [ffmpeg, '-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo',
               '-pixel_format', 'rgb24', '-video_size', '640x360', '-framerate', '20',
               '-i', '-', '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
               '-movflags', '+faststart', str(ROOT / (name + '.mp4'))]
    with subprocess.Popen(command, stdin=subprocess.PIPE) as process:
        for frame in range(120):
            im = SCENES[name](frame / 20)
            if frame == POSTER_FRAME[name]:
                im.save(ROOT / (name + 'Poster.png'))
            process.stdin.write(im.tobytes())
        process.stdin.close()
        if process.wait() != 0:
            raise RuntimeError('Video encoding failed: ' + name)
    print(name)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('names', nargs='*', choices=list(SCENES))
    parser.add_argument('--preview', help='Write sample frames to this folder instead of encoding')
    args = parser.parse_args()
    for name in args.names or SCENES:
        if args.preview:
            out = Path(args.preview)
            out.mkdir(parents=True, exist_ok=True)
            for frame in (10, 40, 70, 100, 119):
                SCENES[name](frame / 20).save(out / ('%s_%03d.png' % (name, frame)))
        else:
            generate(name)
