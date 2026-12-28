import sys, json, numpy as np
from scipy import ndimage
import matplotlib; matplotlib.use("Agg"); import matplotlib.pyplot as plt
from matplotlib.patches import Rectangle
A = np.load(sys.argv[1]); out = sys.argv[2]
F, FC, lab = A[:,:3], A[:,3:6], A[:,6].astype(int)
G = 0.04
def fit(idx):
    S = F[idx]
    ij = np.floor(S[:,:2]/G).astype(int); o = ij.min(0); ij -= o
    grid = np.zeros(ij.max(0)+1, int); np.add.at(grid, (ij[:,0],ij[:,1]), 1)
    occ = grid >= 3
    occ = ndimage.binary_opening(occ, iterations=1) if occ.sum() > 40 else occ
    L, n = ndimage.label(occ)
    if n == 0: return None
    sizes = ndimage.sum(occ, L, range(1,n+1)); big = [k+1 for k,s in enumerate(sizes) if s >= min(sizes.max(), max(6, 0.25*sizes.max()))]
    m = np.isin(L, big)
    cells = np.argwhere(m); lo = (cells.min(0)+o)*G; hi = (cells.max(0)+o+1)*G
    inside = m[ij[:,0], ij[:,1]]; Z = S[inside,2]
    if len(Z) < 60: return None
    return dict(x0=lo[0],y0=lo[1],x1=hi[0],y1=hi[1], zmin=float(np.percentile(Z,1)), zmax=float(np.percentile(Z,99.5)), n=int(inside.sum()), idx=idx[inside])
groups = [np.where(lab==k)[0] for k in range(lab.max()+1) if (lab==k).sum() >= 120]
boxes = [b for b in (fit(g) for g in groups) if b]
# merge overlapping footprints with vertical overlap
def ov(a,b):
    ix = max(0, min(a["x1"],b["x1"])-max(a["x0"],b["x0"])); iy = max(0, min(a["y1"],b["y1"])-max(a["y0"],b["y0"]))
    ar = lambda c:(c["x1"]-c["x0"])*(c["y1"]-c["y0"]); return ix*iy/min(ar(a),ar(b))
changed=True
while changed:
    changed=False
    for i in range(len(boxes)):
        for j in range(i+1,len(boxes)):
            if ov(boxes[i],boxes[j]) > 0.35:
                nb = fit(np.concatenate([boxes[i]["idx"],boxes[j]["idx"]]))
                if nb: boxes[i]=nb; boxes.pop(j); changed=True; break
        if changed: break
WALLS = dict(xmin=-4.85, xmax=-0.55, ymin=-5.05, ymax=0.05)
def classify(b):
    W = b["x1"]-b["x0"]; D = b["y1"]-b["y0"]; L,P = max(W,D),min(W,D); z0,z1 = b["zmin"],b["zmax"]
    if b["x1"] < WALLS["xmin"]+0.05: return "niche fenêtre (plantes)"
    if z0 > 0.5 and z1-z0 < 0.5 and L > 0.5: return "étagère murale"
    if L > 0.9 and P > 0.6 and 0.6 < z1 < 1.3 and z0 < 0.3: return "table / bureau"
    if L < 0.75 and P < 0.75 and z0 < 0.3 and 0.6 < z1 < 1.15 and P > 0.3: return "chaise"
    if z0 < 0.3 and z1 > 1.3 and P < 0.7: return "meuble haut / bibliothèque"
    if z0 < 0.3 and z1 <= 1.3 and P < 0.7 and L > 0.5: return "meuble bas / caisson"
    if L < 0.5 and P < 0.5: return "petit objet"
    return "à classer"
res=[]
for b in boxes:
    W = b["x1"]-b["x0"]; D = b["y1"]-b["y0"]
    if max(W,D) < 0.3 and b["zmax"]-b["zmin"] < 0.3: continue
    c = classify(b)
    res.append(dict(classe=c, cx=round((b["x0"]+b["x1"])/2,3), cy=round((b["y0"]+b["y1"])/2,3), largeur=round(max(W,D),2), profondeur=round(min(W,D),2),
        hauteur=round(b["zmax"],2), z_bas=round(b["zmin"],2), rotation_deg=0 if W>=D else 90, n_points=b["n"], x0=b["x0"],y0=b["y0"],x1=b["x1"],y1=b["y1"]))
res.sort(key=lambda r:(r["classe"]=="petit objet", -r["largeur"]*r["profondeur"]))
for i,r in enumerate(res): r["id"]=i+1
for r in res: print(f'{r["id"]:2d} {r["classe"]:28s} {r["largeur"]:.2f} x {r["profondeur"]:.2f}  h={r["hauteur"]:.2f} (bas {r["z_bas"]:.2f})  centre ({r["cx"]:.2f},{r["cy"]:.2f})')
json.dump(res, open(out+".json","w",encoding="utf8"), indent=1, ensure_ascii=False)
col = {"table / bureau":"#1f9d55","chaise":"#e3342f","meuble bas / caisson":"#3490dc","meuble haut / bibliothèque":"#6574cd","étagère murale":"#9561e2","niche fenêtre (plantes)":"#38c172","petit objet":"#aaaaaa","à classer":"#f6993f"}
fig,ax = plt.subplots(figsize=(13,13))
o_=np.argsort(F[:,2]); ax.scatter(F[o_,0],F[o_,1],c=FC[o_],s=0.4,alpha=0.6)
for r in res:
    ax.add_patch(Rectangle((r["x0"],r["y0"]),r["x1"]-r["x0"],r["y1"]-r["y0"],fill=r["classe"]!="petit objet",fc=col[r["classe"]]+"40",ec=col[r["classe"]],lw=2))
    if r["classe"]!="petit objet": ax.text(r["cx"],r["cy"],str(r["id"]),ha="center",va="center",fontsize=11,weight="bold")
ax.plot([WALLS["xmin"],WALLS["xmax"],WALLS["xmax"],WALLS["xmin"],WALLS["xmin"]],[WALLS["ymin"],WALLS["ymin"],WALLS["ymax"],WALLS["ymax"],WALLS["ymin"]],"k-",lw=3)
from matplotlib.lines import Line2D
ax.legend(handles=[Line2D([0],[0],color=v,lw=6,label=k) for k,v in col.items()],loc="upper left",bbox_to_anchor=(1,1))
ax.set_aspect("equal"); ax.grid(alpha=.3); ax.set_title("Meubles détectés (vue de dessus, m)")
plt.savefig(out+".png",dpi=70,bbox_inches="tight")
