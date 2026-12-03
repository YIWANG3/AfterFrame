# usage: hero-5-encode.py <out dir>   (reads work/, see README.md)
# Crops to the film's 2000 x 1313 and writes 05-fg, 05-bg, 05-2000 and 05.webp.
import os, sys
import numpy as np
from PIL import Image
OUT = sys.argv[1]
Y0, H = 96, 1313
crop = lambda name: Image.open(f'work/{name}.png').crop((0, Y0, 2000, Y0 + H))
o, fg, bg = crop('o').convert('RGB'), crop('fg'), crop('bg').convert('RGB')
# Under the rock the plate goes over to its smooth continuation: nothing to see, less to load.
P, b = np.asarray(crop('P2').convert('RGB')).astype(float), np.asarray(bg).astype(float)
w = np.clip((np.arange(H) / H - .66) / .04, 0, 1)[:, None, None]
bg = Image.fromarray(np.round(b * (1 - w) + P * w).clip(0, 255).astype(np.uint8))
for name, im, quality, more in (
    ('05-fg', fg, 82, dict(alpha_quality=100, exact=True)), ('05-bg', bg, 98, {}), ('05-2000', o, 85, {}),
    ('05', o.resize((900, round(H * 900 / 2000)), Image.LANCZOS), 88, {}),
):
    path = os.path.join(OUT, name + '.webp')
    im.save(path, quality=quality, method=6, **more)
    print(path, im.size, os.path.getsize(path))
