"""Golden Hour (the app's own brushScript sample): the sticker, and its order map.
R = ink, G*256+B = when it is written. usage: order.py <sample.webp> <out dir> <work dir>"""
import sys,os,json
import numpy as np
from PIL import Image
SRC,O,W=sys.argv[1:4]
def matte(f,noise=18,gain=1.1,floor=8):  # the app's matte, the browser shell's numbers
    d=np.asarray(Image.open(f).convert('RGB')).astype(float)
    l=np.round(.2126*d[...,0]+.7152*d[...,1]+.0722*d[...,2]).astype(int)
    h=np.bincount(l.ravel(),minlength=256);w=128+int(np.argmax(h[128:]))
    a=np.where(w-l-noise<=0,0,np.minimum(255,np.round((w-l-noise)*(255/max(1,w-noise))*gain))).astype(np.uint8)
    ys,xs=np.where(a>floor);p=round(max(a.shape)*.015)
    return a[max(0,ys.min()-p):ys.max()+p+1,max(0,xs.min()-p):xs.max()+p+1]
A=matte(SRC);h,w=A.shape;print(w,h)
im=np.dstack([np.full((h,w,3),255,np.uint8),A])
Image.fromarray(im).save(O+'/hw-brushScript.webp',quality=90,alpha_quality=95,method=6,exact=True)
# (letter, pause before in px, "x,y,r ..."): the brush's path and half its width
OO="290,190,15 272,220,20 258,258,17 261,282,17 278,290,15 300,272,17 318,245,18 328,215,14 327,192,12 310,174,13 291,183,12"
OL="290,200,12 291,218,11 300,233,11 316,232,12 328,214,9"
def sh(s,dx): return ' '.join('%g,%s,%s'%(float(p.split(',')[0])+dx,*p.split(',')[1:]) for p in s.split())
S=[
('G',0,"253,45,20 240,72,20 226,100,18 218,122,15 217,145,9"),
('G',30,"236,70,14 205,66,18 180,76,19 150,98,22 117,130,25 95,158,24 77,188,23 60,220,23 48,250,23 41,290,22 47,315,22 62,328,20 85,331,18 113,318,20 139,296,20 163,270,21 185,243,17 205,214,14"),
('G',0,"219,210,17 211,240,22 197,275,24 180,315,24 171,345,23 167,368,20 170,392,16"),
('G',60,"120,227,21 150,215,20 185,204,18 215,196,17 240,191,15 258,189,12 270,191,9"),
('o',10,OO+' '+OL+" 335,188,9 345,179,9 358,178,7"),
('l',8,"336,222,8 352,217,9 372,207,11 392,188,13 425,150,14 452,105,13 463,78,11 458,60,13 440,58,15 424,80,20 412,100,20 395,135,19 380,172,18 366,215,17 357,250,15 353,283,15 363,298,14 377,289,11 390,268,10 404,248,9"),
('d',8,"503,184,10 488,182,15 465,188,17 445,204,19 422,235,19 411,262,17 416,280,14 431,280,14 450,269,15 475,243,14 492,223,13 501,210,9"),
('d',44,"577,55,20 561,100,20 538,148,20 517,198,19 502,248,17 496,288,15 494,308,14 500,330,8"),
('e',44,"570,240,10 590,239,14 612,220,16 626,200,13 627,182,13 612,173,14 590,180,16 570,206,18 556,235,17 552,262,15 560,277,14 575,283,11 600,272,14 622,253,12 640,233,10 652,220,8"),
('n',12,"680,170,20 672,200,20 660,228,20 649,258,18 645,280,15 660,272,16 675,250,17 692,228,14 715,198,11 735,180,11 750,170,14 753,182,16 745,205,18 735,228,17 727,252,16 724,280,16 733,300,13 743,303,8 748,297,5"),
('H',110,"911,70,20 908,78,20 890,120,22 872,165,22 853,215,22 840,260,19 835,300,19"),
('H',52,"1030,35,20 1021,60,21 1003,100,22 980,150,23 962,200,24 946,250,25 931,300,22 925,340,18 928,360,14 930,374,10"),
('H',60,"805,226,20 830,211,19 855,203,18 890,192,17 925,182,17 960,175,16 990,171,14 1012,176,10 1023,182,7"),
('o',10,sh(OO+' '+OL,742)+" 1077,188,9 1088,179,9 1100,177,8"),
('u',0,"1124,176,17 1115,200,16 1100,230,16 1095,255,14 1103,267,13 1118,261,13 1132,247,13 1148,224,12 1160,207,10 1168,194,8"),
('u',0,"1184,172,17 1175,200,17 1162,230,16 1156,258,14 1161,275,14 1173,277,12 1190,258,13 1207,232,13 1222,208,12 1238,182,11"),
('r',0,"1243,170,9 1251,150,10 1259,127,10 1255,109,11 1240,109,14 1222,128,16 1213,148,14 1222,165,13 1240,171,11 1260,173,12 1273,187,15 1270,200,17 1256,228,18 1243,252,17 1236,280,16 1240,302,15 1252,308,12 1262,301,7 1269,297,5"),
]
t=0;pts=[];last=None;lets=[]
for si,(c,gap,s) in enumerate(S):
    P=np.array([[float(v) for v in p.split(',')] for p in s.split()])
    Q=[];n=len(P)
    for i in range(n-1):
        p0,p1,p2,p3=P[max(i-1,0)],P[i],P[i+1],P[min(i+2,n-1)]
        for u in np.linspace(0,1,14,endpoint=False): Q.append(.5*((2*p1)+(-p0+p2)*u+(2*p0-5*p1+4*p2-p3)*u*u+(-p0+3*p1-3*p2+p3)*u**3))
    Q.append(P[-1]);Q=np.array(Q)
    seg=np.r_[0,np.cumsum(np.hypot(*np.diff(Q[:,:2],axis=0).T))];m=int(seg[-1]);d=np.arange(m+1)
    X,Y,R=(np.interp(d,seg,Q[:,k]) for k in range(3))
    t+=gap;lets.append([c,t,t+m])
    for k in range(m+1): pts.append((X[k],Y[k],R[k],t+k,si))
    t+=m
T=t+12;pts=np.array(pts);print('length',T)
ys,xs=np.where(A>0);out=np.zeros(len(xs));own=np.zeros(len(xs),int)
sid=pts[:,4].astype(int);tan=np.gradient(pts[:,:2],axis=0)
for si in range(len(S)):
    k=np.where(sid==si)[0];g=np.gradient(pts[k,:2],axis=0);tan[k]=g/np.maximum(1e-6,np.hypot(*g.T))[:,None]
for i in range(0,len(xs),4000):
    dx=xs[i:i+4000,None]-pts[None,:,0];dy=ys[i:i+4000,None]-pts[None,:,1];D=np.hypot(dx,dy)
    inside=D<=pts[None,:,2]+1;best=(D/pts[None,:,2]).argmin(1)
    for j in range(len(D)):
        if inside[j].any():
            s=sid[inside[j].argmax()];idx=np.where(sid==s)[0];cand=idx[inside[j,idx]]
            br=np.where(np.diff(cand)>30)[0];run=cand[:br[0]+1] if len(br) else cand
            q=run[D[j,run].argmin()]
        else: q=best[j]
        o=pts[q,3]
        if q==0 or sid[q-1]!=sid[q] or q==len(pts)-1 or sid[q+1]!=sid[q]:  # beyond an end: along the brush
            o+=np.clip(dx[j,q]*tan[q,0]+dy[j,q]*tan[q,1],-25,25)
        out[i+j]=o;own[i+j]=sid[q]
M=np.zeros((h,w));M[ys,xs]=np.clip(out-out.min(),0,None)/(out.max()-out.min())
N=4095;v=(M*N).round().astype(int)*16+0;v=np.where(v>0,np.minimum(v+15*(v>=N*16),65535),0)
rgb=np.dstack([A,v>>8,v&255]).astype(np.uint8);rgb[A==0]=0
f=O+'/hw-brushScript-order.webp';Image.fromarray(rgb).save(f,lossless=True,quality=100,method=6,exact=True)
print(os.path.getsize(f),os.path.getsize(O+'/hw-brushScript.webp'));np.save(W+'/M.npy',M)
span=out.max()-out.min();print([[c,round((a-out.min())/span,3),round((b-out.min())/span,3)] for c,a,b in lets])
# debug: owners + path
pal=np.array([[int(x) for x in np.random.RandomState(s).randint(60,255,3)] for s in range(len(S))])
dbg=np.zeros((h,w,3),np.uint8);dbg[ys,xs]=pal[own];
from PIL import ImageDraw
D=Image.fromarray(dbg).resize((w*2,h*2));dd=ImageDraw.Draw(D)
for si in range(len(S)): dd.line([tuple(p[:2]*2) for p in pts[sid==si]],fill='white',width=3)
D.save(W+'/own.png')
