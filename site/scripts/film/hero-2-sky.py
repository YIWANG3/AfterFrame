# The sky as a smooth surface: work/full.png → work/P.npy, work/sk0.png
import numpy as np, cv2
from scipy import ndimage as ni
f=cv2.imread('work/full.png').astype(np.float32); f=f[:2200]; H,W=f.shape[:2]
G=lambda a,s: cv2.GaussianBlur(a,(0,0),s)
uu,vv=np.meshgrid(np.linspace(-1,1,W,dtype=np.float32),np.linspace(-1,1,H,dtype=np.float32))
bas=lambda u,v,n:np.stack([u**i*v**j for i in range(n) for j in range(n-i)],-1)
s=f[...,2]-f[...,0] # R-B
b=G(s,3); rough=(b<-12)&(G(f[...,1],3)<125)
l,n=ni.label(rough); sk=l==l[5,5]
for it in range(4):
    k=cv2.erode(sk.astype(np.uint8),np.ones((25,25)))>0
    if it==0: k&=~((uu>-0.4)&(uu<0.3)&(vv>0.25)&False)
    idx=np.flatnonzero(k); idx=np.random.default_rng(0).choice(idx,200000,False)
    A=bas(uu.ravel()[idx],vv.ravel()[idx],7); Y=f.reshape(-1,3)[idx]
    c,*_=np.linalg.lstsq(A,Y,rcond=None); r=Y-A@c; w=np.abs(G(r,0.1)).max(1)<3*1.48*np.median(np.abs(r)); c,*_=np.linalg.lstsq(A[w],Y[w],rcond=None)
    P=np.zeros_like(f); B=bas(uu,vv,7) if it==0 else B
    P=(B@c.astype(np.float32))
    d=G(f,2.2)-P; D=np.abs(d).max(2)
    fg=(D>7); l,n=ni.label(~fg); sk=l==l[5,5]; print(it,sk.mean(), np.abs((f-P)[k]).mean(), (f-P)[k].std(0))
np.save('work/P.npy',P.astype(np.float32)); cv2.imwrite('work/D.png',np.clip(D*8,0,255)[900:].astype(np.uint8)); cv2.imwrite('work/sk0.png',sk.astype(np.uint8)*255)
cv2.imwrite('work/Pv.png',P)
cv2.imwrite('work/dres.png',np.clip(128+12*G(f-P,20),0,255))
