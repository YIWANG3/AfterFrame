import numpy as np, sys
from PIL import Image
p=sys.argv[1]; fg=Image.open(p).convert('RGBA')
for nm,c in(('mag',(255,0,255)),('white',(255,255,255))):
    b=Image.new('RGBA',fg.size,c+(255,)); b.alpha_composite(fg); b.convert('RGB').save(f'work/v_{nm}.png')
    v=b.convert('RGB')
    tiles=[(0,620,640,780),(240,400,880,700),(760,255,1400,470),(1230,320,1870,690)]
    for i,t in enumerate(tiles): 
        c_=v.crop(t); c_.resize((c_.width*2,c_.height*2),Image.NEAREST).save(f'work/v_{nm}{i}.png')
