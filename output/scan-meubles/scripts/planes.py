import sys, laspy, numpy as np, open3d as o3d
import matplotlib; matplotlib.use("Agg"); import matplotlib.pyplot as plt
las = laspy.read(sys.argv[1]); out=sys.argv[2]
xyz = np.vstack([las.x, las.y, las.z]).T
rgb = np.vstack([las.red, las.green, las.blue]).T/65280.0
pc = o3d.geometry.PointCloud(o3d.utility.Vector3dVector(xyz)); pc.colors=o3d.utility.Vector3dVector(rgb)
d = pc.voxel_down_sample(0.03); print("down", len(d.points))
rest = d
for i in range(8):
    m, inl = rest.segment_plane(0.03, 3, 2000)
    sel = rest.select_by_index(inl); p=np.asarray(sel.points)
    print(i, np.round(m,3), len(inl), "ext", np.round(p.max(0)-p.min(0),2))
    rest = rest.select_by_index(inl, invert=True)
# 3 projections
P=np.asarray(d.points); C=np.asarray(d.colors)
fig,ax=plt.subplots(1,3,figsize=(21,7))
for k,(a,b) in enumerate([(0,1),(0,2),(1,2)]):
    ax[k].scatter(P[:,a],P[:,b],c=C,s=0.3); ax[k].set_aspect("equal"); ax[k].set_title(f"axes {a}-{b}")
plt.savefig(out,dpi=90,bbox_inches="tight")
