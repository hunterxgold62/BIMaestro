"""Convertit les passages **entre doubles astérisques** en « gras » Unicode pour LinkedIn.

LinkedIn n'accepte pas le gras : on remplace donc les lettres par les caractères
« Mathematical Sans-Serif Bold » (𝗔𝗕𝗖…), qui s'affichent en gras partout.
Les lettres accentuées n'existent pas dans ce jeu : on garde l'accent en caractère
combinant (é -> 𝗲 + ◌́). Ç/œ/æ et la ponctuation restent tels quels.

Usage : python gras_linkedin.py <entree.md> <sortie.txt>
Seule la partie entre les deux lignes « --- » est convertie et écrite (le post à coller).
"""
import re
import sys
import unicodedata


def gras(texte):
    out = []
    for ch in unicodedata.normalize('NFD', texte):
        o = ord(ch)
        if 'A' <= ch <= 'Z':
            out.append(chr(0x1D5D4 + o - ord('A')))
        elif 'a' <= ch <= 'z':
            out.append(chr(0x1D5EE + o - ord('a')))
        elif '0' <= ch <= '9':
            out.append(chr(0x1D7EC + o - ord('0')))
        else:
            out.append(ch)
    return unicodedata.normalize('NFC', ''.join(out))


src, dst = sys.argv[1], sys.argv[2]
texte = open(src, encoding='utf-8').read()
parties = re.split(r'^---\s*$', texte, flags=re.M)
post = parties[1].strip() if len(parties) >= 2 else texte.strip()
post = re.sub(r'\*\*(.+?)\*\*', lambda m: gras(m.group(1)), post)
open(dst, 'w', encoding='utf-8').write(post + '\n')
print(post)
