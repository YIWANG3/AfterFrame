# Offline description ranking

Run from the repository root with the sidecar's semantic dependencies,
the desktop ExifTool bundle and the two verified model files already on disk.

```sh
AFTERFRAME_SEMANTIC_DIR=/path/to/weights PYTHONPATH=services/sidecar/src python3 scripts/bench-semantic/measure.py
```

The directory contains `model_uint8.onnx` and `tokenizer.json`. The script
reads repository fixtures and the pinned local weights. It neither opens
a catalog nor downloads anything. The Electron tests in
`192-semantic-search.spec.js` cover the actual index, filters and UI.

## What the numbers mean

Each run scores the same 93 vectors with the original text and with
the text sent to the encoder by the current search. The 29 JPEGs from the
[original comparison](../../docs/review/2026-12-15-semantic-search.md)
and two DNG embedded JPEG previews each contribute three frames. A small
crop and a resized copy simulate near duplicates. These frames occupy real
positions in the first ten. Each wrong source counts once per query within
the first ten, even if multiple copies rank there. A miss means no labeled
source ranked in the first ten. For a query with no labeled answer, any
returned photo is a false positive.

## Local CPU run, 2026-12-18

Both runs used Chinese-CLIP B/16 UINT8. The optional strong filter keeps
cosine scores of at least 0.40. The app still returns up to 100 results.
The table compares verbatim input → current input.

| Queries | Strong | First | Top ten | Misses | Wrong sources in top ten |
| --- | --- | ---: | ---: | ---: | ---: |
| Original 24 | Off | 24 → 24 | 24 → 24 | 0 → 0 | 68 → 68 |
| Original 24 | On | 24 → 24 | 24 → 24 | 0 → 0 | 11 → 11 |
| Short 20 | Off | 19 → 19 | 20 → 20 | 0 → 0 | 49 → 49 |
| Short 20 | On | 18 → 18 | 19 → 19 | 1 → 1 | 16 → 16 |
| Chinese requests 30 | Off | 29 → 30 | 30 → 30 | 0 → 0 | 79 → 75 |
| Chinese requests 30 | On | 29 → 27 | 30 → 27 | 0 → 3 | 42 → 24 |
| English requests 30 | Off | 25 → 27 | 29 → 30 | 1 → 0 | 80 → 72 |
| English requests 30 | On | 21 → 27 | 24 → 30 | 6 → 0 | 20 → 24 |

For the 48 absent-subject queries, nearest-neighbor mode returned results
for every query in both runs. The strong filter returned none in either run.

Removing the request helped English descriptions such as “Could you please
show me all my pictures of a self portrait of Van Gogh?”. Three Chinese
requests about the buoy now rank the right photo first but miss it with
the strong filter. They reduce to “海上的浮标”, which scores about 0.396.
The subject set is small and the phrasing variants are correlated.
These results do not establish an accuracy rate for other libraries or
justify lowering the threshold.
