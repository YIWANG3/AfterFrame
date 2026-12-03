from PIL import Image, ImageDraw, ImageFont
W,H=2000,1313
F=Image.open('layers/05-fg.webp').convert('RGBA');B=Image.open('layers/05-bg.webp').convert('RGBA')
out=[]
for word,cap,top,track in(('MORRO',.215,.055,.02),('MORRO',.25,.04,.0),('MORRO',.18,.085,.16)):
    fs=int(cap*H/.714); ft=ImageFont.truetype('/System/Library/Fonts/HelveticaNeue.ttc',fs,index=1)
    ws=[ft.getlength(c) for c in word]; tw=sum(ws)+track*fs*(len(word)-1); x=(W-tw)/2
    m=B.copy(); d=ImageDraw.Draw(m); base=(top+cap)*H
    for c,w in zip(word,ws): d.text((x,base),c,font=ft,fill='white',anchor='ls'); x+=w+track*fs
    print(word,cap,top,'fs',fs/H,'x',(W-tw)/2/W,(W+tw)/2/W)
    m.alpha_composite(F); out.append(m.convert('RGB').crop((0,0,2000,750)).resize((1000,375)))
s=Image.new('RGB',(1000,1130))
for i,o in enumerate(out): s.paste(o,(0,i*377))
s.save('work/type.png')
