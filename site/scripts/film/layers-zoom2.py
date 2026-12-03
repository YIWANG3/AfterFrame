from PIL import Image
t=[(480,400,680,480),(800,262,1000,312),(1000,290,1200,350),(1180,320,1380,460),(230,570,430,660),(60,630,260,680)]
s=Image.new('RGB',(1640,2600));y=0
for b in t:
    for i,p in enumerate(('work/v_mag.png','work/v_white.png')):
        c=Image.open(p).convert('RGB').crop(b); s.paste(c.resize((c.width*4,c.height*4),0),(i*820,y))
    y+=(b[3]-b[1])*4+4
s.crop((0,0,1640,y)).save('work/zoom2.png')
