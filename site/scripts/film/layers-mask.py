import numpy as np, cv2
from scipy import ndimage as ni
o=cv2.imread('work/o.png'); H,W=o.shape[:2]
f=o.astype(np.float32)
# horizon profile
for x0,x1 in((1660,1720),(1800,1990)):
    print(x0,[(y,f[y,x0:x1].mean(0).round(0).astype(int).tolist()) for y in range(668,688)])
den=cv2.fastNlMeansDenoisingColored(o,None,6,6,5,15); cv2.imwrite('work/den.png',den)
d=cv2.imread('work/d.png',0)
sky0=(d==0); sky0[660:]=False
sky=cv2.erode(sky0.astype(np.uint8),np.ones((15,15)))>0
# poly fit of sky in two passes
yy,xx=np.mgrid[0:H,0:W].astype(np.float32); u=xx/W*2-1; v=yy/680*2-1
def basis(u,v,n=7): return np.stack([u**i*v**j for i in range(n) for j in range(n-i)],-1)
sel=np.flatnonzero(sky.ravel())[::7]
A=basis(u.ravel()[sel],v.ravel()[sel]).astype(np.float64)
df=den.reshape(-1,3).astype(np.float64)[sel]
w=np.ones(len(sel),bool)
for _ in range(3):
    c,*_=np.linalg.lstsq(A[w],df[w],rcond=None); r=np.abs(df-A@c).max(1); w=r<4*np.median(r)+1; print('res',np.median(r),np.percentile(r,99),w.mean())
B=np.zeros_like(f)
for y in range(0,700): B[y]=basis(u[y],v[y]).astype(np.float64)@c
res=np.abs(den.astype(np.float32)-B).max(2)
np.save('work/B0.npy',B)
cv2.imwrite('work/res.png',np.clip(res*6,0,255))
