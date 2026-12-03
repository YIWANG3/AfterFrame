from PIL import Image, ImageCms, ImageDraw, ImageFont, ImageOps
import numpy as np, io, os, glob, json
A='apps/desktop/sample-photos/'
sr=ImageCms.createProfile('sRGB'); meta={}
def load(n):
    i=Image.open(f'{A}sample-{n:02d}.jpg'); i=ImageOps.exif_transpose(i); p=i.info.get('icc_profile'); i=i.convert('RGB')
    if p: i=ImageCms.profileToProfile(i,ImageCms.ImageCmsProfile(io.BytesIO(p)),sr,renderingIntent=1)
    return i
for n in range(1,16):
    i=load(n); h=round(i.height*900/i.width); r=i.resize((900,h),Image.LANCZOS) if i.width!=900 else i
    f=f'photos/{n:02d}.webp'; r.save(f,quality=82,method=6); meta[f'{n:02d}']=dict(w=900,h=h,src=[i.width,i.height],ar=round(i.width/i.height,4),kb=os.path.getsize(f)//1024)
o=Image.open('work/o.png').convert('RGB'); o.save('photos/05-2000.webp',quality=88,method=6)
fg=Image.open('work/fg.png'); bg=Image.open('work/bg.png')
fg.save('layers/05-fg.webp',quality=88,alpha_quality=100,method=6,exact=True); bg.save('layers/05-bg.webp',quality=88,method=6)
F=Image.open('layers/05-fg.webp').convert('RGBA'); B=Image.open('layers/05-bg.webp').convert('RGBA')
C=B.copy(); C.alpha_composite(F); C=C.convert('RGB'); C.save('work/comp.png')
for f in ['layers/05-fg.webp','layers/05-bg.webp','photos/05-2000.webp','photos/05.webp']:
    i=Image.open(f); print(f,i.size,i.mode,os.path.getsize(f)//1024,'icc',i.info.get('icc_profile'))
arr=lambda i:np.asarray(i.convert('RGB')).astype(float)
small=lambda i:arr(i.resize((900,591),Image.BOX))
for nm,x,y in(('comp vs original',C,o),('comp vs 05-2000',C,Image.open('photos/05-2000.webp')),):
    d=abs(arr(x)-arr(y)); print(nm,'max',d.max(),'mean',d.mean().round(3),'p99.9',np.percentile(d,99.9))
d=abs(small(C)-arr(Image.open('photos/05.webp'))); print('05 vs comp@900',Image.open('photos/05.webp').size,d.mean().round(2),(small(C)-arr(Image.open('photos/05.webp'))).mean((0,1)).round(2))
D=np.clip(abs(arr(C)-arr(o))*5,0,255).astype('uint8'); Image.fromarray(D).save('work/diff.png')
print(json.dumps(meta)); json.dump(meta,open('photos/meta.json','w'))
F.save('work/fgdec.png')
# skyline from alpha
a=np.asarray(F)[...,3]; W,H=2000,1313
def run(x0,x1): 
    return [(x,int((a[:,x]>127).argmax())) for x in range(x0,x1)]
pts=run(0,W)
import math
def rdp(p,e):
    if len(p)<3: return p
    (x0,y0),(x1,y1)=p[0],p[-1]; L=math.hypot(x1-x0,y1-y0); ds=[abs((y1-y0)*x-(x1-x0)*y+x1*y0-y1*x0)/L for x,y in p]; k=int(np.argmax(ds))
    return rdp(p[:k+1],e)[:-1]+rdp(p[k:],e) if ds[k]>e else [p[0],p[-1]]
e=2
while len(q:=rdp(pts,e))>44: e+=.25
norm=[(round(x/W,4),round(y/H,4)) for x,y in q]; print(len(q),e,json.dumps(norm))
ys=dict(pts); sx=min((y,x) for x,y in pts if 230<x<1645); print('summit',sx, (sx[1]/W,sx[0]/H))
print('foot L/R', [ (x,ys[x]) for x in (225,235,240,245,250,1630,1635,1638,1640,1645,1735,1738,1762,1788,1792)])
json.dump(dict(size=[W,H],skyline=norm),open('layers/skyline.json','w'))
# mock: pulled apart
sc=lambda im,s:im.resize((round(W*s),round(H*s)),Image.LANCZOS)
m=sc(B,1.0).copy(); dr=ImageDraw.Draw(m)
fnt=None
for f in('/System/Library/Fonts/HelveticaNeue.ttc','/System/Library/Fonts/Helvetica.ttc'):
    if os.path.exists(f): fnt=f;break
font=ImageFont.truetype(fnt,470,index=1)
bb=dr.textbbox((0,0),'MORRO',font=font); tw=bb[2]-bb[0]; th=bb[3]-bb[1]; print('font',fnt,'cap h',th,'w',tw)
dr.text(((W-tw)/2-bb[0],90-bb[1]),'MORRO',font=font,fill=(255,255,255,255))
t=m.copy(); t.alpha_composite(F); t.convert('RGB').save('work/mock1.png')
m2=sc(B,1.0); f2=sc(F,1.07); m2.alpha_composite(f2,(0,0),(70,0)) if 0 else m2.alpha_composite(f2.crop((70,20,2070,1293)),(0,40)); m2.convert('RGB').save('work/mock2.png')
