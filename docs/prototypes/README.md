# Prototypes & design archive

Static design explorations and throwaway prototypes kept for reference. None of
this is part of the shipping app or its build — it's history.

- `batch-collage-ui.html`, `split-ui.html`, `people-arcface-ui.html` — the UI mocks linked from `batch-collage-plan.md`, `split-carousel-plan.md` and `people-recognition-design.md`
- `continuous-editing.html` — three ways to edit one photo after another (a strip under the stage, a pager in the header, a card on the left), to click through; for `continuous-editing-design.md`. Its photos are the app's samples, by relative path
- `frame-watermark-ui.html`, `brand-layouts.html`, `hasselblad-layouts.html` — frame / EXIF watermark layout explorations (`assets/hb-sample.jpg` is their sample photo)
- `collage-templates-preview.html` — collage template preview
- `stats-page.html` — the Statistics page mock, with each block's data source marked (existing field / needs a mapping / needs a job the user ran / needs a new scan). P1 shipped greyscale from it; the subject (题材) block needs a new local classification pass and is not built
- `lut/` — LUT research scripts and the macOS Core Image RAW→LUT prototype behind `docs/lut-plan.md`

Superseded iterations were removed on 2026-10-14 and are in git history: the
editor-all-tools mockups v1–v6 and the first editor-crop mockup, `mock-ui/` (an
early product-direction comparison), `early-design/` (the Eagle-style SVG
mockups) and `lightbox-lab/` (a standalone Vite lightbox experiment). On
2026-11-13 `mockups/` went too: the 2026-04/05 crop, image-overlay, text-tool,
sticker-board and LLM-annotation mockups, all for features that have shipped.
