# The two layers, rock (with its alpha) and sky, whose composite is the photo:
# work/full.png, o.png, B.npy, ah.npy → work/fg.png, bg.png, P2.png. The outline of the cloud is drawn by hand, for this photo.
import numpy as np, cv2, sys
from scipy import ndimage as ni
from PIL import Image
G=lambda a,s: cv2.GaussianBlur(a,(0,0),s)
OX,OY=1500,900
f=cv2.imread('work/full.png').astype(np.float32); FH,FW=f.shape[:2]; H,W=2200,FW
B=np.load('work/B.npy'); ah=np.load('work/ah.npy')
Fc=np.array([196,206,217],np.float32)
v=Fc-B; d=f[:H]-B
asn=(G(d,1.5)*v).sum(2)/(v**2).sum(2); aso=(G(d,4)*v).sum(2)/(v**2).sum(2)
# grain-aware: smooth heavily where faint
t=np.clip((aso-.04)/.12,0,1); asn=asn*t+aso*(1-t)
ac=np.clip((asn-.018)/(.80-.018),0,1); ac=ac*np.clip(asn/.06,0,1)**.5
asp=(G(d,3.2)*v).sum(2)/(v**2).sum(2); asp=np.clip((asp-.005)/(.85),0,1)
def poly(pts,s=8,blur=.8):
    m=np.zeros((H,W),np.uint8); cv2.fillPoly(m,[np.round((np.array(pts,float)+[OX+.5,OY+.5]-.5)*16).astype(np.int32)],255,cv2.LINE_AA,4); return G(m.astype(np.float32)/255,blur)
M=[(600,490),(571,515),(563,522),(556,534),(552,543),(549,556),(546,568),(541,584),(538,595),(531,607),(525,617),(521,630),(517,642),(512,653),(505,661),(500,672),(492,680),(480,690),(462,702),(448,714),(436,723),(424,727),(414,737),(407,746),(403,758),(385,795),(365,850),(350,920),(336,966),(329,979),(323,989),(312,997),(298,1003),(287,1013),(275,1020),(262,1021),(245,1030),(222,1031),(206,1038),(193,1046),(160,1050),(160,1150),(900,1150),(900,490)]
mt=poly(M)
Y,X=np.mgrid[0:H,0:W].astype(np.float32); x=X-OX; y=Y-OY
# cloud zone: inside this region the mask is polygon OR cloud alpha
Z=poly([(60,400),(552,400),(556,534),(600,560),(600,990),(330,1005),(250,1060),(195,1046),(150,1046.5),(130,1044),(100,1053),(60,1070)],blur=.6)
# left ridge inside zone: keep the measured matte below the polygon
ridge=np.where((y>1035)&(x<200),ah,0)
az=np.maximum(np.maximum(mt,ac),ridge)
a=ah*(1-Z)+az*Z
# rock corner above the zone edge
ztip=((x>560)&(x<778)&(y>40)&(y<136)).astype(np.float32); ztip=G(ztip,.7)
tp=poly([(820,112),(800,117.5),(785,113),(772,108.5),(760,107.5),(754,109.5),(751,114),(750.5,119),(745,125),(742,132),(734,134),(728,140),(720,150),(900,200)],blur=.8)
fe=np.clip((x-560)/60,0,1)*np.clip((y-60)/20,0,1)*np.clip((150-y)/14,0,1)
a=a*(1-ztip)+np.maximum(tp,np.minimum(asp*fe,.6))*ztip
# lift spindrift just above the tip
up=(x>=778)&(x<840)&(y<128)&(y>70); a=np.where(up,np.maximum(a,np.minimum(asp*np.clip((840-x)/60,0,1),.2)),a)
A=np.ones((FH,FW),np.float32); A[:H]=a
lab,_=ni.label(A>.01); keep=(lab==lab[3000,2000]); keep[:H]|=(x>440)&(x<560)&(y>520)&(y<700); A=np.where(keep,A,0)
np.save('work/Afull.npy',A.astype(np.float16))
rs=lambda m: np.asarray(Image.fromarray(m.astype(np.float32),mode='F').resize((2000,1654),Image.LANCZOS))
a=np.clip(rs(A),0,1); a=np.where(a<.006,0,np.where(a>.985,1,a))
Bf=np.zeros_like(f); Bf[:H]=B
# continue the plate downwards by its last gradient, flattened
g=(B[H-1]-B[H-200])/199.
yy=np.arange(FH-H)[:,None,None]; Bf[H:]=G(B[H-1:H].astype(np.float32),20)+ g*(1-np.exp(-yy/250.))*250
P=np.stack([rs(Bf[...,c]) for c in range(3)],-1)
o=cv2.imread('work/o.png').astype(np.float64)
# grain: measured from the sky, resampled as a texture of the same spectrum
h=1654
sky=ni.binary_erosion(a[:h]==0,iterations=6)
R=o-P; print('grain std',[R[sky][:,c].std().round(2) for c in range(3)])
patch=R[60:500,20:980]; patch=patch-G(patch,12); rng=np.random.default_rng(3)
ph=np.fft.fft2(rng.normal(size=(h,2000))); out=np.zeros((h,2000,3))
psd=np.zeros((440,960)); w2=np.outer(np.hanning(440),np.hanning(960))
for c in range(3): psd=psd+np.abs(np.fft.fft2(patch[...,c]*w2))**2/3
amp=cv2.resize(np.fft.fftshift(np.sqrt(G(psd.astype(np.float32),2))),(2000,h)); amp=np.fft.ifftshift(amp)
n=np.real(np.fft.ifft2(ph*amp)); n/=n.std()
cc=np.corrcoef(patch.reshape(-1,3).T); print('channel corr',cc.round(2)[0]); 
n2=np.real(np.fft.ifft2(np.fft.fft2(rng.normal(size=(h,2000)))*amp)); n2/=n2.std()
loc=np.sqrt(np.mean(patch**2)); gr=.85*np.stack([n*patch[...,c].std() for c in range(3)],-1)
# plate: the photo where it is sky, synthetic grain behind, blended over the halo ring
near=ni.distance_transform_edt(a<=0); wt=np.clip((near-3)/5,0,1)[...,None]
Bg=wt*o+(1-wt)*(P+gr)
Bg=np.where(wt>=1,o,Bg)
# where the cloud is thin let the plate carry the photo's own grain (bounded, so no ghost)
Fs=np.array([196,206,217],float); thin=(a>0)&(a<.35)
hi=o-((1-a)[...,None]*P+a[...,None]*Fs); hi=hi-G(hi,2.0); hi=np.clip(hi,-3,3)/np.maximum(1-a,.4)[...,None]
hd=ni.distance_transform_edt(a<.6); tb=(np.clip((.45-a)/.25,0,1)*np.clip((hd-3)/3,0,1))[...,None]*(a>0)[...,None]
Bg=np.where(a[...,None]>0,tb*(P+hi)+(1-tb)*(P+gr),Bg)
# sharpening halo and glow along the ridge travel with the mountain: a faint black/white veil in the fg
dist0=ni.distance_transform_edt(a<=0); ring=(a==0)&(dist0<60); hard=a>.6
w60=np.clip((60-dist0)/25,0,1)
yy_=np.arange(1654)[:,None]
w60=w60*ring
res=o-P; lum=res@np.array([.11,.59,.30])
ok=(a==0).astype(np.float64)
def nb(v,s): return G(v*ok,s)/np.maximum(G(ok,s),1e-3)
# fine near the edge, coarse away
m1=np.clip((5-dist0)/3,0,1); m2=np.clip((14-dist0)/6,0,1)
sm=m1*nb(lum,.6)+(1-m1)*(m2*nb(lum,2)+(1-m2)*nb(lum,6))
sm=np.where(np.abs(sm)<.35,0,sm)*w60
sm=np.clip(sm,-40,40); Pl=P@np.array([.11,.59,.30])
ha=np.where(sm>0,sm/(255-Pl),-sm/np.maximum(Pl,20)); hF=np.where(sm>0,255.,0.)
Bg=np.where(ring[...,None],P+gr+(1-w60)[...,None]*(o-P-gr)+0*o,Bg)
# keep the photo's own grain outside the first pixels
fine=res-sm[...,None]; fine=fine-np.stack([nb(fine[...,c],2.2) for c in range(3)],-1); fine=np.clip(fine,-3,3)
keepg=np.clip((dist0-1.5)/2,0,1)
Bg=np.where(ring[...,None],P+(1-w60)[...,None]*(res-fine)+keepg[...,None]*fine+(1-keepg)[...,None]*gr*.8,Bg)
Bg8=np.clip(np.round(Bg),0,255)
F=np.where(a[...,None]>0,(o-(1-a)[...,None]*Bg8)/np.maximum(a,1/255)[...,None],0)

for it in range(10):
    aq=np.round(a*255)/255
    F_=np.clip((o-(1-aq)[...,None]*Bg8)/np.maximum(aq,1/255)[...,None],0,255)
    e=np.abs(aq[...,None]*F_+(1-aq)[...,None]*Bg8-o).max(2)
    bad=(e>5)&(a>0)&ni.binary_dilation(a>.6,iterations=2); 
    a=np.where(bad,np.minimum(a+.07,1),a)
print('left',((e>5)).sum())
a=np.where(ring,np.maximum(ha,0),a)
a8=np.round(a*255); af=a8/255
F=np.where(a8[...,None]>0,(o-(1-af)[...,None]*Bg8)/np.maximum(af,1/255)[...,None],0)
F=np.where(ring[...,None],hF[...,None],F)
over=((F<-3)|(F>258)).any(2)&(a8>0); print('clipped px',over.sum())
F8=np.clip(np.round(F),0,255)
# bleed colour under alpha 0
inv=(a8==0)|ring; idx=ni.distance_transform_edt(inv,return_distances=False,return_indices=True); bl=F8[idx[0],idx[1]]; dist=ni.distance_transform_edt(inv)
z=a8==0; F8=np.where((z&(dist<14))[...,None],bl,F8); F8=np.where((z&(dist>=14))[...,None],60,F8)
C=af[...,None]*F8+(1-af)[...,None]*Bg8; df=np.abs(C-o); print('lossless diff max/mean',df.max(),df.mean(),'p99.99',np.percentile(df,99.99)); 
ys,xs=np.where(df.max(2)>12); print('>12 px',len(ys), list(zip(xs[:10],ys[:10])))
cv2.imwrite('work/bg.png',Bg8.astype(np.uint8)); cv2.imwrite('work/fg.png',np.dstack([F8,a8]).astype(np.uint8)); cv2.imwrite('work/P2.png',P)
for nm,col in(('mag',(255,0,255)),('white',(255,255,255)),('blk',(0,0,0))):
    cv2.imwrite(f'work/on_{nm}.png',(af[...,None]*F8+(1-af)[...,None]*np.array(col)).astype(np.uint8))
def zz(src,n,x0,y0,x1,y1,s=3):
    c=cv2.imread(f'work/{src}.png')[y0:y1,x0:x1]; cv2.imwrite(f'work/q_{n}.png',cv2.resize(c,None,fx=s,fy=s,interpolation=cv2.INTER_CUBIC))
for s in('mag','white'):
    zz('on_'+s,s+'_peak',880,420,1280,720); zz('on_'+s,s+'_cloud',690,620,990,880,4)
    zz('on_'+s,s+'_l',0,850,700,930,2); zz('on_'+s,s+'_r',1380,780,2000,930,2)
cv2.imwrite('work/q_bgc.png',np.clip((G(Bg8.astype(np.float32),1.2)-P)*8+128,0,255)[350:1000])
