# How much of each pixel is rock: work/full.png, P.npy, sk0.png → work/B.npy, ah.npy, ac.npy
import numpy as np, cv2
from scipy import ndimage as ni
from PIL import Image
G=lambda a,s: cv2.GaussianBlur(a,(0,0),s)
full=cv2.imread('work/full.png'); FH=full.shape[0]; H2=2200
f=full[:H2].astype(np.float32); H,W=f.shape[:2]; P=np.load('work/P.npy')
sk0=cv2.imread('work/sk0.png',0)>0
# refine sky with smooth local residual
def low(k,R):
    n=0;d=0
    for s,c in((30,1.),(90,.02),(260,.0004)):
        sm=8; 
        kk=cv2.resize(k.astype(np.float32),(W//sm,H//sm),interpolation=cv2.INTER_AREA); rr=cv2.resize(R*k[...,None],(W//sm,H//sm),interpolation=cv2.INTER_AREA)
        n=n+G(rr,s/sm)*c; d=d+G(kk,s/sm)*c
    return cv2.resize(n/np.maximum(d,1e-9)[...,None]*np.clip(d/1e-6,0,1)[...,None],(W,H),interpolation=cv2.INTER_CUBIC)
k=cv2.erode(sk0.astype(np.uint8),np.ones((31,31)))>0
k[900+30:900+190,1500+520:1500+900]=False; k[900+480:900+1060,1500+60:1500+560]=False
B=P+low(k,np.clip(f-P,-12,12)); np.save('work/B.npy',B)
r=f-B; print('resid std',r[k].std(0))
den=cv2.fastNlMeansDenoisingColored(full[:H2],None,4,4,5,15).astype(np.float32)
dn=G(den,.8); D=np.abs(dn-B).max(2)
# hard mask: connected sky with a tight threshold
l,_=ni.label(~(D>9)); sky=l==l[5,5]; fg=~sky
fg=ni.binary_opening(fg,np.ones((3,3)))
l,_=ni.label(fg); fg=l==l[2190,2200]; sky=~fg
# soft zones (full px)
Y,X=np.mgrid[0:H,0:W].astype(np.float32)
def box(x0,y0,x1,y1,s): return np.clip((X-x0)/s,0,1)*np.clip((x1-X)/s,0,1)*np.clip((Y-y0)/s,0,1)*np.clip((y1-Y)/s,0,1)
# local F by normalized blur of the core
core=ni.binary_erosion(fg,iterations=4,border_value=1)
num=G(den*core[...,None],5); de=G(core.astype(np.float32),5)+1e-6
num2=G(den*core[...,None],16); de2=G(core.astype(np.float32),16)+1e-6
w=np.clip(de/.02,0,1)[...,None]; Fl=w*num/de[...,None]+(1-w)*num2/de2[...,None]
FB=Fl-B; n2=(FB**2).sum(2)
dn=G(den,.6)
a=np.clip(((dn-B)*FB).sum(2)/np.maximum(n2,1),0,1)
con=np.sqrt(n2); soft=G(fg.astype(np.float32),1.0)
# the local colour of sharp rock varies: push to the mask
a=np.clip((a-.12)/(.62-.12),0,1)
q=np.clip((con-25)/50,0,1); ah=a*q+soft*(1-q)
band=ni.binary_dilation(fg,iterations=3)
ah=np.where(band,ah,0); ah=np.where(ni.binary_erosion(fg,iterations=3,border_value=1),1,ah)
lowc=1-np.clip((con-60)/60,0,1)
ah=np.where(fg,np.maximum(ah,.5*lowc),np.minimum(ah,.5))
# clouds: known background, one cloud colour
Fc=np.array([206,214,224],np.float32)
v=Fc-B; asn=((G(den,1.6)-B)*v).sum(2)/(v**2).sum(2)
res=np.abs((dn-B)-asn[...,None]*v).max(2)
ac=np.clip((asn-.025)/(.97-.025),0,1)
np.save('work/ac.npy',ac); np.save('work/ah.npy',ah); cv2.imwrite('work/fgm.png',fg.astype(np.uint8)*255)
cv2.imwrite('work/ah.png',(ah*255).astype(np.uint8)); cv2.imwrite('work/ac.png',np.clip(ac*255,0,255).astype(np.uint8))
Image.fromarray(np.hstack([cv2.imread('work/ac.png',0)[900:2000,1500:2900]])).save('work/s_ac.png'); Image.fromarray(cv2.imread('work/ah.png',0)[900:2000,1500:2900]).save('work/s_ah.png')
Image.fromarray(np.clip(cv2.imread('work/ac.png',0)[900:2000,1500:2900].astype(int)*6,0,255).astype(np.uint8)).save('work/s_ac6.png')
