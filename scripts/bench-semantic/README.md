# Offline description ranking

Run from the repository root with the sidecar's semantic dependencies
and the two verified model files already on disk.

```sh
AFTERFRAME_SEMANTIC_DIR=/path/to/weights PYTHONPATH=services/sidecar/src python3 scripts/bench-semantic/measure.py
```

The directory contains `model_uint8.onnx` and `tokenizer.json`. The script
reads repository fixtures and renders RAW previews in a temporary directory.
It neither opens a catalog nor downloads anything. The Electron tests in
`192-semantic-search.spec.js` cover the actual index, filters and UI.

## What the numbers mean

Each run scores 93 vectors twice, using the original text and the current
encoder input. The 29 JPEGs from the
[original comparison](../../docs/review/2026-12-15-semantic-search.md)
and two DNGs rendered by the desktop preview service each contribute three
frames. A small crop and a resized copy simulate near duplicates. These
occupy real positions in the first ten. Each wrong source counts once per
query within the first ten. A miss means no labeled source ranked in the
first ten. The script also reports hits after collapsing copies of a source
before taking ten (`unique`), and queries that returned nothing (`empty`).

## Local CPU run, 2026-12-18

Both runs used Chinese-CLIP B/16 UINT8. The optional strong filter keeps
cosine scores of at least 0.40. The app still returns up to 100 results.
The table compares verbatim input → current input.

| Queries | Strong | First | Top ten | Misses | Wrong sources in top ten |
| --- | --- | ---: | ---: | ---: | ---: |
| Original 24 | Off | 24 → 24 | 24 → 24 | 0 → 0 | 66 → 66 |
| Original 24 | On | 24 → 24 | 24 → 24 | 0 → 0 | 11 → 11 |
| Short 20 | Off | 19 → 19 | 20 → 20 | 0 → 0 | 50 → 50 |
| Short 20 | On | 18 → 18 | 19 → 19 | 1 → 1 | 17 → 17 |
| Chinese requests 30 | Off | 29 → 30 | 30 → 30 | 0 → 0 | 80 → 80 |
| Chinese requests 30 | On | 29 → 30 | 30 → 30 | 0 → 0 | 40 → 31 |
| English requests 30 | Off | 24 → 27 | 29 → 30 | 1 → 0 | 77 → 78 |
| English requests 30 | On | 20 → 27 | 24 → 30 | 6 → 0 | 19 → 24 |
| Varied wording 12 | Off | 10 → 10 | 12 → 12 | 0 → 0 | 40 → 42 |
| Varied wording 12 | On | 9 → 9 | 11 → 11 | 1 → 1 | 15 → 15 |

For the 48 absent-subject queries, nearest-neighbor mode returned results
for every query in both runs. The strong filter returned none in either run.
After collapsing duplicate frames first, unfiltered English requests hit
30/30 in both runs. In strong mode this was 24/30 → 30/30.

### Limits

The 60 requests repeat 20 subjects with different wording. The 12 varied
queries include negation, less predictable wording and scenes with similar
distractors. They showed no overall gain in hits. English strong matches
recovered six targets but also returned five additional wrong sources.
The small library limits how well these results predict other searches.

Stripping both the request and the photo noun made three Chinese requests
about a buoy miss in strong mode. The short phrase “海上的浮标” is just below
0.40. Keeping the photo noun in long library requests recovered all three.
The direct short phrase and “找出海边的桥” still miss in strong mode. The
threshold is unchanged. RAW preview rendering can vary across platforms.
