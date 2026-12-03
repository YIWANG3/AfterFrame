from PIL import Image
A='apps/desktop/'
im=Image.open(A+'sample-photos/sample-05.jpg').convert('RGB').resize((2000,1313),Image.LANCZOS); im.save('work/o.png')
d=Image.open(A+'demo-assets/depth/sample-05.webp').convert('L').resize((2000,1313),Image.BICUBIC); d.save('work/d.png')
im.crop((0,620,700,720)).resize((2100,300)).save('work/c1.png')
im.crop((1500,500,2000,720)).resize((2000,880)).save('work/c2.png')
