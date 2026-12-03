# Each small photo out of focus, twice: docs/assets/film/NN.webp → blur-a-NN.webp, blur-b-NN.webp. Run from the repository root.
import numpy as np, os
from PIL import Image, ImageDraw
IN='docs/assets/film/'
OUT='docs/assets/film/'
def lin(c): return np.where(c<=.04045,c/12.92,((c+.055)/1.055)**2.4)
def gam(l): l=np.clip(l,0,1); return np.where(l<=.0031308,l*12.92,1.055*l**(1/2.4)-.055)
def disk(h,w,r):
    y,x=np.ogrid[:h,:w]; cy,cx=h//2,w//2
    d=np.sqrt((y-cy)**2+(x-cx)**2); k=np.clip(r+.5-d,0,1)
    k*=1+.35*np.clip(d/r,0,1)**4   # a lens is a little brighter at the rim
    return k/k.sum()
def bake(n,r,pad,name,scale):
    # at `scale` of the 480 x 360 tile; r and pad in tile pixels
    S=2 # work at twice the output
    W,H=int(480*scale*S),int(360*scale*S); P=int(pad*scale*S)
    im=Image.open(IN+n+'.webp').convert('RGB').resize((W,H),Image.LANCZOS)
    rgb=lin(np.asarray(im)/255.)
    lum=rgb@np.array([.2126,.7152,.0722])
    # lights that clip in the file were much brighter in the scene
    boost=1+7*np.clip((lum-.5)/.5,0,1)**3*(lum>np.percentile(lum,60))*min(1,(.35/max(lum.mean(),.02))**1.5)
    kk=np.fft.rfft2(np.fft.ifftshift(disk(H,W,14*scale*S))); loc=np.fft.irfft2(np.fft.rfft2(lum)*kk,s=lum.shape)
    boost=1+(boost-1)*np.clip((lum/np.maximum(loc,.01)-1.25)/.6,0,1)
    rgb=rgb*boost[...,None]
    R=28*1.84*scale*S; t=np.linspace(0,np.pi/2,40); qx=R*(1-np.sqrt(np.cos(t))); qy=R*(1-np.sqrt(np.sin(t)))
    pts=[(x,y) for x,y in zip(qx,qy)]; pts+= [(W-1-x,y) for x,y in zip(qx[::-1],qy[::-1])]+[(W-1-x,H-1-y) for x,y in zip(qx,qy)]+[(x,H-1-y) for x,y in zip(qx[::-1],qy[::-1])]
    m=Image.new('L',(W,H),0); ImageDraw.Draw(m).polygon(pts,fill=255)
    a=np.asarray(m)/255.
    full=np.zeros((H+2*P,W+2*P,4)); full[P:P+H,P:P+W,:3]=rgb*a[...,None]; full[P:P+H,P:P+W,3]=a
    k=np.fft.rfft2(np.fft.ifftshift(disk(H+2*P,W+2*P,r*scale*S)))
    b=np.stack([np.fft.irfft2(np.fft.rfft2(full[...,c])*k,s=full.shape[:2]) for c in range(4)],-1)
    al=np.clip(b[...,3],0,1); col=b[...,:3]/np.maximum(b[...,3:],1e-4)
    out=np.dstack([gam(col),al]); out=(np.clip(out,0,1)*255+.5).astype('uint8')
    o=Image.fromarray(out,'RGBA').resize((int((480+2*pad)*scale),int((360+2*pad)*scale)),Image.LANCZOS)
    o.save(OUT+name,quality=92,method=6,alpha_quality=90); return os.path.getsize(OUT+name)
for i in list(range(1,16)):
    n='%02d'%i
    if n=='05': continue
    print(n,bake(n,11,40,f'blur-a-{n}.webp',.7),bake(n,34,80,f'blur-b-{n}.webp',.5))
