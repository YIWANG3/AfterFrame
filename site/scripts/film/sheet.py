# usage: sheet.py <dir of shots> <out.jpg> <columns> <width of one>: a contact sheet.
import sys,glob,os
from PIL import Image,ImageDraw
d,o,cols,w=sys.argv[1],sys.argv[2],int(sys.argv[3]),int(sys.argv[4])
fs=sorted(glob.glob(d+'/*.png'));im=Image.open(fs[0]);h=int(im.height*w/im.width)
s=Image.new('RGB',(cols*(w+6),-(-len(fs)//cols)*(h+6)),(90,90,90));dr=ImageDraw.Draw(s)
for i,f in enumerate(fs):
    x,y=(i%cols)*(w+6),i//cols*(h+6);s.paste(Image.open(f).convert('RGB').resize((w,h),Image.LANCZOS),(x,y));dr.text((x+4,y+4),os.path.basename(f)[:-4],fill='red')
s.save(o,quality=85)
