import sys, laspy, numpy as np
import matplotlib; matplotlib.use("Agg"); import matplotlib.pyplot as plt
las = laspy.read(sys.argv[1]); out=sys.argv[2]
xyz = np.vstack([las.x, las.y, las.z]).T
rgb = np.vstack([las.red, las.green, las.blue]).T/65280.0
m = (xyz[:,0]<-0.2)&(xyz[:,0]>-6)&(xyz[:,1]>-5.5)&(xyz[:,1]<0.6)
xyz=xyz[m]; rgb=rgb[m]; xyz[:,2]+=2.376
print("room pts", len(xyz), "zmax", xyz[:,2].max(), "xy min", xyz[:,:2].min(0), "max", xyz[:,:2].max(0))
np.save(sys.argv[3], np.hstack([xyz,rgb]).astype(np.float32))
fig,ax=plt.subplots(1,3,figsize=(24,9))
for k,(lo,hi) in enumerate([(0.05,0.6),(0.6,1.2),(1.2,2.2)]):
    s=(xyz[:,2]>lo)&(xyz[:,2]<hi); o=np.argsort(xyz[s,2])
    ax[k].scatter(xyz[s,0][o],xyz[s,1][o],c=rgb[s][o],s=0.2); ax[k].set_aspect("equal"); ax[k].set_title(f"z {lo}-{hi} m"); ax[k].grid(alpha=.3)
plt.savefig(out,dpi=80,bbox_inches="tight")
