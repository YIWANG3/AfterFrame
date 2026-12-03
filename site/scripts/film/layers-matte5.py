import numpy as np, cv2
from scipy import ndimage as ni, sparse as sp
from scipy.sparse.linalg import spsolve
from pymatting import estimate_alpha_cf, estimate_foreground_ml
o=cv2.imread('work/o.png'); H,W=o.shape[:2]; f=o.astype(np.float64)
den=cv2.imread('work/den.png').astype(np.float64); P=np.load('work/B0.npy').astype(np.float64)
G=lambda a,s: cv2.GaussianBlur(a,(0,0),s)
Y=np.arange(H)[:,None]; X=np.arange(W)[None]
hx=-1.3437e-2*np.arange(W)+6.98074e2+.35
hx=hx-0
def seg(Bm,t,tr):
    r=np.abs(den-Bm).max(2)
    T=np.where(X>1250,tr,t)
    fg=r>T; fg|=(Y>688); fg|=(X>1600)&(Y>hx[None])
    fg=ni.binary_closing(fg,iterations=1)
    l,_=ni.label(fg); fg=l==l[1300,1000]
    l,_=ni.label(~fg); sk=l==l[5,5]; return ~sk,sk
def refine(sk,er):
    k=ni.binary_erosion(sk,iterations=er,border_value=1); k&=~((X>1600)&(Y>hx[None]-3))
    R=np.where(k[...,None],np.clip(f-P,-25,25),0)
    num=0;de=0
    for s,c in((8,1.),(25,.03),(80,.0003)):
        num=num+G(R,s)*c; de=de+G(k.astype(float),s)*c
    return P+num/np.maximum(de,1e-9)[...,None]*np.clip(de/1e-7,0,1)[...,None]
fg,sk=seg(P,9,9)
for er,t,tr in((9,8,8),(6,8,6.5),(5,8,6.5)):
    B=refine(sk,er); fg,sk=seg(B,t,tr)
# clean tiny sky notches/grain specks on the mask outline
fg=ni.median_filter(fg.astype(np.uint8),5)>0; sk=~fg
cv2.imwrite('work/seg.png',fg.astype(np.uint8)*255)
B=refine(sk,4)
R=3
tri=np.full((H,W),.5); tri[ni.binary_erosion(fg,iterations=R+1,border_value=1)]=1; tri[ni.binary_erosion(sk,iterations=R-1,border_value=1)]=0
d2=cv2.fastNlMeansDenoisingColored(o,None,3,3,3,9).astype(np.float64)
y0,y1=250,720
a=np.where(tri==0,0.,1.)
a[y0:y1]=estimate_alpha_cf(d2[y0:y1,:,::-1]/255,tri[y0:y1],laplacian_kwargs={'epsilon':1e-5})
soft=G(fg.astype(float),.8)
# low contrast to the sky: trust the mask shape
inner=ni.binary_erosion(fg,iterations=2); num=G(np.where(inner[...,None],d2,0),4); dn=G(inner.astype(float),4)
Fl=num/np.maximum(dn,1e-6)[...,None]; con=np.abs(Fl-B).max(2); q=np.clip((con-15)/45,0,1)
a=a*q+soft*(1-q)
# right, sunlit side: signed darkness against the sky (sharpening overshoot is brighter, so it stays out)
sg=((B-cv2.bilateralFilter(o,5,14,1.2).astype(float))*np.array([.62,.28,.10])).sum(2)
core0=ni.binary_erosion(fg,iterations=4)
ref=ni.percentile_filter(np.where(fg,sg,0),80,size=11); ref=np.maximum(G(ref,2),16)
ar=np.clip((sg-.16*ref-1.5)/(.52*ref),0,1)
hard=ar>.5; hard|=core0; hard|=(Y>hx[None]+1)
hard=ni.binary_fill_holes(hard); l,_=ni.label(hard); hard=l==l[1300,1000]
hard=ni.binary_opening(hard,np.ones((2,2)))|core0
inn=ni.binary_erosion(hard,iterations=2)
ar=np.where(inn,1,ar)*ni.binary_dilation(hard,iterations=1)
ar=np.where(hard,np.maximum(ar,.5),np.minimum(ar,.5))
ar=.75*ar+.25*G(ar,.6)
mix=np.clip((X-258)/16,0,1); a=a*(1-mix)+ar*mix
line=np.clip(Y-hx[None]+.5,0,1)
fg2=a>.5; top=fg2.argmax(0); openx=(np.arange(W)>1600)&(top>hx-4); openx=ni.binary_opening(openx,iterations=4)
print('open',np.flatnonzero(np.diff(openx.astype(int))))
a=np.where((Y>hx[None]-8)&openx[None],line,a); a=np.where((X>1600),np.maximum(a,line),a)
a=np.clip((a-.1)/(.9-.1),0,1); a=np.where(Y>690,1,a)
l,_=ni.label(a>.03); a=np.where(l==l[1300,1000],a,0); a=np.round(a*255)/255
# --- clean plate: cubic poly + harmonic residual in hidden zone, at 1/4 res
hy=int(hx.min())-4
k=ni.binary_erosion(sk,iterations=5,border_value=1)&(Y<hx[None]-4)
s=4; hh=hy//s; ww=W//s
cnt=cv2.resize(k[:hh*s].astype(np.float32),(ww,hh),interpolation=cv2.INTER_AREA).astype(float)
col=cv2.resize((np.where(k[:hh*s][...,None],G(f,0.1+0) if 0 else f[:hh*s],0)).astype(np.float32),(ww,hh),interpolation=cv2.INTER_AREA).astype(float)/np.maximum(cnt,1e-3)[...,None]
kn=cnt>.6
w_=G(kn.astype(float),1.8); sm=G(np.where(kn[...,None],col,0),1.8)/np.maximum(w_,1e-6)[...,None]
uu,vv=np.meshgrid(np.linspace(-1,1,ww),np.linspace(-1,1,hh))
bas=lambda n:np.stack([uu**i*vv**j for i in range(n) for j in range(n-i)],-1)
A=bas(5); c,*_=np.linalg.lstsq(A[kn],sm[kn],rcond=None); poly=A@c
# bottom row target: linear between left & right horizon
last=hh-1
row=np.where(kn[last][:,None],sm[last],np.nan)
left=sm[int(560/s):int(640/s)][kn[int(560/s):int(640/s)]&(np.abs(np.arange(ww)*s-290)<60)[None].repeat(int(640/s)-int(560/s),0)].mean(0)-4; print('left',left)
xs=np.arange(ww)
for ch in range(3):
    good=kn[last]; xr=np.concatenate([[0,300/s,480/s],xs[good]]); yr=np.concatenate([[left[ch]]*3,sm[last][good,ch]]); oo=np.argsort(xr); row[:,ch]=np.interp(xs,xr[oo],yr[oo])
row=ni.gaussian_filter1d(row,12,axis=0,mode='nearest')
known=kn.copy(); val=sm-poly
known[last]=True; val[last]=row-poly[last]
idx=-np.ones((hh,ww),int); un=np.argwhere(~known); idx[~known]=np.arange(len(un)); n=len(un)
# biharmonic-ish: minimise laplacian energy (soft known) for smooth C1 join
N=hh*ww; I=lambda y,x:y*ww+x
def lap():
    e=lambda n:sp.diags([np.r_[1.,np.full(n-2,2.),1.],-np.ones(n-1),-np.ones(n-1)],[0,1,-1])
    return sp.kron(sp.eye(hh),e(ww))+sp.kron(e(hh),sp.eye(ww))
L=lap().tocsr(); D=sp.diags(np.where(known,1.,0).ravel())
Q=(L.T@L*4+.0005*L+D).tocsc()
sol=np.stack([spsolve(Q,(D@val[...,c_].ravel())) for c_ in range(3)],-1).reshape(hh,ww,3)
plate=poly+sol
big=cv2.resize(plate.astype(np.float32),(W,hh*s),interpolation=cv2.INTER_CUBIC).astype(float)
C=np.zeros_like(f); yy=np.arange(H); n0=hh*s-2
src=np.where(yy<n0,yy,np.clip(2*n0-yy,0,n0-1)); C=big[src]
C=np.where((Y>=n0)[...,None],ni.gaussian_filter(C,(6,70,0)) ,C)
dk=np.clip((Y-n0)/(H-n0),0,1)[...,None]; C=C*(1-.18*dk)
t=np.clip((Y-n0)/40,0,1)[...,None]
# grain
gr=f-G(f,6); sl=gr[10:230]; pl=np.zeros_like(f); rng=np.random.default_rng(1); y=0;i=0
while y<H:
    z=sl[::-1] if i%2 else sl; z=np.roll(z,int(rng.integers(0,W)),1); z=z[:,::-1] if i%3==1 else z; m=min(220,H-y); pl[y:y+m]=z[:m]; y+=220;i+=1
pl*=np.where(Y<690,.93,np.clip(1-(Y-690)/150,.0,1)*.93)[...,None]
clean=C+pl
dist=ni.distance_transform_edt((a==0)&~((X>1600)&(Y>hx[None]-2))&(Y<690))
w=np.clip((dist-3)/6,0,1)[...,None]          # original sky from 9px out; overshoot ring replaced
ring=np.clip(f,B+pl-9,B+pl+9)
loc=np.where((dist>0)[...,None],ring,clean)
w2=np.clip(dist/3,0,1)[...,None]
bg=f*w+(1-w)*(ring*w2+(1-w2)*clean) ; bg=np.where((dist==0)[...,None],clean,bg)
# near-edge sky colour = local model rather than plate, so composite matches
nb=np.clip(1-ni.distance_transform_edt(a>0.0)*0,0,1)
edge=np.exp(-(ni.distance_transform_edt(a>=.999)/6)**2)[...,None]*np.ones(1)
locB=B+pl
bg=np.where((a>0)[...,None]&(Y<hx[None]+1)[...,None],clean*(1-edge)+locB*edge,bg)
bg=np.clip(np.round(bg),0,255)
F0=estimate_foreground_ml(f[...,::-1]/255,np.clip(a,0,1))[...,::-1]*255
# local interior colour bound → decontaminate
A=a[...,None]
sol=(f-(1-A)*bg)/np.maximum(A,1e-3)
lim=10+60*np.clip(A-.4,0,1)/.6
core=(a>.97); cw=G(core.astype(float),2.5); Fc=G(np.where(core[...,None],f,0),2.5)/np.maximum(cw,1e-6)[...,None]
guide=np.where(A>.75,F0,F0*.5+Fc*.5)
for it in range(2):
    cmp_=np.where(A>0,np.clip(sol,guide-np.where(A>.35,75,30),guide+lim)*A+bg*(1-A),bg)
    over=(cmp_-f).max(2)
    lo=np.clip(guide-lim-8,0,255)
    need=((bg-f)/np.maximum(bg-lo,12)).max(2)
    band=ni.binary_dilation(a>.3,iterations=2)&(cw>.02)&(a<1)&(Y<hx[None]-1)
    a=np.where(band&(over>5),np.maximum(a,np.clip(need,0,1)),a); a=np.round(a*255)/255
    A=a[...,None]; lim=10+60*np.clip(A-.4,0,1)/.6
    guide=np.where(A>.75,F0,F0*.5+Fc*.5); sol=(f-(1-A)*bg)/np.maximum(A,1e-3)
l,_=ni.label(a>.02); a=np.where(l==l[1300,1000],a,0); A=a[...,None]
F=np.where(A==1,f,np.clip(sol,guide-np.where(A>.35,75,30),guide+lim)); F=np.where(A>0,F,0)
d,(iy,ix)=ni.distance_transform_edt(a<.6,return_indices=True)
src=G(np.where((a>=.6)[...,None],F,0),2)/np.maximum(G((a>=.6).astype(float),2),1e-6)[...,None]
near=G(src[iy,ix],2); far=np.array([140,150,160.]); tt=np.clip((d-8)/24,0,1)[...,None]
F=np.where(A==0,near*(1-tt)+far*tt,F); F=np.clip(np.round(F),0,255)
comp=F*A+bg*(1-A); df=np.abs(comp-f); print('pre diff',df.max(),df.mean(),(df.max(2)>6).sum(),(df.max(2)>15).sum())
print('row0',f[0,::400].tolist(),f[2,::400].tolist())
cv2.imwrite('work/fg.png',np.dstack([F,a*255]).round().astype(np.uint8)); cv2.imwrite('work/bg.png',bg.astype(np.uint8))
np.savez('work/m.npz',a=a,hx=hx)
dm=df.max(2); ys_,xs_=np.where(dm>15); print('hot by x',np.histogram(xs_,bins=range(0,2001,200))[0], 'a==0:',(a[ys_,xs_]==0).sum(),'a==1:',(a[ys_,xs_]==1).sum(), 'bright/dark', ((f-comp)[ys_,xs_].mean(1)>0).sum())
cv2.imwrite('work/diff.png',np.clip(df*5,0,255)); np.save('work/dm.npy',dm)
