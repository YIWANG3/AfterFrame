from PIL import Image
ims=[Image.open(f'work/v_mag{i}.png') for i in range(4)]+[Image.open('work/v_white3.png')]
W=1280;H=sum(i.height for i in ims);s=Image.new('RGB',(W,H));y=0
for i in ims: s.paste(i,(0,y));y+=i.height
s.save('work/sheet.png');print(s.size)
