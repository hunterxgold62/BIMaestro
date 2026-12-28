# -*- coding: utf-8 -*-
"""Genere une musique d'ambiance libre de droits (synthese ffmpeg) : python musique.py <duree_s>
Progression Am - F - C - G, 120 bpm : nappe + basse + arpege + pulsation douce."""
import os, subprocess, sys

ICI = os.path.dirname(os.path.abspath(__file__))
SORTIE = os.path.join(ICI, "_tmp", "musique.wav")
PI = "PI"
# (basse, notes de l'accord)
ACCORDS = [
    (110.00, [220.00, 261.63, 329.63]),   # Am
    (87.31, [174.61, 220.00, 261.63]),    # F
    (130.81, [196.00, 261.63, 329.63]),   # C
    (98.00, [196.00, 246.94, 293.66]),    # G
]
SLOT = 4.0
CYCLE = SLOT * len(ACCORDS)


def pad(f):
    return f"(0.5*sin(2*{PI}*{f}*t)+0.3*sin(2*{PI}*{f*1.004:.3f}*t)+0.12*sin(2*{PI}*{2*f}*t))"


def expr():
    m = f"mod(t,{CYCLE})"
    voix_pad, voix_basse, choix_arp = [], [], []
    for k, (b, notes) in enumerate(ACCORDS):
        a, z = k * SLOT, (k + 1) * SLOT
        env = f"(between({m},{a},{z})*min(1,({m}-{a})/0.7)*min(1,({z}-{m})/0.7))"
        voix_pad.append(f"{env}*({'+'.join(pad(f) for f in notes)})")
        voix_basse.append(f"{env}*sin(2*{PI}*{b}*t)")
        arp = notes + [notes[0] * 2]
        i = "mod(floor(t*4),4)"
        f_arp = f"if(eq({i},0),{arp[0]*2},if(eq({i},1),{arp[1]*2},if(eq({i},2),{arp[2]*2},{arp[3]*2})))"
        choix_arp.append(f"between({m},{a},{z}-0.0001)*{f_arp}")
    freq_arp = "(" + "+".join(choix_arp) + ")"
    pluck = f"sin(2*{PI}*{freq_arp}*t)*exp(-14*mod(t,0.25))*min(1,mod(t,0.25)/0.004)"
    pulse = f"sin(2*{PI}*55*t)*exp(-12*mod(t,0.5))"
    return (f"0.05*({'+'.join(voix_pad)})"
            f"+0.16*({'+'.join(voix_basse)})"
            f"+0.07*{pluck}"
            f"+0.10*{pulse}")


def generer(duree):
    os.makedirs(os.path.dirname(SORTIE), exist_ok=True)
    fe = os.path.join(ICI, "_tmp", "musique_expr.txt")
    filtres = (f"lowpass=f=3200,aecho=0.8:0.6:90|180:0.25|0.15,"
               f"afade=t=in:d=0.2,afade=t=out:st={duree-3}:d=3,loudnorm=I=-20:TP=-2")
    with open(fe, "w") as fh:
        fh.write(f"aevalsrc=exprs='{expr()}':s=44100:d={duree},{filtres}[a]")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-/filter_complex", fe, "-map", "[a]",
                    "-ar", "44100", "-ac", "2", SORTIE], check=True)
    return SORTIE


if __name__ == "__main__":
    print(generer(float(sys.argv[1]) if len(sys.argv) > 1 else 60))
