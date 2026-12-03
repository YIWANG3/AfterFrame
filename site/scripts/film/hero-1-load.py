# usage: hero-1-load.py <the original photo>   (writes work/, see README.md)
import io,os,sys
from PIL import Image,ImageCms
Image.MAX_IMAGE_PIXELS=None
os.makedirs('work',exist_ok=True); im=Image.open(sys.argv[1])
pr=ImageCms.ImageCmsProfile(io.BytesIO(im.info['icc_profile'])); print(ImageCms.getProfileDescription(pr))
im=im.convert('RGB')
if 'sRGB' not in ImageCms.getProfileDescription(pr): im=ImageCms.profileToProfile(im,pr,ImageCms.createProfile('sRGB'),renderingIntent=1,outputMode='RGB')
im=Image.frombytes('RGB',im.size,im.tobytes())
im.save('work/full.png'); im.resize((2000,1654),Image.LANCZOS).save('work/o.png')

