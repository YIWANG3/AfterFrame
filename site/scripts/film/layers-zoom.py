from PIL import Image
t=[(1500,520,1660,690),(1715,610,1815,690),(1370,470,1530,570),(480,400,640,470),(800,262,960,312)]
s=Image.new('RGB',(2000,2010));y=0
for b in t:
    x=0
    for p in('work/o.png','work/v_mag.png','work/v_white.png'):
        c=Image.open(p).convert('RGB').crop(b); z=min(4,660//c.width) if c.width<=165 else 4; c=c.resize((c.width*4,c.height*4),0); s.paste(c,(x,y)); x+=665
    y+=c.height+2
s.crop((0,0,2000,y)).save('work/zoom.png')
