from PIL import Image; import numpy as np, os
fg=Image.open('work/fg.png'); bg=Image.open('work/bg.png'); o=Image.open('work/o.png')
for q in(80,84,88): 
    fg.save(f'work/fg{q}.webp',quality=q,alpha_quality=100,method=6,exact=True); bg.save(f'work/bg{q}.webp',quality=q,method=6); o.save(f'work/o{q}.webp',quality=q,method=6)
    F=Image.open(f'work/fg{q}.webp').convert('RGBA'); B=Image.open(f'work/bg{q}.webp').convert('RGBA'); B.alpha_composite(F)
    c=np.asarray(B.convert('RGB')).astype(int); O=np.asarray(o).astype(int); O2=np.asarray(Image.open(f'work/o{q}.webp').convert('RGB')).astype(int)
    d=abs(c-O); d2=abs(c-O2); 
    print(q,[os.path.getsize(f'work/{n}{q}.webp')//1024 for n in('fg','bg','o')],'vs orig max/mean/p99.9',d.max(),d.mean().round(3),np.percentile(d,99.9),'| vs flat webp',d2.max(),d2.mean().round(3),'| flat webp vs orig',abs(O2-O).max(),abs(O2-O).mean().round(3),'bias',(c-O).mean((0,1)).round(2),(O2-O).mean((0,1)).round(2))
