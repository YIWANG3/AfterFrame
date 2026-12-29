# frame-logos

Bundled camera/brand logos for the frame & watermark feature. See `TRADEMARKS.md`
for the legal notice (these are trademarks of their owners; deletable any time).

A brand is a **set of variants**, not one file: `symbol` (icon), `wordmark`,
`lockup` (icon+word, horizontal/vertical). Color is mostly a render-time tint
(mono SVG → black / white / brand-color), so one file per variant serves all
colors — except color-locked marks (e.g. a brand-red dot), flagged below.

## Layout — one subdir per brand

```
frame-logos/
  logos.json            registry (all brands + variants + EXIF match table)
  TRADEMARKS.md         legal notice
  hasselblad/  symbol.svg  wordmark.svg  lockup-h.svg
  fujifilm/    …
  canon/  nikon/  sony/  dji/  leica/  lumix/  ricoh/  insta360/ …
  xiaomi/  huawei/  oppo/  vivo/ …      phones
  tamron/  tokina/  laowa/  voigtlander/  lens makers (tags: lens)
```

Where each file comes from and how it was edited: `TRADEMARKS.md`.

## How to add a brand

1. Drop the variant files into the brand's subdir `<brand>/<variant>.svg`:
   - `hasselblad/symbol.svg`, `hasselblad/wordmark.svg`, `hasselblad/lockup-h.svg` …
   - **Monochrome SVG, transparent background, single black fill** ideal (gets
     tinted). Normalize the viewBox, small optical padding. PNG `@3x` transparent
     is an acceptable fallback.
2. Fill that brand's `variants` array in `logos.json` (`file` is relative to this
   dir, i.e. `<brand>/<variant>.svg`).
3. (Optional) Map the EXIF `make` to the brand id in the `match` table. The
   first needle found in the lowercased "make model" wins, so put specific
   needles before generic ones ("redmi" before "xiaomi", "pentax" before
   "ricoh"); a needle mapped to `null` names no brand ("fujitsu" before
   "fuji"). Lens makers (tag `lens`) are not matched on Make.

## logos.json schema

```jsonc
{
  "logos": [
    { "id": "hasselblad", "name": "Hasselblad", "accent": "#ff6a00", "tags": ["camera"],
      "variants": [
        { "id": "symbol", "kind": "symbol",   "file": "hasselblad/symbol.svg",   "aspect": 1.0 },
        { "id": "word",   "kind": "wordmark", "file": "hasselblad/wordmark.svg",  "aspect": 5.4 },
        { "id": "lockup", "kind": "lockup", "orientation": "h",
          "file": "hasselblad/lockup-h.svg", "aspect": 3.0 }
      ] }
  ],
  // EXIF `make` (lowercased, substring match) -> brand id, for auto-selection
  "match": { "hasselblad": "hasselblad", "leica": "leica", "sony": "sony" }
}
```

Variant fields: `id`, `kind` (`symbol`|`wordmark`|`lockup`), `orientation`
(`h`|`v`, lockups), `file` (relative to this dir), `aspect` (w/h, for layout),
`h` and `picked` (how tall it is, below), `colorLocked` (optional `true` → don't
tint, keep original colors), `oneColor` (optional `true` on a color-locked mark →
it can still be drawn all in one color the user chooses), `models`
(optional lowercase model-name substrings that prefer this variant), and
`tintableColors` (optional SVG paint colors that follow the template while other
spot colors remain intact). Product lockups may also declare `covers`, such as
`["camera_model"]`, to suppress duplicate text only in templates where that
logo is actually rendered.

`h` is the logo's height as a fraction of the template slot's size, so one slot
suits every brand. It follows the shape of the logo's ink:
`frameLogos.logoHeightFactor(aspect)` gives a wordmark 0.383, a square mark
0.578 (about twice the camera name's capitals beside it; Hasselblad's solid H
at 0.85 stood as tall as both lines of text), `0.68 / sqrt(aspect)` between, and a
wordmark wider than 5.5:1 is shortened by sqrt(5.5 / aspect) so it does not run
across the frame. For a new logo, crop the SVG to its ink and use
`logoHeightFactor(aspect)`. If the SVG has padding around its ink, add
`"ink": { "fill": <ink height / SVG height>, "aspect": <ink width / ink height> }`
and divide by the fill (DJI's mark fills 49% of its SVG). A lockup with a
second line is sized by its name line the same way (Luna Ultra's name is 38% of
the lockup's height, the CO-ENGINEERED WITH Leica row the rest). A mark may be set
lower by eye, never higher: Sony's α is a lowercase letter, and DJI's letters
are bold. `frameLogos.test.js` checks every built-in `h` against the rule. A
compact mark in a wordmark slot (a brand with no wordmark, as Xiaomi, or a
square logo of mine) is capped at `SYMBOL_IN_WORDMARK_SLOT`.

`picked` (optional) is that fraction where the user picks the mark in place of
the one the slot was made for: a wide wordmark (Hasselblad's, 0.38) or a mark of
several lines (its Christmas one, 1.9) is too small to read at `h` in a slot made
for the symbol. Without it `h` is used. A picked `lockup` is held to the
room it has: the height of the band it is in, or on the photo what is free
between the lines around it (`doc/resolveInstance.js`).

The brand is auto-detected from EXIF and bound to the logo slot. The editor's
frame panel shows the marks of that camera side by side, and a press puts one in
place of the one there: **variants of that same brand**, and any logo of the
user's own set for it (the last cell), never another brand's (the watermark must
reflect the actual camera). Its color is the user's: automatic, white, black or
any other.

User-imported logos live in a separate user-data dir with the same shape; the
registry is the union of (bundled here) ∪ (user-imported).
