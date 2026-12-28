import sys, laspy, numpy as np
las = laspy.read(sys.argv[1])
h = las.header
print("version", h.version, "fmt", h.point_format.id, "n", h.point_count)
print("dims", list(h.point_format.dimension_names))
print("scales", h.scales, "offsets", h.offsets)
xyz = np.vstack([las.x, las.y, las.z]).T
print("min", xyz.min(0), "max", xyz.max(0), "ext", xyz.max(0)-xyz.min(0))
for d in ["red","green","blue","intensity","classification"]:
    if d in h.point_format.dimension_names:
        a = np.asarray(las[d]); print(d, a.min(), a.max(), np.unique(a)[:10] if d=="classification" else "")
for v in h.vlrs: print("vlr", v)
# z histogram
hist, edges = np.histogram(xyz[:,2], bins=40)
for c,e in zip(hist,edges): print(f"{e:8.3f} {c}")
# spacing
from scipy.spatial import cKDTree
idx = np.random.default_rng(0).choice(len(xyz), 20000, replace=False)
d,_ = cKDTree(xyz).query(xyz[idx], k=2); print("median spacing", np.median(d[:,1]))
