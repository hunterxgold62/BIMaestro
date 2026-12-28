import sys, json, numpy as np
import matplotlib; matplotlib.use("Agg"); import matplotlib.pyplot as plt
from matplotlib.patches import Rectangle
A = np.load(sys.argv[1]); boxes = json.load(open(sys.argv[2], encoding="utf8")); out = sys.argv[3]
P = A[:,:3].astype(np.float64); C = np.clip(A[:,3:],0,1)
th = np.arctan2(0.026, 0.999); R = np.array([[np.cos(-th),-np.sin(-th)],[np.sin(-th),np.cos(-th)]]); P[:,:2] = P[:,:2]@R.T
m = (P[:,0] > -6) & (P[:,0] < -0.1) & (P[:,1] > -5.4) & (P[:,1] < 0.6) & (P[:,2] < 3.2); P, C = P[m], C[m]
def cut(ax, axis, pos, thick, title, view_from_neg=True, rng=None):
    # axis = horizontal axis index along which slab is taken (0 = cut at x=pos, view y-z; 1 = cut at y=pos, view x-z)
    s = np.abs(P[:,axis]-pos) < thick/2
    h = 1-axis
    Q, K = P[s], C[s]
    depth = Q[:,axis]-pos; o = np.argsort(depth if view_from_neg else -depth)  # nearest drawn on top
    ax.scatter(Q[o,h], Q[o,2], c=K[o], s=0.6, linewidths=0)
    ax.axhline(0, color="k", lw=1); ax.set_aspect("equal"); ax.grid(alpha=.25)
    ax.set_title(title, fontsize=12); ax.set_xlabel("x (m)" if h==0 else "y (m)"); ax.set_ylabel("z (m)")
    if rng: ax.set_xlim(*rng)
    ax.set_ylim(-0.1, 2.9)
    return Q
# --- sections through furniture
secs = [(1,-1.38,0.12,"Coupe A-A : y = -1,38 (table centrale), vue vers +y"),
        (1,-4.20,0.12,"Coupe B-B : y = -4,20 (bureau en L), vue vers +y"),
        (1,-4.75,0.12,"Coupe C-C : y = -4,75 (caisson, chaise, meuble haut), vue vers +y"),
        (0,-3.30,0.12,"Coupe D-D : x = -3,30 (traverse les deux tables), vue vers +x"),
        (0,-0.80,0.12,"Coupe E-E : x = -0,80 (étagères mur droit), vue vers +x"),
        (0,-5.40,0.20,"Coupe F-F : x = -5,40 (niche fenêtre / plantes), vue vers +x")]
fig, axs = plt.subplots(3,2, figsize=(22,17))
for ax,(a,p,t,ti) in zip(axs.flat, secs): cut(ax,a,p,t,ti)
plt.tight_layout(); plt.savefig(out+"_coupes.png", dpi=72)
# plan key with section lines
fig, ax = plt.subplots(figsize=(9,9))
s = (P[:,2]>0.1)&(P[:,2]<1.6); o=np.argsort(P[s,2]); ax.scatter(P[s,0][o],P[s,1][o],c=C[s][o],s=0.15)
for a,p,t,ti in secs:
    L = ti.split(" ")[1]
    if a==1: ax.plot([-6,-0.1],[p,p],"r-",lw=1.5); ax.text(-6.05,p,L,color="r",ha="right",va="center",weight="bold")
    else: ax.plot([p,p],[-5.4,0.6],"r-",lw=1.5); ax.text(p,0.65,L,color="r",ha="center",weight="bold")
ax.set_aspect("equal"); ax.grid(alpha=.3); ax.set_title("Plan de repérage des coupes")
plt.savefig(out+"_reperage.png", dpi=72, bbox_inches="tight")
# --- 4 wall elevations: slab of 0.9 m in front of each wall, viewed from inside
W = dict(xmin=-4.85, xmax=-0.55, ymin=-5.05, ymax=0.05)
els = [("Élévation mur nord (y≈0)",1,W["ymax"]-0.45,0.9,False),("Élévation mur sud (y≈-5)",1,W["ymin"]+0.45,0.9,True),
       ("Élévation mur est (x≈-0,55)",0,W["xmax"]-0.45,0.9,False),("Élévation mur ouest + niche (x≈-4,85)",0,W["xmin"]-0.2,1.3,True)]
fig, axs = plt.subplots(2,2, figsize=(22,13))
for ax,(ti,a,p,t,neg) in zip(axs.flat, els):
    cut(ax,a,p,t,ti, view_from_neg=not neg)
    if a==1 and not neg: ax.invert_xaxis()
    if a==0 and neg: ax.invert_xaxis()
plt.tight_layout(); plt.savefig(out+"_elevations.png", dpi=72)
# --- per-object detail: plan, front, side, with box
main = [b for b in boxes if b["classe"] not in ("petit objet","niche fenêtre (plantes)")][:8]
fig, axs = plt.subplots(len(main),3, figsize=(18,4.6*len(main)))
for row,b in zip(axs,main):
    pad=0.15; s=(P[:,0]>b["x0"]-pad)&(P[:,0]<b["x1"]+pad)&(P[:,1]>b["y0"]-pad)&(P[:,1]<b["y1"]+pad)&(P[:,2]>0.03)&(P[:,2]<b["hauteur"]+0.3)
    Q,K=P[s],C[s]
    for ax,(h,v,nm,d) in zip(row,[(0,1,"plan",2),(0,2,"face (vue vers +y)",1),(1,2,"côté (vue vers +x)",0)]):
        o=np.argsort(Q[:,d] if d!=1 else -Q[:,1]); o=np.argsort(Q[:,d]) if d==2 else (np.argsort(-Q[:,d]))
        ax.scatter(Q[o,h],Q[o,v],c=K[o],s=1.2,linewidths=0)
        if v==1: ax.add_patch(Rectangle((b["x0"],b["y0"]),b["x1"]-b["x0"],b["y1"]-b["y0"],fill=False,ec="r",lw=1.5))
        else:
            lo,hi=(b["x0"],b["x1"]) if h==0 else (b["y0"],b["y1"])
            ax.add_patch(Rectangle((lo,b["z_bas"]),hi-lo,b["hauteur"]-b["z_bas"],fill=False,ec="r",lw=1.5))
        ax.set_aspect("equal"); ax.grid(alpha=.25)
        ax.set_title(f'n°{b["id"]} {b["classe"]} — {nm}' if h==0 and v==1 else nm, fontsize=11)
    row[0].text(0.01,0.01,f'{b["largeur"]:.2f} × {b["profondeur"]:.2f} m, h {b["hauteur"]:.2f}',transform=row[0].transAxes,fontsize=10,bbox=dict(fc="w",alpha=.8))
plt.tight_layout(); plt.savefig(out+"_objets.png", dpi=60)
print("ok")
