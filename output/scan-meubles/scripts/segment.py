import sys, json, numpy as np, open3d as o3d
import matplotlib; matplotlib.use("Agg"); import matplotlib.pyplot as plt
from matplotlib.patches import Polygon
A = np.load(sys.argv[1]); out = sys.argv[2]
xyz, rgb = A[:,:3].astype(np.float64), A[:,3:].astype(np.float64)
pc = o3d.geometry.PointCloud(o3d.utility.Vector3dVector(xyz)); pc.colors = o3d.utility.Vector3dVector(rgb)
d = pc.voxel_down_sample(0.02)
P = np.asarray(d.points); C = np.asarray(d.colors)
# align room to axes using dominant wall direction
th = np.arctan2(0.026, 0.999); R = np.array([[np.cos(-th),-np.sin(-th)],[np.sin(-th),np.cos(-th)]])
P[:,:2] = P[:,:2] @ R.T
keep = np.ones(len(P), bool)
keep &= P[:,2] > 0.04              # floor
# remove large planes (walls, sloped ceiling) iteratively
cur = np.where(keep)[0]; removed = []; parked = []
for i in range(40):
    if len(cur) < 3000: break
    q = o3d.geometry.PointCloud(o3d.utility.Vector3dVector(P[cur]))
    m, inl = q.segment_plane(0.03, 3, 3000)
    if len(inl) < 1500: break
    pts = P[cur][inl]; n = np.array(m[:3])
    span = np.ptp(pts, 0)
    horiz_len = max(span[0], span[1]); vert = abs(n[2]) < 0.2
    is_struct = (vert and span[2] > 1.5 and horiz_len > 1.2) or (abs(n[2]) < 0.97 and not vert and pts[:,2].min() > 1.2) or (abs(n[2])>0.97 and pts[:,2].mean()>2.0)
    print(i, np.round(m,2), len(inl), np.round(span,2), "STRUCT" if is_struct else "park")
    if is_struct: removed.append(cur[inl])
    else: parked.append(cur[inl])
    cur = np.delete(cur, inl)
cur = np.concatenate([cur]+parked)
keep[:] = False; keep[cur] = True
keep &= P[:,2] < 2.2
keep &= P[:,2] > 0.10
# drop slanted 'hole filling' surfaces (mesh interpolation): neither horizontal nor vertical
d.points = o3d.utility.Vector3dVector(P)
d.estimate_normals(o3d.geometry.KDTreeSearchParamHybrid(radius=0.06, max_nn=30))
nz = np.abs(np.asarray(d.normals)[:,2])
slant = (nz > 0.35) & (nz < 0.88)
print("slanted removed", (keep & slant).sum())
keep &= ~slant
# strip thin slab near the room boundary walls only where nothing protrudes: skip
F = P[keep]; FC = C[keep]
q = o3d.geometry.PointCloud(o3d.utility.Vector3dVector(F))
lab = np.array(q.cluster_dbscan(eps=0.05, min_points=8))
print("clusters", lab.max()+1, "noise", (lab<0).sum(), "furniture pts", len(F))
objs = []
for k in range(lab.max()+1):
    S_ = F[lab==k]
    if len(S_) < 150: continue
    xy = S_[:,:2]; c = xy.mean(0)
    # min-area rectangle via angle sweep
    best=None
    for a in np.radians(np.arange(0,90,1.0)):
        r = np.array([[np.cos(a),np.sin(a)],[-np.sin(a),np.cos(a)]]); u = (xy-c)@r.T
        lo,hi = np.percentile(u,1,0), np.percentile(u,99,0); ar = np.prod(hi-lo)
        if best is None or ar<best[0]: best=(ar,a,lo,hi)
    ar,a,lo,hi = best
    zlo, zhi = np.percentile(S_[:,2],1), np.percentile(S_[:,2],99.5)
    w,dpt = hi-lo; h = zhi-zlo
    if max(w,dpt) < 0.25 and h < 0.25: continue
    # horizontal top surface: share of points in the top 5cm
    top = (S_[:,2] > zhi-0.05).mean()
    objs.append(dict(id=len(objs), n=int(len(S_)), cx=float(c[0]), cy=float(c[1]), angle_deg=float(np.degrees(a)),
        w=float(max(w,dpt)), d=float(min(w,dpt)), zmin=float(zlo), zmax=float(zhi), h=float(h), top_share=float(top),
        lo=lo.tolist(), hi=hi.tolist(), color=FC[lab==k].mean(0).tolist(), label_k=int(k)))
def classify(o):
    W,D,Z0,Z1 = o["w"],o["d"],o["zmin"],o["zmax"]
    if Z0 > 0.5 and Z1-Z0 < 0.6 and W > 0.6: return "plateau / étagère murale"
    if 0.6 < Z1 < 0.95 and W > 0.9 and D > 0.5: return "table"
    if 0.7 < Z1 < 1.15 and W < 0.75 and D < 0.75 and Z0 < 0.15: return "chaise"
    if Z1 > 1.2 and Z0 < 0.2 and D < 0.7: return "meuble haut / étagère"
    if Z1 < 1.2 and Z0 < 0.2 and D < 0.7 and W > 0.6: return "meuble bas / caisson"
    if W < 0.5 and D < 0.5: return "petit objet / plante"
    return "à classer"
for o in objs: o["classe"] = classify(o)
objs.sort(key=lambda o:-o["n"])
for o in objs: print(f'{o["id"]:2d} {o["classe"]:26s} n={o["n"]:6d} c=({o["cx"]:.2f},{o["cy"]:.2f}) {o["w"]:.2f}x{o["d"]:.2f} z {o["zmin"]:.2f}-{o["zmax"]:.2f} ang {o["angle_deg"]:.0f} top {o["top_share"]:.2f}')
json.dump(dict(rotation_deg=float(np.degrees(th)), floor_z_original=-2.376, objects=objs), open(out+".json","w"), indent=1, ensure_ascii=False)
np.save(out+"_furn.npy", np.hstack([F, FC, lab[:,None]]).astype(np.float32))
# plot
fig,ax = plt.subplots(1,2,figsize=(22,11))
o_ = np.argsort(F[:,2]); ax[0].scatter(F[o_,0],F[o_,1],c=FC[o_],s=0.3); ax[0].set_title("Points meubles (couleurs réelles)")
cmap = plt.get_cmap("tab20"); ax[1].scatter(F[:,0],F[:,1],c=[cmap(l%20) if l>=0 else (0.85,0.85,0.85,1) for l in lab],s=0.3); ax[1].set_title("Objets détectés + boîtes")
for o in objs:
    a=np.radians(o["angle_deg"]); r=np.array([[np.cos(a),np.sin(a)],[-np.sin(a),np.cos(a)]])
    lo,hi=o["lo"],o["hi"]; cr=np.array([[lo[0],lo[1]],[hi[0],lo[1]],[hi[0],hi[1]],[lo[0],hi[1]]])@r+np.array([o["cx"],o["cy"]])
    ax[1].add_patch(Polygon(cr,fill=False,ec="k",lw=1.2)); ax[1].text(o["cx"],o["cy"],f'{o["id"]}',fontsize=9,ha="center",weight="bold")
for x in ax: x.set_aspect("equal"); x.grid(alpha=.3)
plt.savefig(out+".png",dpi=75,bbox_inches="tight")
