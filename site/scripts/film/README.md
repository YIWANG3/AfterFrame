# Making the film's pictures

The home pages (`site/index.html`, `site/workspace-zh.html`) are one scroll
film: `site/film.js` and `site/film.css`, with its pictures in
`docs/assets/film/`. These scripts remake the pictures that were computed.
They read and write folders relative to where they are run (`work/`, `rep/`);
nothing of those is committed. Python needs Pillow, NumPy, OpenCV and SciPy;
the `.cjs` scripts need `apps/desktop`'s dependencies and Chrome.

| Script | In | Out |
| --- | --- | --- |
| `hero-1-load.py <photo>` | the original photo | `work/full.png`, `work/o.png` (sRGB, 2000 px) |
| `hero-2-sky.py` | `work/full.png` | `work/P.npy`, `work/sk0.png`: the sky as a smooth surface |
| `hero-3-matte.py` | the above | `work/B.npy`, `work/ah.npy`, `work/ac.npy`: how much of each pixel is rock |
| `hero-4-layers.py` | the above | `work/fg.png`, `work/bg.png`, `work/P2.png`: rock and sky |
| `hero-5-encode.py <out>` | the above | `05-fg`, `05-bg`, `05-2000`, `05` `.webp` |
| `bokeh.py` | `docs/assets/film/NN.webp` | `blur-a-NN.webp`, `blur-b-NN.webp` |
| `open.cjs` | the try page's photos (`apps/desktop/web-photos/`) | `open-07.webp`, the photo the film opens on; `open-near.webp`, `open-far.webp`, the ones round the window's own as it goes back (prints their shapes, `SPARE` in `film.js`) |
| `frames.cjs` | photos, the app's frame templates | the framed photos (`frame-N.webp`, after encoding) |
| `handwriting-order-golden-hour.py <sample> <out> <work>` | the app's `brushScript` sample | `hw-brushScript-order.webp`: the ink and when each pixel of it is laid down (and the plain sticker, which the film does not use) |
| `repaint-align.py <photo>` | `rep/a.png` the photo, `rep/b.png` its repaint | `rep/repaint-before.webp`, `rep/repaint-after.webp` |
| `share.cjs <out>` | the pages | `og-en.png`, `og-zh.png` |

The hero's scripts hold numbers and outlines drawn for its photo: another
photo needs its own.

To look at the film: `shots.cjs` takes it at given moments, `sheet.py` puts
the shots on one sheet, `perf.cjs` wheels through it and prints frame times.
`?at=7.3` on either page shows one moment and stays there. Its tests are
`site/scripts/film.test.mjs`.
