import numpy as np, cv2
from scipy import ndimage as ni
from pymatting import estimate_alpha_cf, estimate_foreground_ml
o=cv2.imread('work/o.png'); H,W=o.shape[:2]; f=o.astype(np.float64)
den=cv2.imread('work/den.png').astype(np.float64); P=np.load('work/B0.npy').astype(np.float64)
G=lambda a,s: cv2.GaussianBlur(a,(0,0),s)
res=np.abs(den-P).max(2)
fg=res>9; fg[690:]=True
fg=ni.binary_closing(fg,iterations=2)
lab,n=ni.label(fg); fg=lab==lab[1300,1000]          # drops birds in the sky
sk=~fg; lab,n=ni.label(sk); sk=lab==lab[5,5]; fg=~sk
# horizon
xs=[];ys=[]
for x0 in list(range(1650,1730,10))+list(range(1800,1990,10)):
    p=f[655:692,x0:x0+10].mean((1,2)); p=ni.gaussian_filter1d(p,.7); g=np.diff(p)
    k=np.argmax(g<-2.2); xs.append(x0+5); ys.append(655+k+.5)
m=np.polyfit(xs,ys,1); r=np.array(ys)-np.polyval(m,xs); ok=abs(r)<1.6; m=np.polyfit(np.array(xs)[ok],np.array(ys)[ok],1)
print('horizon',m,[float(y) for y in ys])
hx=np.polyval(m,np.arange(W))
# refined local sky: poly + smooth residual diffused from sky
skE=ni.binary_erosion(sk,iterations=6)
skE&=(np.arange(H)[:,None]<hx[None]-3)
resid=np.where(skE[...,None],f-P,0); resid=np.clip(resid,-12,12)
acc=np.zeros_like(f); wt=np.zeros((H,W))
B=P.copy()
num=0;den_=0
for s in(14,40,120):
    ww=G(skE.astype(np.float64),s); nn=G(resid,s)
    k=ww*(1.0 if s==14 else .05 if s==40 else .002)
    num=num+nn/np.maximum(ww,1e-9)[...,None]*k[...,None]; den_=den_+k
corr=num/np.maximum(den_,1e-6)[...,None]*np.clip(den_/1e-4,0,1)[...,None]
B=P+corr
# rows below horizon: hold
hy=int(np.ceil(hx.min()))-3
for y in range(hy,H): B[y]=B[hy-1]
# blend the hidden zone to soften: rows just over horizon under the rock come from poly, ok
base=B.copy(); blurX=ni.gaussian_filter1d(B[hy-1],60,axis=0,mode='nearest')
for y in range(hy,H):
    t=min(1,(y-hy)/120); base[y]=B[hy-1]*(1-t)+blurX*t
B=base
# trimap
R=4
tri=np.full((H,W),.5); tri[ni.binary_erosion(fg,iterations=R+1,border_value=1)]=1; tri[ni.binary_erosion(sk,iterations=R-1,border_value=1)]=0
d2=cv2.fastNlMeansDenoisingColored(o,None,2.5,2.5,3,9).astype(np.float64)
y0,y1=250,720
a=np.where(tri==0,0.,1.)
a[y0:y1]=estimate_alpha_cf(d2[y0:y1,:,::-1]/255,tri[y0:y1])
# horizon columns (open sea): straight antialiased line
Y=np.arange(H)[:,None]
line=np.clip(Y-hx[None]+.5,0,1)
rockcols=np.zeros(W,bool)
top=fg.argmax(0)
openx=(np.arange(W)>1600)&(top>hx-4)
openx=ni.binary_opening(openx,iterations=4)
wcol=ni.gaussian_filter1d(openx.astype(float),1.2)[None]
print('open cols',np.flatnonzero(np.diff(openx.astype(int))))
zone=(Y>hx[None]-6)
a=np.where(zone&(openx[None]),line,a)
a=np.maximum(a, np.where((np.arange(W)[None]>1600),line,0))
# tighten
a=np.clip((a-.07)/(.93-.07),0,1); 
# keep only connected to mask
keep=ni.binary_dilation(ni.binary_opening(a>.5),iterations=4); a*=keep
lab,n=ni.label(a>.03); a=np.where(lab==lab[1300,1000],a,0)
a=np.round(a*255)/255
F0=estimate_foreground_ml(f[...,::-1]/255,np.clip(a,0,1))[...,::-1]*255
np.savez('work/m.npz',a=a,B=B,F0=F0,hx=hx,sk=sk)
cv2.imwrite('work/a.png',a*255)
# bg with grain
gr=f-G(f,6); gs=[gr[5:225,5:1995]]
print('grain std by zone',[gr[y:y+40,x:x+100].std((0,1)).round(2).tolist() for y,x in((50,100),(50,1500),(500,100),(400,1800),(600,1900))])
# grain plate: tile of mirrored slab
sl=gr[10:230]-G(gr[10:230],8); 
plate=np.zeros_like(f)
y=0;k=0
rng=np.random.default_rng(1)
while y<H:
    s=sl[::-1] if k%2 else sl
    s=np.roll(s,int(rng.integers(0,W)),1); s=np.where(k%3==1,s[:,::-1],s); n=min(220,H-y); plate[y:y+n]=s[:n]; y+=220;k+=1
fade=np.clip(1-(Y-690)/120,0,1)
bgs=B+plate*fade[...,None]
w=np.clip(ni.distance_transform_edt(sk&(a==0)&(Y<hx[None]-2))/4,0,1)[...,None]
bg=f*w+bgs*(1-w)
# pixel identity split: where a==0 bg=orig; a>=.5 solve F; a<.5 solve B
A=a[...,None]
bg=np.where(A==0,np.where(Y[...,None]<hx[None,:,None]+2,f,bg),bg)
solveB=(f-A*F0)/np.maximum(1-A,1e-3)
lim=14
bg=np.where((A>0)&(A<.5),np.clip(solveB,bgs-lim-0,bgs+lim),bg)
bg=np.clip(np.round(bg),0,255)
solveF=(f-(1-A)*bg)/np.maximum(A,1e-3)
lf=np.where(A>=.5,90,26)
F=np.where(A>0,np.clip(solveF,F0-lf,F0+lf),F0)
F=np.where(A==1,f,F); F=np.clip(np.round(F),0,255)
# under transparent: extend colours outward (nearest, blurred), fading into flat
idx=ni.distance_transform_edt(a<.5,return_distances=True,return_indices=True)
dist,(iy,ix)=idx
ext=G(np.where((a>.5)[...,None],F,0),3)/np.maximum(G((a>.5).astype(float),3),1e-6)[...,None]
near=ext[iy,ix]
for s in (2,): near=G(near,s)
far=np.array([140,150,160.])
t=np.clip((dist-6)/18,0,1)[...,None]
fill=near*(1-t)+far*t
F=np.where(A==0,fill,F)
F=np.clip(np.round(F),0,255)
comp=np.round(F*A+bg*(1-A)); df=np.abs(comp-f); print('pre-encode diff max/mean',df.max(),df.mean(),(df.max(2)>2).sum())
cv2.imwrite('work/fg.png',np.dstack([F,a*255]).astype(np.uint8)); cv2.imwrite('work/bg.png',bg.astype(np.uint8))
