# Developer Setup

Implementation-oriented setup and workflow details for AfterFrame contributors.

## Repository layout

```
apps/desktop/          Electron + React desktop app (Vite, Tailwind)
services/sidecar/      Python backend — catalog, metadata, AI repaint, background jobs
tests/                 Smoke tests and workflow checks
data/                  Sample catalogs and working datasets
RESOURCES/             AI style prompt libraries, design mockups
docs/                  Screenshots and developer docs
```

## Architecture

AfterFrame is an Electron app with a Python sidecar process:

- **Frontend**: React (JSX, no TypeScript), Tailwind CSS, Vite bundler
- **Backend**: Python CLI invoked via `child_process` from Electron main process
- **Storage**: SQLite database inside `.afcatalog` bundles
- **IPC**: Electron main ↔ renderer via `ipcMain.handle` / `ipcRenderer.invoke`
- **Sidecar communication**: JSON over stdout, one CLI invocation per request

The catalog (`.afcatalog` directory) is the primary data object. It contains the SQLite database, preview caches, job logs, derived artifacts, and `edit-assets/`: the stickers, handwriting and logos that saved edits use, each under the hash of its content. Those are not a cache, nothing can make them again. Source images are never copied — the catalog stores references to files on disk.

## Quick start

### Frontend

```bash
cd apps/desktop
npm install
npm start
```

By default, the app opens the last used catalog. To force a specific catalog:

```bash
MEDIA_WORKSPACE_CATALOG=../../data/default.afcatalog npm start
```

### Quality checks

On macOS, first run `npm run build:native --prefix apps/desktop` with Xcode.
The local check compares source and binary hashes with the last successful
development build. Rebuild when it reports missing or changed files.
Intel and macOS 12 packages build into separate directories.

Run the standard repository gate from the repository root:

```bash
npm run check      # lint + Python/Node/Renderer unit tests + production build
npm test           # all fast unit tests
npm run test:e2e   # full Electron Playwright suite (macOS)
npm run test:e2e:coverage   # same suite, with line coverage for renderer / main / sidecar
npm run test:coverage       # unit suites + e2e, reported side by side
```

The root commands set the sidecar `PYTHONPATH` automatically. For changes
to the app, Quality runs the whole Electron suite on macOS and Windows.
The hosted jobs split files across four Macs and three Windows runners
(one retry on Windows). The Mac mini runs the whole suite with three
workers and one retry, the Windows PC with four and one. Clipboard specs
still run one at a time per machine.

Quality uses GitHub's Macs for forks and when `MAC_E2E_RUNNER` is unset.
With `auto`, a busy mini or an earlier run still choosing a runner sends
the suite to GitHub. Otherwise an online mini gets the suite. Only the
optional `RUNNER_STATUS_TOKEN` can check live status. Without it, Quality
prefers the mini if it ran a job within 24 hours, or if fewer than four
hosted Macs appear free. It checks active runs and up to 20 completed
Quality runs. A job cancelled after starting still counts as activity.
One cancelled while waiting does not. A mini that goes offline can leave
a job waiting. Later runs see the queue and use GitHub. Setting `mini`
explicitly allows jobs to queue on the mini unless it is known to be offline.

The Windows suite has the same choice, by `WINDOWS_E2E_RUNNER`: `auto`, `pc`
for the PC always, or unset for GitHub's machines. The PC (label
`afterframe-windows`) has real graphics, which GitHub's Windows machines
don't. GitHub has enough of those, so the PC takes no overflow: with `auto`
and no job on it within 24 hours, the suite goes to GitHub. Run one with
`pc` to bring it back after it was off for a day.

The PC is a development machine too, and its runner works in the signed-in
desktop. A spec run by hand while CI is on it shares the screen, the focus
and port 42100 with it. Stop the task "AfterFrame CI runner" first, or unset
the variable, and start it again afterwards. Or run the spec with
`npm run e2e:remote -- windows`, below, which takes its turn.

#### Search quality

`npm run eval:search` scores search with a catalog of your own, or two checkouts
side by side: a couple of thousand questions made from that catalog, in about a
minute. It works on copies of the database and never writes to the catalog. Run
it by hand before and after changing what search matches or how it sorts; it is
in neither `npm run check` nor CI. Its questions, marks and reports are private
and stay in `data/search-eval/`. See
[`scripts/search-eval/README.md`](../scripts/search-eval/README.md) (Chinese).

#### E2E on another machine

Every spec opens the app's window and takes the focus, which stops whoever is
working at the computer. From `apps/desktop`:

```bash
npm run e2e:remote -- 227-cutout 173-preview    # on a Mac
npm run e2e:remote -- windows 14-video          # on Windows
npm run e2e:remote -- both 76-file -g "Trash"   # on each, side by side
```

It takes `git` and `gh`, signed in with write access to the repository; no SSH
to the machines. It pushes the checkout to `refs/e2e/<id>`, starts
`.github/workflows/e2e-on-request.yml`, prints the failures and the summary,
and exits as the specs did. What they left, with the whole output, is in
`e2e/.remote/<id>/` for three days.

- **What is sent:** the commits, and the uncommitted changes to files git
  tracks. It lists the untracked files under `apps/` and `services/` that it
  leaves out. The repository is public, so anyone can read what is sent.
  The ref is deleted when the run ends; the commit still opens at its address.
- **Where it runs, Mac:** on the Mac mini. While the mini has a pull request's
  suite (about 25 minutes) or is offline, the specs run on this Mac instead, as
  `npm run e2e` runs them: nothing is sent, and the windows open here. Behind
  another request, minutes long, it waits up to 5 minutes first. It doesn't
  turn to GitHub's Macs, which often have no room.
- **Where it runs, Windows:** on the PC when idle, at GitHub when not.
- **One rule for every run:** leave the choice to the command, also when it
  ends up here. `--on ours` (waits for our machine however long it takes, never
  runs here) and `--on github` are for reproducing what fails on that machine
  only.
- On our machines, the specs that skip themselves under CI (`17-watched-dirs`,
  `23-map` and others) run.
- **The desktop is never shared:** GitHub gives each of our machines one job at
  a time, a pull request's suite included. These short runs don't count as
  busy when a suite looks for a machine: it waits behind them. Runs that end up
  on this Mac take turns too, whichever checkout they come from.

On a computer one works at, set `AFTERFRAME_E2E_REMOTE_FIRST=1` for the agents
there, in `~/.claude/settings.json`:

```json
{ "env": { "AFTERFRAME_E2E_REMOTE_FIRST": "1" } }
```

Playwright then refuses to start by itself and names the command above, which
can still end up running the specs here. `AFTERFRAME_E2E_HERE=1` starts it
directly, for what the command can't run.

To reproduce a hosted shard in `apps/desktop`, set `AFTERFRAME_E2E_SHARD`
for that command. The prefix picks the timing estimates. Playwright still
uses the local OS for platform checks. Omit the variable to run everything.

```bash
AFTERFRAME_E2E_SHARD=mac:2/4 npx playwright test
AFTERFRAME_E2E_SHARD=win:2/3 npx playwright test --list
```

`scripts/lib/e2e-shards.cjs` assigns the longest files first, each to the
runner with the least work so far. It discovers files in `e2e/` on each run.
A new file gets an estimate of 12 seconds on Mac and 8 on Windows, so it
runs immediately. All runners read the same commit. No job needs a GitHub
token or a cache hit to decide which tests to run.

`scripts/lib/e2e-seconds.json` holds pairs of seconds per file in Mac,
Windows order. To refresh a slow or substantially changed file, take the
median wall time across recent successful, single-worker hosted jobs.
Use timestamped job logs, measuring from the previous file's last test
(or the Playwright start line) to this file's last test. That includes
app startup. The initial estimates use the last ten such PR runs per
platform through 2026-12-21, rounded to at least a second, with adjustments
for the merged import and typing tests. Stale entries have no effect.

The web suite is `npm run e2e:web` in `apps/desktop`. It reuses whatever server
is on port 5190, so run from a worktree it can test another worktree's code.
Check first: `lsof -nP -iTCP:5190 -sTCP:LISTEN` prints nothing, or for the PID
it prints `lsof -a -p <pid> -d cwd` shows this worktree's `apps/desktop`. Or
run `CI=1 npm run e2e:web`, which never reuses a server and fails if the port
is taken. It runs on Playwright's own Chromium, which the desktop suite does
not need: on a new machine run `npx playwright install chromium` in
`apps/desktop` first, or every web spec fails at launch.

GitHub gives the account five Macs at a time, so three things keep CI off them:

- A push to a PR cancels the run of its previous commit, so wait for a run you
  want the result of.
- A PR that leaves the app alone (only `docs/`, `site/`, the root `scripts/`,
  the Markdown at the root and `LICENSE`: `.github/scripts/outside-app.mjs`)
  runs `core` alone, with the other three required checks reporting green. One
  other file in the PR, or a list of changes that can't be had, runs everything.
- On `main` one run goes at a time, always in full, and only the newest of the
  ones waiting is kept. A commit merged in between shows its run as cancelled;
  when the next run is red, look at every commit since the last green one.

A spec for a feature a
build locks (macOS-only for now, or off in the macOS 12 builds) skips there with
`test.skip(lacks("feature"), "why")` from `e2e/helpers/app.js`. A spec that
cannot run on the GitHub VMs (no GPU/WebGL, fs-watch timing) opts out in the
file itself with `test.skip(!!process.env.CI, "why")` and runs locally only;
the PR job fetches the depth model, and the nightly (`e2e-nightly.yml`) adds the
face model, one retry and coverage.
The editor's layers panel narrows the stage when it is open, so `launchApp`
in `e2e/helpers/app.js` writes its preference before the first photo opens:
`launchApp({ layersPanel })` is `"collapsed"` by default (a spec written
before the panel keeps the stage it was written for), `"open"` opens it, and
`null` writes nothing (a first run, or a relaunch that must see what was
remembered). CI runs the whole suite both ways: open on
the Mac, collapsed on Windows. These environment variables change a whole local
run:
`AFTERFRAME_E2E_LAYERS_PANEL=open` makes `"open"` the default, and
`AFTERFRAME_E2E_WINDOW=1024x684` launches every app in a window of that size,
which is also its minimum, as on CI's runners. `AFTERFRAME_E2E_DPR=N` launches
every app with `--force-device-scale-factor=N` (also with
`AFTERFRAME_E2E_EXECUTABLE`): CI's view on a Retina Mac is
`AFTERFRAME_E2E_WINDOW=1024x684 AFTERFRAME_E2E_DPR=1`. On macOS every launch
also passes `--force-color-profile=srgb`: without it Chromium takes the
screen's profile, on a wide-gamut screen not the same one each launch, and the
layer canvas's anti-aliased edges are blended in it (it is not passed on
Windows: in the CI run that passed it there, a shard took 55 minutes or was
cancelled at 75).
`AFTERFRAME_E2E_GPU=software` launches every app without GPU compositing, as
CI's Windows runners are, to read locally the numbers a software rasteriser
gives; it is a stand-in, and Windows's own numbers come from CI. In a spec, `atCiWindow(ctx,
check)` runs `check` in CI's 1024×684 window and puts the window back after
it, and `stageBox(window)` from `e2e/helpers/stage.js` gives the stage's box
on the page and `clear`, the part of the viewport right of the panel; point
at the photo through it rather than at fixed offsets from the viewport.
A selection made through the editor's test API (`selectLayers`) is drawn by the
time the call returns, as after a click, so a key can be pressed right after
it. What the other calls change comes from outside any event: React draws it a
task later, and a key pressed at once can get there first. `waitForRender`
before one that goes by it. To wait for a row to be selected, look for
`aria-selected="true"`: `tabindex="0"` is no sign on its own, as with nothing
selected the first row, the artboard, already has it.

The app's and the editor's test back door, `window.__afterframeTest`, is there
only for the launchers of the tests. `launchApp` (`e2e/helpers/app.js`, which
`scripts/bench-editor/` starts the app with too) sets `AFTERFRAME_TEST_API=1`;
in the web build it is the localStorage key `afterframe.testApi` = `"1"`, which
`playwright.web.config.js` gives the `dev` project's pages (the home page's demos,
whose storage is in memory, take that key over: `src/demo/storage.js`). With the flag the
page loads `src/testing/testApi.js`, a chunk of its own in `dist/assets/`
(`testApi-*.js`), before it first renders. Without it that chunk is never asked
for and there is no `window.__afterframeTest`: `launchApp({ testApi: false })`
starts the app so, as the user does (`216-no-test-api`). A packaged app carries
the chunk and installs the back door when it is started with the flag. To drive
an app you start by hand from the console, start it with the flag. The map's
own, `window.__afterframeMapTest`, does not go by the flag.

What only a test turns on (the depth engine's stand-in, a failing decode, the
canvas limits, late frame resources, the save's steps, Split's block decode) and
what only a test counts is one object, made by `src/testing/createTestHooks.js`.
Product code asks for it through `testHooks()` (`src/testHooks.js`), which is
null without the flag. A new switch or counter goes in that object, not in a
module of the product. A unit test puts one in place with
`testHooksInPlace()` (`src/testing/testHooksInPlace.js`).

A spec reads and writes the edit as the document it is (`docs/edit-document.md`,
section 3), through `e2e/helpers/document.js`: `leafOf(state, id)`, `photoIn(doc)`,
`boardIn(doc)`, `nodeIn(doc, id)`, `onPhoto(state, id)` read; `putLayers`, `command`,
`layOut`, `clearLayers`, `selectLayers`, `addTextLayer` write, and what they write is
rendered when they return. The back door has no other form of it, and
`src/components/editor/backdoorNames.test.js` fails where a spec or a bench script
goes by a name it no longer has.

A few of its methods exist for the
specs that hold a save to what it must be (`159-save-document` and the frame
specs), for the specs of the right card (`161-instance-overrides`,
`162-artboard-inspector`), for the split's (`164-split-artboard`), and for the
ones that hold the stage to the file (`173-preview-export-parity`; the number
173 is shared with `173-missing-remove-checks-first`, so name it in full), and
for the stage's layer canvas and the text typed on it (`184-layer-canvas`,
`185-text-typing`; R5's plan calls them 180 and 181, numbers `main` had
taken by then):

| Backdoor | What it does |
| --- | --- |
| `getDocument()` | The whole document of the edit as it is now, without the pixels (`editDocument.mjs` says its form). |
| `getState().photo`, `.board`, `.frame`, `.leaves` | The photo's node and the artboard, each without its `children`; the template's instance as it is stored, a hidden one too, or null; and what the last render drew on them, the lowest first: each node as it is seen (the words, the logo and the colours the layout gives it, no `data:` URL), with `kind` (`"attached"` to the photo, `"own"` for the user's on the artboard, `"element"` of a template), `element`, `template`, `picture` (`"data"`, `"path"` or null) and `box`, in fractions of the artboard. |
| `putLayers(nodes, { add = false })` | What the user has shown on the photo and on the artboard is these nodes, on each side in the order given: one step, done when it returns; the render follows. `add: true`: beside what there is. A node says only what it is of (`src/components/editor/doc/testing/givenNodes.js` fills in the rest, and throws on one that is none). Resolves to whether it was a step. |
| `command(name, ...args)` | One of the document's commands by its name, `setNodeFields`, `setOcclusion`, `orderSiblings` or `deleteNodes` (`doc/commands.js`, `doc/layerCommands.js`), as a step; another name throws. Resolves to whether it was one. `commandInRun` is the same as a slider makes it: no step until no other has followed for a while. |
| `loadDocument(doc)` | Writes a whole document of the open photo as one step, once rendered: for what no other backdoor sets to the decimal (a crop, an angle, a turn or mirror, a ground, a template, in any mix). Its sources must be the open photo's (`getDocument()`'s) and it must be sound (`validateDoc`), or it throws and nothing changes. |
| `loadRecipe(recipe)` | An `edit_asset` recipe made into a document the way the agent's save makes it (`src/agent/editRecipe.js`), then `loadDocument`: what the agent's save draws, in the editor. |
| `failNextDecode()` | Set before the editor opens: the next photo loaded is taken for one the full decode fails on, once, so a spec reaches the smaller picture without a photo Chromium cannot decode. |
| `setCanvasAreaLimit(n)` | The canvas area the next save goes by, once, in place of 16384 × 16384, so a spec need not make a photo of 268 million pixels to see Save As drawn smaller and Overwrite refused. |
| `loadTestDepth(url)` | A depth field of the spec's own, in place of the depth engine's. It also stands in for the engine: a build that declares no depth (the macOS 12 builds) then saves the depth it was given, where a document with a depth mask is otherwise not drawn (`mask-unavailable`, as `normalizeDoc` has it). The engine is the build's own again once the editor closes. |
| `getLastEncode(by)`, `getWorkerReads(by)` | The canvases encoded so far and how the last one was, `{ count, path, format }`, and how many canvases a worker read back. Both of all callers together, or of one: `by` is `"save"` or `"sticker"` for an encode, and `"frame-thumbs"` (the templates' thumbnails), `"layer-thumb"` (the photo's row in the layers panel), `"layout-samples"` (what is under a frame's text), `"palette"` (the photo's colours) or `"other"` for a read. |
| `getFrameThumbsMade()` | How many sets of the templates' thumbnails were made and shown: one more each time they are all drawn again. |
| `openTool(key)` | Takes the editor's right card to `key` as the user's own buttons do, and resolves `{ mode, page, panel }` once that panel is on the page. The keys: `crop` and `split`, the card's modes; `lut`, `cutout`, `repaint`, the photo's pages, which select the photo (`lut` leaves an added picture that is selected: it is of that then); `stickers`, the insert bar's page, over what is selected; `inspect`, the panel of what is selected, left as it is; `photo`, `artboard`, `frame`, each selected and its panel, the frame's with no template on too; `none`, nothing selected and no panel. It first waits until the edit has begun. It throws on a key it does not know, on one of a tool there was (`text`, `frames`, `image`, `sticker`, `ai`), naming what does it now, on a page this build lacks, where nothing can switch (something is dragged), and after 5 s, naming the mode, the page and the panel there are then. `setTool(key)` is the same switch without the two waits: it throws before the edit has begun. |
| `getState().mode`, `.page`, `.panel` | What the right card is at: its mode, `properties`, `crop` or `split`; the page open in Properties, or null; and the panel it shows, by its `data-editor-panel`: the mode, the page, or the panel of what is selected (`photo`, `artboard`, `frame`, `layer`, `group`, `multi`), null where none is shown. |
| `getLayout()` | The layout of the edit (in R): `size`, `pad`, `bands`, the photo's box and every node's box. |
| `getLayerThumbsMade()` | How many pictures the photo's row in the layers panel has drawn: one more each time the photo's look changes and settles (200 ms). |
| `getLutThumbCount()` | How many LUTs have a thumbnail kept, the list open or left (`lut/thumbStore.js`). |
| `getState().layersLocked` | Whether the layers are locked now (`locksLayers` of `state/useRightCard.js`: in Split alone). |
| `getSplitState()` | Split's slices as it reads them: `aspectKey`, `count`, `isAutoCount`, `auto` (the region is the default one), `rect` (the region normalized to the artboard, `{ x, y, width, height }`, trimmed to exactly its panels' shape as it is read, so it moves a little when a margin does: to check that a region stayed, compare `getDocument().artboards[0].slices` and `auto`, not `rect`), `rectPx`, `boardRect` (the artboard's box on the stage), `board` (the artboard's whole pixels at the photo's own size, which the panels are cut on), `windows` (each panel on it, `{ left, top, width, height }`, as the panel and the header read them; null where a panel is under a pixel), `picture` (the stage picture's `{ status, generation, from, soft, softMs }`: `from` is what it was drawn from, `preview`, `roi`, `block`, `whole` or `stored`; `soft` is `{ generation }` of the soft picture shown while the sharp one is made, or null; `softMs` how long that one took to draw), `custom` (`{ width, height }`), and the output folder. |
| `renderPreviewAt(scale, { tier = "auto", raw = false, layers = false, at = null, width = null })` | The stage's picture of the photo drawn again, by the same plan and the same draw functions, on a canvas of its own: `{ width, height, png }` (a base64 PNG). In a frame, the document's view plan at scale 1 stretched to `round(size × scale)`; without one, the view plan at `scale`. `tier` `"preview"` or `"roi"` draws that one (it throws where there is none); `raw: true` is the preview's own pixels of the crop's box, unsmoothed, without a frame and without layers only. `layers: true` draws the plan's layers over it as a save draws them, by a compositor of its own with no budget or caps, once their fonts and stickers have loaded (15 s at most, then it throws); without it, no layers. `at` (without a frame only), `{ x, y, width, height }`, is the output where the stage has it on the screen's px: `x` and `y` the part of a px its corner is past the canvas's, in [0, 1), its size in the screen's px; the canvas reaches its far edge, the photo is stretched over that box, and the stage's own nodes are drawn for a target there, as the layer canvas draws them; `width` (in a frame, `scale` null) draws the stage at that width on the export's lattice, as the stage does since R5's C5b, and at or past the photo's own width the own-size plan stretched. It does not read the stage's canvas (its size follows the screen), and it is not counted as a save. Compare the saved file resized to it in memory (`e2e/helpers/parity.js`), past the screen and its colour management. On a photo-colour background it first waits for the two colour samples to be read, as the stage does (5 s at most, then it throws). |
| `getPlanCanvas()` | The stage's picture of the photo (`components/PlanCanvas.jsx`): `{ draws, lastDrawMs, tier, key, settled, width, height, failed }`. `draws` counts every draw of the stage's plan canvases, `key` is the draft's in a frame and the picture's without one, `settled` says the drawn key is the one last asked for, `failed` that a plan threw and the last good one is drawn. In a frame past the canvas's caps (R5's C6b) the window drawn over it, `canvas[data-plan-window]`: `windowDraws`, `lastWindowMs` and `window`, and `settled` waits for it too. |
| `getLayerCanvas()` | The stage's layer canvas (R5, `LayerCanvas` in `components/PlanCanvas.jsx`), null where the stage does not show the output (Crop, Split, the cut-out and repaint pages): `{ draws, rasters, occlusionBuilds, settled, view, target, width, height, dpr, density, bytes, overBudget, drafts, provisional, transformed, nodes, failed }`. `draws` counts nodes placed, `rasters` pictures made, `occlusionBuilds` pictures made behind the subject; `settled` says what is seen is drawn at its density and content and nothing is held; `provisional` how many pictures kept were made before their font loaded; `nodes` each node of the last compose in drawing order, `{ id, box, drawn, density, occluded, piece, cut, covered, standIn, fits }` (`box` in css px of the page); `target` the output's box as last composed, in the canvas's px; `failed` that the plan's nodes could not be had (the layers go by the layout). Past a node's cap also `pieces`, `pieceBytes`, `standIns`, `standInBytes`, `margin`, `stillIn`, `pieceRasters`, `standInRasters`. |
| `getLayerMask(id)` | What hid a layer behind the subject on the stage: `{ url, width, height }`, the occlusion the layer canvas's compositor drew it through, put on the output by its matrix and clip, at the stage's px, white where the layer shows (since R5; it read the layer's CSS mask before). The same URL for the same depth wherever the stage is panned to; null for a layer not composed behind the subject. |
| `getLayerPicture(id)` | The URL of the picture the layer canvas draws a sticker from (the drawn node's `src`), or null. |
| `traceLayerCanvas(on)` | `true` starts writing down each compose of the layer canvas and returns each node's size now; `false` stops and returns `[{ rasters, held, sizes, texts, time }]`. It throws past `LAYER_TRACE_MOST` (512) composes. |
| `renderStageLayers(area, { id, capped = false })` | One layer of the stage drawn again over `area` of the layer canvas at its density, uncapped (`capped`: with the stage's caps), not behind the subject and not as typed: `{ width, height, png }`. |
| `getState().stageRect`, `getState().stageLattice` | Where the output is drawn on the stage: in a frame on the export's lattice `{ x, y, width, height, W, H, exact: true }` (its corner on the parent's px grid, and `windowed: true` past the canvas's caps), else, and during a zoom, `outputRect`; and the lattice, `{ W, H, density, exact, windowed, settled, width }`, null with it off. |
| `getState().planTier` | Which picture of the photo the stage shows: `"preview"`, `"roi"` (the sharp raster), or null (Split, or before the photo is drawn). The canvas carries it too: `[data-plan-canvas]` with `data-plan-tier`. |
| `lastSplitExport()` | The last split export: `{ route: "sharp" \| "canvas", paths, windows, board, smaller }`, where `windows` and `board` are the grid the files were cut on (the main process's on the sharp route); null before one and while one runs. Read the files to check their sizes, not this. |
| `setSplitBlockDecode(on)` | Turns Split's off-main-thread decode of a tight crop's first block from the file (`render/blockDecode.js`) on, whatever the platform; `false` puts back the platform's setting (`BLOCK_DECODE_PLATFORMS` in `EditorOverlay.jsx`, empty: off everywhere). It resolves to whether it is on (`false` where blocks cannot be decoded at all), goes for what the editor renders from then on, and stays across photos until it is given `false`: turn it off at the end of a spec. 164 runs its eight EXIF orientations with it on macOS. |

Split's stage is a picture of the artboard drawn after the document changes:
wait for `[data-split-picture="ready"]` (and a `data-split-picture-gen` past
the one before) before reading the stage or the thumbnails. A tight crop of a
large photo first shows a soft picture (`data-split-soft-gen`, counted apart);
`ready`, the generation and the thumbnails are the sharp one's only.
`e2e/helpers/slices.js` has what the split specs compare files with (`stitch`,
`sameRaster`, `meanDiff`, `markCentroids`, `windowOf`) and the striped and wave
photos they make at test time.

A selection made through `selectLayers` leaves the mode as it is: in Properties
the panel is that of what is selected, and a page opened over another selection
closes. In `e2e/helpers/app.js`, `openTool(window, key)` and `panelOf(window)`
wrap the first two; `openEditorOn(window, item, key)` opens a photo and takes the
card there; `pickTool(window, key)` goes as the user does, by the button on the rail
(`crop`, `frame`, `lut`, `cutout`, `repaint`, `split`; it is not pressed where its
panel is open, which would close it), and any other key through `openTool`;
`insert(window, key, kind = "wash")` presses a button of the insert bar (`text`,
`sticker`, `image`, `shape`), `kind` being the shape picked in the last one's menu,
and `insertText(window, words)` puts a text on the photo with it and types its words.

`openEditor(path)` gives the frame layout no EXIF, so a template has no
camera and its texts and logo come out empty (`bar-id`'s bar is blank on the
stage and in the file): a spec that needs them opens the photo by its catalog
row (`getAssetDetail`), as 140, 159 and 164 do. To compare saved files, use
`e2e/helpers/pixels.js` (`readRaw`, `pixelAt`, `difference`, `bestOffset`,
`meanOf`, `crop`, `markCentroid`, `columnAlpha`, `rowAlpha`, `inkApart`,
`nearOnTheRight`): every file reads as RGBA, one with no alpha as opaque.
`inkApart` is how far apart two pictures are where either has ink: 184 reads
the stage's words against the file's with it.

A spec that composes as an input method does (CDP's `Input.imeSetComposition`)
does it through `withIme` in `e2e/helpers/ime.js`: where another window takes
the system's focus meanwhile, the system ends the composition, and that part of
the test runs again from putting the text in, three times at the most. What
goes wrong with the focus kept fails at once.

The editor's save is held by a unit test, not only by e2e:
`src/components/editor/render/saveDocument.calls.test.js` saves a fixed corpus
of edits (`render/testing/saveCorpus.js`, 410 with the margins' and the
agent's) on canvases that write down every call, and keeps the calls of each
as one hash in `render/testing/saveCorpus.calls.json`: every number to its
last digit, nothing rounded. So a change to what a save draws fails there with
the names of the documents it moves. A hash does not say how: run the test
with `CALLS_OUT=<folder>` in `apps/desktop` before the change and after it,
and compare the folders (a file a document, a call a line).
`CALLS_UPDATE=1` writes the hashes anew; only when the change was meant, and
say in the PR which calls moved. The test puts its own `Math.sin` and
`Math.cos` in (`render/testing/nearestSines.js`), as their last digit is not
the same in every build of Node.

`doc/editHistory.sequences.test.js` makes long random edits
(`EDIT_FUZZ_RUNS=50`, `EDIT_FUZZ_SEED=1`). One that fails gets an answer in
the code, never a wider number, and a test of its own for what was wrong: the
same seed is another edit as soon as `doc/testing/editOperations.js` changes.

To click through the editor by hand without the dev server (port 5173 is
`strictPort`, and a dev app may already be on it), build and start Electron on
`dist/` with a throwaway user-data folder, as the e2e launcher does:

```bash
cd apps/desktop && npm run build
AFTERFRAME_USER_DATA="$(mktemp -d)" AFTERFRAME_MCP_PORT=41799 \
  AFTERFRAME_AGENT_HOME="$(mktemp -d)" npx electron .
```

A fresh user-data folder remembers no catalog, so it opens the repository's
scratch catalog (`data/ui-import-scratch.afcatalog`), never the one your own
app last had; `MEDIA_WORKSPACE_CATALOG=<path>` opens another (a copy of
`e2e/fixtures/test-catalog.afcatalog`, say). The MCP port and the agent home
keep it off a running app's server and off your agent configs.

At `AFTERFRAME_E2E_WINDOW=1024x684` a few specs CI skips cannot pass locally:
`17-watched-dirs` counts the cards of the virtualised gallery, which draws
fewer of them in that window, and `23-map` and `60-map-cluster-covers` click
the map button, which is hidden while the toolbar is under 640 px wide. Run
them in the default window (`npm run e2e:ci-skipped`).
`90-edit-survives-window-blur` fails while the Mac's screen is locked: the
window's blur never reaches the page. It also failed in a local run of the
whole suite at 1024×684 (2026-12-07), on `main` too: `document.hasFocus()`
stayed true after the blur.

`launchApp` drops `VITE_DEV_SERVER_URL`, so the specs always run against
`dist/`. To run one against the Vite dev server (React StrictMode runs every
effect twice on mount), pass it through in a local change to the launcher and
leave that change out of the commit.

ESLint has no suppression file any more (the last entry went in #54): every
`no-unused-vars` and `react-hooks/exhaustive-deps` finding is a hard error
locally and in CI.

`test:e2e:coverage` builds an istanbul-instrumented renderer, arms
`NODE_V8_COVERAGE` for the main process and wraps the dev sidecar in Python
`coverage`, then prints one line per process and writes HTML under
`apps/desktop/.coverage/report/`. `test:coverage` runs the three unit suites
first with the matching collector for each (vitest under istanbul, `node
--test` under `NODE_V8_COVERAGE`, `unittest` under Python `coverage`) and
reports both columns: what e2e covers alone, and what the whole test suite
covers. The nightly workflow runs that variant and uploads the report; numbers
and cold spots are in
[review/2026-09-17-E2E覆盖率.md](review/2026-09-17-E2E覆盖率.md).

#### E2E fixtures: what rebuilds where

The catalog-backed specs run against committed fixtures under
`apps/desktop/e2e/fixtures/`. Most are regenerated by a script in that
directory; two can only be rebuilt on the machine that made them.

| Fixture | Rebuilt by | Needs |
| --- | --- | --- |
| `test-image.jpg`, `test-images/` | `make-fixture.js`, `seed-catalog.js` | nothing — synthetic gradients, deterministic |
| `real-images/` | `make-real-images.js` | the three originals, read from `~/Desktop/Export` or `REAL_IMAGES_SRC` — they are on the author's Mac only, so leave the committed downscales alone |
| `test-catalog.afcatalog/` | `seed-catalog.js` | `real-images/`, `test-videos/`, `npm run build:native` (video-tool) and a Python 3.12 with the sidecar deps — the scripts run `python3`, so point `AFTERFRAME_PYTHON` at one (e.g. `~/.venvs/afterframe-sidecar/bin/python`) when that is not it |
| `people-images/` | `seed-people-catalog.js` | only if a file is missing: the gitignored `marketing/demo-people/output` sources — author's Mac only |
| `people-catalog.afcatalog/` | `seed-people-catalog.js` | macOS, the native people-worker and an installed ArcFace model under `~/Library/Application Support/AfterFrame/people-models/` — in practice the author's Mac |
| `raw/` | `raw/make-raw-fixtures.py` | a real camera DNG and Adobe DNG Converter (macOS); the committed pair is from the author's phone |
| `pet-images/` | nothing — committed as-is | the author's cat and public-domain Commons photos, downscaled with no EXIF; sources and the similarity margins in `pet-images/SOURCES.md` |
| `heic/`, `test-videos/` | nothing — committed as-is | — |

A re-seed is not a no-op diff. Both seed scripts wipe the catalog and give
every asset a fresh random id, so every preview file name and the whole
`catalog.sqlite3` change. The committed `test-catalog.afcatalog` has also
been migrated in place since it was seeded (dominant colours in #100,
`display_shape` in #198, the look-alike hashes and feature prints of
`asset_visual` in #230 — `people-catalog.afcatalog` too) and `seed-catalog.js`
does not compute colours: after a re-seed run the colours job on it
(`create-job --job-type colors`, then `run-colors-job --job-id`), or
`74-version-navigation` fails its "fixture catalog lost 001-red's colours"
assertion. The import's preview pass does hash each photo for the look-alike
index, and `seed-catalog.js` names the `image-features` helper so the
feature prints come too (build native first); a catalog without them makes
every spec's launch start the look-alike catch-up job, whose JobDock card
then collides with the specs' own Cancel buttons. Check the specs that pin
fixture content (`02-navigation`'s Rated count, `23-map`'s Paris / Tokyo /
Sydney, `52-color-filter`'s purple).
Prefer extending a private copy from the spec (`prepareCatalog`, as
`seed-version-navigation.py` and `seed-show-in-all-assets.py` do) over
re-seeding the committed catalog.

Adding a request/response method to the desktop bridge is one row in
`apps/desktop/shared/ipcChannels.mjs` (`[method, channel, arity]`) plus the
`ipcMain.handle` that answers it. `preload.js` builds its bindings from the
table at startup and `src/api/index.js` generates the facade entry, so neither
file is edited; `apiSurface.test.js` and `electron/ipcChannels.test.js` fail
if the row, the handler and the web bridge do not agree. Only subscriptions,
sync values and methods that reshape their arguments are still written out by
hand in `preload.js` and `src/api/index.js`.

`npm run lint` covers both sides: ESLint for the desktop app and ruff + mypy for
the sidecar (`npm run lint:python`). The Python tools come from the sidecar's
`dev` extra — install it once so the root scripts can find them:

```bash
python3 -m pip install -e "services/sidecar[dev]"
```

For the optional search by what photos show, use CPython 3.12 and install
`python3 -m pip install -e "services/sidecar[dev,semantic]"`. Standard Mac
and Windows packages include the runtime. Legacy macOS 12 builds omit it.
Weights are optional and never fetched by setup, launch or CI. The folder
`siglip2-base-patch16-224` holds `vision_model.onnx`, `text_model.onnx` and
`tokenizer.json`; `picture_model.py` names their source, sizes and hashes.
To exercise real inference, set `AFTERFRAME_TEST_SEMANTIC` to the absolute
path of that folder, and `AFTERFRAME_PYTHON` to a Python with the `semantic`
extra, before running `e2e/192-semantic-search.spec.js`. How the search works:
[search.md](search.md) (Chinese).

The sidecar reads photo metadata with ExifTool, which isn't committed:
`npm run dev` fetches it into `apps/desktop/native/exiftool`, and the Python
tests need it there too:

```bash
npm --prefix apps/desktop run fetch:exiftool
```

The Mac app bundles ArcFace for faces and Depth Anything V2 Small for scene
depth, the Windows app Depth Anything V2 Small as an ONNX file. None is
committed. `dist:mac` and `dist:win` fetch their platform's into
`apps/desktop/native/` (about 156 MB on a Mac, 50 MB on Windows), and so does
`npm run dev` on a Mac, the first time. They come from the repository's own
[`models` release](https://github.com/YIWANG3/AfterFrame/releases/tag/models),
listed with their hashes in `apps/desktop/scripts/bundled-models.mjs`; a
download is kept in `native/.cache/`. To fetch them yourself, or just one:

```bash
npm --prefix apps/desktop run fetch:models
npm --prefix apps/desktop run fetch:models -- depth        # on Windows: depth-onnx
```

DINOv2 Small for pets is available in Settings → Photo Analysis, like SigLIP 2.
For the native pet tests run `npm --prefix apps/desktop run fetch:models -- pet`.
That puts the package in native/ for tests only. Packaging excludes it even in a
checkout with a cached copy.

A new model goes on that release as a new file (files there are never replaced
or deleted, and the release stays a pre-release so it never becomes "latest")
and gets a row in `bundled-models.mjs`.

mypy runs with a per-module debt list in `services/sidecar/pyproject.toml`
(`[[tool.mypy.overrides]] … ignore_errors = true`). Modules on that list are
excluded until someone cleans them; everything else is checked, and the list
only ever shrinks.

### Sidecar (Python backend)

The desktop app calls the sidecar CLI automatically. For manual testing:

```bash
PYTHONPATH=services/sidecar/src python3 -m media_workspace --catalog data/default.afcatalog browse-images --status all --limit 10
```

Common commands:

```bash
# Any command creates a missing catalog (schema + catalog path); summary is the cheapest
python3 -m media_workspace summary --catalog data/new.afcatalog

# Scan RAW files
python3 -m media_workspace scan-raw --catalog data/default.afcatalog --raw-dir /path/to/raws

# Generate previews
python3 -m media_workspace generate-previews --catalog data/default.afcatalog --kind preview --asset-type image
```

### Building for distribution

```bash
cd apps/desktop
npm run dist:mac
```

Output: `apps/desktop/release/AfterFrame-<version>-arm64.dmg`, plus what installed apps update
themselves from: `AfterFrame-<version>-arm64-mac.zip`, its `.blockmap` and `latest-mac.yml`
(each Mac build has its own channel file; see [auto-update.md](auto-update.md)).
`scripts/release.sh` wraps the signed, notarized build and the GitHub release, and uploads all of
them.

`apps/desktop/build/` is gitignored except for the three files electron-builder needs: the two
icons and `entitlements.mac.plist` (the hardened-runtime entitlements `package.json` points
`build.mac.entitlements` at). They are tracked, so a fresh checkout of a tag can sign; keep them
listed in `.gitignore` if you add another file there.

**This build needs macOS 14 or later** (`build.mac.minimumSystemVersion`). Every Apple Silicon Mac
can update to it, numpy's fast Accelerate build needs it, and so do People, sticker cut-outs and the
depth model. Older systems refuse to launch it with the system's own message; the macOS 12 builds
below are for them.

**The macOS sidecar needs [uv](https://docs.astral.sh/uv/).** `dist:mac` builds the sidecar with
`scripts/build-sidecar-mac.sh`, which doesn't use the Python on your PATH:
- it makes its own environment from uv's CPython 3.12 (the version CI tests);
- it picks wheels for the app's minimum macOS, which keeps numpy's Accelerate build;
- it runs `scripts/check-macos-minimum.mjs`, which fails the build if any bundled binary needs a
  newer macOS than that minimum.

Homebrew's Python won't do: it is built for the Mac it was installed on. 0.5.8 declared macOS 12
but shipped a sidecar that needed macOS 15, so on macOS 12–14 nothing could be imported.

**There are four Mac builds** (`apps/desktop/mac-builds.cjs`), Apple Silicon and Intel, each for
macOS 14+ and for macOS 12+:

| Build | Command | DMG |
|---|---|---|
| Apple Silicon, macOS 14+ | `npm run dist:mac` | `release/AfterFrame-<version>-arm64.dmg` |
| Intel, macOS 14+ | `npm run dist:mac:intel` | `release/intel/AfterFrame-<version>-Intel.dmg` |
| Apple Silicon, macOS 12+ | `npm run dist:mac:macos12-arm64` | `release/macos12-arm64/AfterFrame-<version>-macOS12-arm64.dmg` |
| Intel, macOS 12+ | `npm run dist:mac:macos12-intel` | `release/macos12-intel/AfterFrame-<version>-macOS12-Intel.dmg` |

All four are built on one Apple Silicon Mac. The Intel sidecars use an x86_64 CPython run through
Rosetta, so that Mac needs Rosetta. Releases ship three of them: not the Intel build for macOS 14+,
because macOS 26 is the last macOS for Intel Macs, so an Intel Mac takes the macOS 12+ build.
`scripts/release.sh` builds, notarizes and publishes those three.

How the builds differ:
- **macOS 12 builds.** People, sticker cut-outs and depth need macOS 14 (Core ML models, Vision's
  subject request). These builds leave out those helpers and models, and `electron/capabilities.js`
  locks any feature whose helper is missing. JPEG XL goes by the macOS it runs on instead: from 14
  on macOS decodes it, whichever build this is; before that an import leaves the files out. (On Windows
  the bundled FFmpeg decodes it.) numpy is its OpenBLAS build there; Accelerate needs 14.
- **Intel builds.** They use rawpy 0.25.1, the last release with Intel Mac wheels. Its LibRaw 0.21
  can't open JPEG XL DNGs.
- **Checking every build.** After packaging, `scripts/after-pack.cjs` runs `check-macos-minimum.mjs`
  over the whole app, with that build's minimum macOS and architecture.

On Windows, `dist:win` runs `build:sidecar`, which uses the Python on your
PATH (the spec and `entry.py` are in the repo; PyInstaller doesn't cross-compile):

```bash
cd services/sidecar
pip install -e ".[jimeng]" pyinstaller
pyinstaller media-workspace.spec --distpath dist --noconfirm
```

### Download mirror for mainland China

GitHub release downloads fail for about a quarter of mainland connections, so every release
is also copied to a Tencent Cloud COS bucket in Hong Kong (`scripts/lib/cos.mjs`):

- `v<version>/<file>`: each release's installers, kept. Release notes link here.
- `latest/AfterFrame-<build>.dmg` and `latest/AfterFrame-x64-setup.exe`: the current release under
  names without the version. The download pages (`site/download.html`, `download-zh.html`) link here, so they never change; the
  browser still saves the file under its versioned name.

Only the four installers go up. Installed apps still update from GitHub.

Once the GitHub release has all four files (the Windows installer comes from its workflow):

```bash
cd apps/desktop
node scripts/mirror-release-cn.mjs v<version>
```

It downloads the installers with `gh`, checks each against the SHA-256 GitHub lists, uploads them
to `v<version>/`, then copies them to `latest/`, and reads every file back anonymously to compare
its size and MD5. `--dir <path>` uses files already on disk (still checked against GitHub);
`--dry-run` stops before the upload. Last, it starts `deploy-pages.yml`: the deploy writes the newest
installers' GitHub links into the download pages (`site/scripts/release-links.mjs`), so they download
the file where the browser can't reach GitHub's API. It needs `COS_SECRET_ID` and `COS_SECRET_KEY` in the
environment or in the repository's `.env`: the key of a CAM sub-user that can write this bucket
and nothing else.

In the release notes, give the Download table a column for the mirror, linking
`https://afterframe-dl-1548054176.cos.ap-hongkong.myqcloud.com/v<version>/<file>`. The script
says which files the notes don't link.

## Key subsystems

### Catalog & database (`db.py`)
- SQLite with `assets`, `asset_files`, `collections`, `jobs` tables
- `app_rating` populated from Lightroom XMP ratings on import
- Server-side sorting and pagination for virtual-scroll gallery

### Metadata extraction (`metadata.py`)
- EXIF parsing via Pillow
- XMP rating extraction from embedded XML
- Camera, lens, exposure, GPS metadata

### AI Repaint (`ai_repaint.py`)
- BYOK model — user provides their own API keys
- Supports Gemini, OpenAI, Jimeng, Ark, and OpenAI-compatible endpoints
- The models offered are the ones saved for the provider in `modelsCache`. Where none are saved they are the `defaultModels` in `apps/desktop/features/repaint/renderer/providers.jsx`. A provider is asked for its list when its key is saved, when the editor first shows AI Repaint, and with the refresh button in Settings. A listing that fails or is empty changes neither the list nor the selection, and the app says why it isn't new.
- The model in use is always offered, also where the list doesn't have it. For an OpenAI-compatible service a model can be typed in. It is saved as the provider's `model` and picked. It is always offered, and a listing without it doesn't change the selection.
- Jimeng has no listing: its models are `JIMENG_MODELS` in the sidecar's `ai_repaint.py`
- API keys stored encrypted via Electron safeStorage
- A request with a key, here and in `annotation.py`, goes through `ask_provider` (`provider_http.py`), not `urlopen`: a redirect is followed on the provider's own server only, and the error for any other says which address it led to. A finished picture is fetched with `urlopen`, as its link has no key.
- Style prompts stored in `~/Library/Application Support/afterframe/ai-styles.json`

### Background jobs (`job_runner.py`)
- Import pipeline: index images → extract metadata → match RAW sources
- Enrichment: backfill full metadata for scanned assets
- Preview generation: cached thumbnails inside the catalog

## App settings

Global settings (not per-catalog):
- `~/Library/Application Support/afterframe/settings.json` — theme, sidebar width, last catalog path, AI provider config
- `~/Library/Application Support/afterframe/ai-styles.json` — AI repaint style prompts

## Catalog schema changes

`services/sidecar/src/media_workspace/schema.py` is the only source of the
catalog schema version. When changing persistent structure:

1. Increment `SCHEMA_VERSION`.
2. Add the next ordered migration to `db/migrations.py`.
3. Register the target version in `VersionedUpgradeTest` in
   `tests/test_schema_migrations.py`. Prepare data in the previous schema
   and check what survives the upgrade. The harness runs `init_db` and
   checks the resulting version.

All migrations run in one transaction. Do not update `catalog_info.schema_version`
from feature/domain modules or rely only on `CREATE TABLE IF NOT EXISTS` for an
existing table change.

Before an upgrade runs, `init_db` copies the database next to itself as
`<name>.schema<old version>.bak` (once per old version; a new or up-to-date
catalog is not copied). An upgraded catalog cannot be opened by an older app,
so that copy is the way back. It is written as `<that name>.partial` and renamed
when it is complete; without a complete copy the upgrade does not run.

The search box looks words up in a text index, `db/search_index.py`: one FTS5
row per photo, built from the tables that say something about it. It is derived
and can be thrown away. Nothing that writes to those tables has to update it:
triggers note the photo in `search_dirty`, and the noted rows are rebuilt before
a search and once the resident sidecar is idle. To make something new searchable, add it to `_documents` and a
trigger for its table to `_TRIGGERS`, and raise `INDEX_VERSION`, which has every
catalog build its rows again (also after a change to the place names or the
tokenizing). A migration that rebuilds one of those tables drops its triggers;
`init_db` puts them back, but doesn't know what the migration changed.

Place data (`media_workspace/data/`): `gazetteer.json.gz` (Wikidata, built by
`research/gazetteer-lab/build_gazetteer.py`) and `countries.json.gz` (Natural
Earth 50m borders, `research/gazetteer-lab/build_countries.py`). Country and
city on every location are derived from them; bump
`db/locations.py::PLACE_DATA_VERSION` after rebuilding either, and catalogs
redo those fields on their next open. `places.idx` is the gazetteer's
localities cut into tiles, so placing a photo reads only the places near it:
rebuild it with `python -m media_workspace.place_index` whenever the gazetteer
changes (`test_place_index.py` fails until you do). `place_names.idx` is its
cities and landmarks by name, which Set Location… searches: rebuild that one
with `python -m media_workspace.place_search`.

## Notes

- The app is not code-signed. Users need to bypass Gatekeeper on first launch.
- Only Apple Silicon builds are tested. Intel may work but is not verified.
- The sidecar binary is bundled inside the `.app` via electron-builder `extraResources`.
