# usage: repaint-align.py <the original photo>
# Lays the repaint over the photo it was made from: rep/a.png (the photo, small) and rep/b.png (the repaint)
# → rep/repaint-before.webp, rep/repaint-after.webp. The moon, crop box and numbers are this picture's.
import sys,cv2,numpy as np
a=cv2.imread('rep/a.png'); b=cv2.imread('rep/b.png'); H,W=a.shape[:2]
def ed(x):
    g=cv2.GaussianBlur(cv2.createCLAHE(4,(6,6)).apply(cv2.cvtColor(x,cv2.COLOR_BGR2GRAY)),(0,0),1.6).astype(np.float32)
    return cv2.GaussianBlur(np.hypot(cv2.Sobel(g,cv2.CV_32F,1,0),cv2.Sobel(g,cv2.CV_32F,0,1)),(0,0),1.5)
A,B=ed(a),ed(b); S=40; R=70; pts=[]
for y in range(R+S,H-R-S,24):
    for x in range(R+S,W-R-S,24):
        t=B[y-R:y+R,x-R:x+R]; n=cv2.matchTemplate(A[y-R-S:y+R+S,x-R-S:x+R+S],t,cv2.TM_CCOEFF_NORMED)
        _,v,_,l=cv2.minMaxLoc(n); pts.append((x,y,l[0]-S,l[1]-S,v))
p=np.array(pts); p=p[p[:,4]>.33]
def basis(x,y): u=x/W-.5; w=y/H-.5; return np.stack([np.ones_like(u),u,w,u*w,u*u,w*w],-1)
keep=np.ones(len(p),bool); med=np.median(p[:,2:4],0); keep=np.hypot(p[:,2]-med[0],p[:,3]-med[1])<32
for _ in range(12):
    X=basis(p[keep,0],p[keep,1]); c,_,_,_=np.linalg.lstsq(X*p[keep,4:5],p[keep,2:4]*p[keep,4:5],rcond=None)
    r=np.hypot(*(p[:,2:4]-basis(p[:,0],p[:,1])@c).T); keep=r<max(3.5,np.median(r[keep])*2.2)
print('pts',len(p),keep.sum(),'median shift',med,'resid',np.median(r[keep]).round(2),np.percentile(r[keep],90).round(2))
yy,xx=np.mgrid[0:H,0:W].astype(np.float32); d=basis(xx.ravel(),yy.ravel())@c; d=d.reshape(H,W,2).astype(np.float32)
# p maps b->a by +d; sample b at a - d (d is smooth: one fixed-point step)
mx,my=xx-d[...,0],yy-d[...,1]
out=cv2.remap(b,mx,my,cv2.INTER_LANCZOS4,borderMode=cv2.BORDER_REPLICATE)
ok=(mx>=0)&(mx<=W-1)&(my>=0)&(my<=H-1); print('uncovered L,R,T,B',[int(v) for v in ((~ok)[H//2,:W//2].sum(),(~ok)[H//2,W//2:].sum(),(~ok)[:H//2,W//2].sum(),(~ok)[H//2:,W//2].sum())])
cv2.imwrite('rep/c.png',out); cv2.imwrite('rep/blend2.jpg',cv2.addWeighted(a,.5,out,.5,0))
# the moon keeps its shape: above y 190, left of the pole, the shift stays what it is at y 190
wy=np.clip((190-yy)/50,0,1); wx=np.clip((720-xx)/70,0,1)*np.clip((xx-430)/70,0,1); w2=(wy*wx)[...,None]; w2=w2*w2*(3-2*w2)
ref=d[190][None].repeat(H,0); d=d*(1-w2)+ref*w2
mx,my=xx-d[...,0],yy-d[...,1]; out=cv2.remap(b,mx,my,cv2.INTER_LANCZOS4,borderMode=cv2.BORDER_REPLICATE)
from PIL import Image,ImageOps
Image.MAX_IMAGE_PIXELS=None
o=ImageOps.exif_transpose(Image.open(sys.argv[1])).convert('RGB'); k=o.size[0]/W
x0,y0,x1,y1=103,2,103+int(943*1511/1079),945
o.resize((1511,1079),Image.LANCZOS,box=(x0*k,y0*o.size[1]/H,x1*k,y1*o.size[1]/H)).save('rep/repaint-before.webp',quality=84,method=6)
Image.fromarray(out[...,::-1]).resize((1511,1079),Image.LANCZOS,box=(x0,y0,x1,y1)).save('rep/repaint-after.webp',quality=82,method=6)
m=Image.open('rep/repaint-before.webp').convert('RGB'); q=Image.open('rep/repaint-after.webp').convert('RGB'); m.paste(q.crop((0,0,700,1079)),(0,0)); m.save('rep/wipe.jpg',quality=90)
import os; print([os.path.getsize('rep/repaint-%s.webp'%s)//1024 for s in('before','after')])
