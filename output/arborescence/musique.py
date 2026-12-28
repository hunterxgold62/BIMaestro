"""Petite musique d'accompagnement originale (synthèse pure, libre de droits).
Usage : python musique.py <durée_s> <sortie.wav>
Ambiance « tech / corporate » douce : nappe, arpège en pincé, basse, kick léger et charley.
"""
import math, random, struct, sys, wave

DUREE = float(sys.argv[1]) if len(sys.argv) > 1 else 24.0
OUT = sys.argv[2] if len(sys.argv) > 2 else 'musique.wav'
SR = 44100
BPM = 104
BEAT = 60 / BPM
N = int(DUREE * SR)
L = [0.0] * N
R = [0.0] * N
random.seed(7)

def f(midi):
    return 440 * 2 ** ((midi - 69) / 12)

# Progression : Cmaj9 - Am9 - Fmaj7 - G6 (une mesure de 4 temps chacune)
ACCORDS = [
    (36, [60, 64, 67, 71, 74]),
    (33, [57, 60, 64, 67, 71]),
    (29, [57, 60, 64, 65, 69]),
    (31, [59, 62, 64, 67, 71]),
]

def add(i0, sig, gl, gr):
    for k, v in enumerate(sig):
        i = i0 + k
        if i >= N:
            break
        L[i] += v * gl
        R[i] += v * gr

def note(freq, dur, amp, attack, decay_tau, harm=(1.0,), detune=0.0):
    n = int(dur * SR)
    out = []
    ph = random.random() * 6.28
    for k in range(n):
        t = k / SR
        env = min(1.0, t / attack) * math.exp(-t / decay_tau)
        env *= min(1.0, (dur - t) / 0.08)  # fin douce
        s = 0.0
        for h, a in enumerate(harm, 1):
            s += a * math.sin(2 * math.pi * freq * h * t * (1 + detune) + ph)
        out.append(amp * env * s)
    return out

mesure = 4 * BEAT
nb_mesures = int(DUREE / mesure) + 1
for m in range(nb_mesures):
    basse, notes = ACCORDS[m % 4]
    t0 = m * mesure
    i0 = int(t0 * SR)
    # Nappe : notes tenues, attaque lente, deux voix légèrement désaccordées (stéréo)
    for nt in notes[:4]:
        add(i0, note(f(nt), mesure + 0.3, 0.035, 0.6, 6.0, (1, 0.25)), 0.9, 0.5)
        add(i0, note(f(nt), mesure + 0.3, 0.035, 0.6, 6.0, (1, 0.25), detune=0.003), 0.5, 0.9)
    # Basse : fondamentale sur les temps 1 et 3
    for b in (0, 2):
        add(i0 + int(b * BEAT * SR), note(f(basse), BEAT * 1.8, 0.16, 0.01, 0.5, (1, 0.4, 0.1)), 0.8, 0.8)
    # Arpège pincé en croches (commence à la 2e mesure)
    if m >= 1:
        motif = [0, 2, 1, 3, 4, 3, 2, 1]
        for c in range(8):
            nt = notes[motif[c]] + 12
            pan = 0.35 + 0.3 * (c % 2)
            add(i0 + int(c * BEAT / 2 * SR), note(f(nt), BEAT * 0.9, 0.05, 0.004, 0.18, (1, 0.3, 0.12)), 1 - pan, pan)
    # Batterie (à partir de la 2e mesure) : kick sur 1 et 3, charley sur les contretemps
    if m >= 1:
        for b in range(4):
            ib = i0 + int(b * BEAT * SR)
            if b in (0, 2):
                kick = []
                for k in range(int(0.25 * SR)):
                    t = k / SR
                    fr = 45 + 90 * math.exp(-t / 0.03)
                    kick.append(0.32 * math.exp(-t / 0.09) * math.sin(2 * math.pi * fr * t))
                add(ib, kick, 0.8, 0.8)
            hat = [0.03 * math.exp(-(k / SR) / 0.025) * (random.random() * 2 - 1) for k in range(int(0.08 * SR))]
            add(ib + int(BEAT / 2 * SR), hat, 0.6, 0.9)

# Fondu d'entrée et de sortie, normalisation
fin = 2.0
for i in range(N):
    t = i / SR
    g = min(1.0, t / 0.8) * min(1.0, (DUREE - t) / fin)
    L[i] *= g
    R[i] *= g
pic = max(max(abs(x) for x in L), max(abs(x) for x in R)) or 1
k = 0.85 / pic
with wave.open(OUT, 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes(b''.join(struct.pack('<hh', int(L[i] * k * 32767), int(R[i] * k * 32767)) for i in range(N)))
print('OK', OUT, f'{DUREE:.1f} s')
