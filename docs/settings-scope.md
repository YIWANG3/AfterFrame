# Settings scope

Settings must make it clear when a value follows the current Catalog. Global
app settings are the default and do not need a repeated label:

- **Current Catalog** — travels with the `.afcatalog` and changes immediately
  when the user switches catalogs.
- Unlabeled settings are global to this app on the current Mac.

## Current ownership

| Area | Setting or data | Scope | Storage |
| --- | --- | --- | --- |
| Library | Catalog history, pins and last opened path | This app, excluded from transfer | Application settings |
| Library | Linked Lightroom Classic and Capture One catalogs, per-file version records, field and album ownership | Current Catalog | `.afcatalog/catalog.sqlite3` |
| Library | Watched directories | Current Catalog | `.afcatalog/settings.json` |
| Library | Assets, roots, tags, collections, annotations, jobs | Current Catalog | `.afcatalog/catalog.sqlite3` |
| Library | Merge RAW+JPG with the same name (`raw_pairs`, docs/raw-jpg-pairing-plan.md) | Current Catalog | `app_settings` in `.afcatalog/catalog.sqlite3` |
| Photo Analysis | People, cats and dogs: face embeddings, groups, what was analyzed and by which model version | Current Catalog | `.afcatalog/catalog.sqlite3` |
| General | Language | Global | OS display language until a choice is saved in app `settings.json` |
| General | Theme and panel widths | Global | renderer `localStorage` |
| First launch | Setup in progress or complete | Global | renderer `localStorage` (`afterframe.pref.setup.complete`) |
| First launch | The offer to analyze a new user's first import: waiting, due or answered | Global | renderer `localStorage` (`afterframe.pref.setup.analysis`) |
| Keyboard Shortcuts | Rebound keys (overrides of `shared/shortcuts.mjs`'s defaults; the native menu's accelerators follow) | Global | `shortcuts` in app `settings.json` (web: `afterframe.shortcuts` in `localStorage`); in `.afsettings` under General |
| Keyboard Shortcuts | Tag shortcuts for selected photos and the lightbox (desktop) | Current Catalog | `tag_shortcuts` in `app_settings` in `.afcatalog/catalog.sqlite3` |
| AI Annotation | Provider list, active provider, languages, limits and prompts | Global | app `settings.json` |
| AI Annotation | Automatic sending after import | Current Catalog on this device | Matching approvals in app and Catalog `settings.json` |
| AI Annotation | Provider credentials | Global | encrypted app `settings.json` |
| AI Repaint | Providers, models, credentials | Global | app `settings.json` |
| Photo Analysis | Installed models, active model, Detect for cats and dogs, Auto for people (cats and dogs are included when Detect is on), for text in photos and for colors | Global | app support + app `settings.json` |
| Photo Analysis | What photos show: the results | Current Catalog | `.afcatalog/catalog.sqlite3` |
| Photo Analysis | What photos show: Auto | Current Catalog | `.afcatalog/settings.json` |
| Library | Generate HD previews on future imports | Global | app `settings.json` |
| Library | Depth, sticker, and video-proxy caches | Global | app support directories |
| Library | LUT library (imported .cube copies) and the LUT folders read in place | Global | `afterframe/luts/` in app support, `lutFolders` in app `settings.json`, header cache and Log marks in `afterframe/luts-index.json` |
| Integrations | Detected external editors | Global | detected at runtime |

## First launch

On each desktop launch, an explicit language choice takes priority. Otherwise,
AfterFrame uses the system's first preferred language. Chinese variants use
Simplified Chinese. English and unsupported languages use English. Selecting
the detected language in setup or on the welcome page also saves it as a
preference. On the welcome page, **Language** changes the interface and
native menus in place. **First-time setup** reopens the setup screen.

The setup screen uses the same language, appearance and HD preview preferences
as Settings. Opening a catalog or skipping setup completes it. Closing the app
partway through resumes setup on next launch.
The completion flag applies across app versions. Profiles with settings from
an earlier version skip setup even if their last catalog is offline.

Choosing the sample library during setup starts a short tour of six steps:
view, rate, edit, search, make a collection, and create a library of one's own.
A chalk ring goes round what each is about.
The tour can be replayed from the sample banner and ends when the user
leaves that library. Tour progress stays in memory.

[Setup in English, dark theme](review/assets/first-run/setup-dark.jpg) ·
[Setup in Simplified Chinese, light theme](review/assets/first-run/setup-light.jpg) ·
[Sample library tour](review/assets/first-run/sample-tour.jpg)

## Tag shortcuts

In **Settings → Shortcuts → Tag shortcuts**, choose an existing tag and press
an unused key. The shortcut adds the tag to the selection, or just the photo
in the lightbox. Undo in the notification removes only the newly added tags.
The original T and Shift+T dialogs are unchanged.

A rename keeps the shortcut. A merge keeps the target's key if it has one,
otherwise it takes the first available source key. Deleting a tag clears its
shortcut. Restoring app shortcuts leaves catalog bindings in place. Where a
restored key or a different computer's app shortcut conflicts, the app shortcut
wins and Settings marks the tag binding until you choose a new key.

## Export presets

**Settings → Export** manages named presets on this computer. The active
preset is shared by the library, Save As, Split and both collage modes. Select one in a
tool's header or choose **Manage presets…** there. Each change takes effect
immediately. The presets and selection stay in the renderer's
`afterframe.pref.export.presets` local storage entry, outside the catalog
and settings transfer file.

**Export** uses ⇧⌘E on macOS and Ctrl+Shift+E on Windows. Change it under
**Settings → Shortcuts → App**. The default yields to existing custom keys.
⌘E or Ctrl+E still opens the default external editor.

In the desktop grid, select photos and use the shortcut or **File Actions →
Export…** in the context menu. The lightbox exports only the photo on screen.
Confirm the format and destination in the dialog. By default, select a folder
and export full-size JPEGs at quality 92 or choose PNG. Copies stay outside
the catalog. Videos are excluded. In the editor the key runs Save As, or
exports panels in Split. In a collage it exports the current page or batch.

- **Tool defaults** keeps each tool's own location. Save As and collages ask
  for a location. Split uses its own destination and subfolder controls.
  Where a Split export or a batch collage would write over files already
  there, AfterFrame asks once for the export: **Replace** writes the set over
  the files it counted (refused, with nothing written, where one of them is a
  link, a folder or a locked file, or the set's folder is a link; files of a
  larger earlier set are left as they are), **Keep Both** writes the whole
  set under one free name (a `pano_split 2` folder, or without a subfolder
  `collage_01 2.jpg`, `collage_02 2.jpg` …), **Cancel** writes nothing.
  Where nothing is in the way, nothing is asked and no file is replaced. A
  file that appears at one of the names meanwhile is kept, and that one
  file of the export takes ` 2` beside it.
- A preset can **ask every time**, use a **fixed folder** or save **next
  to the original**, optionally in a single subfolder. The first photo
  supplies the source folder for the whole batch. Reconnect a missing
  drive or pick another preset before retrying.
- Presets offer PNG or JPEG with quality 1–100. Automatic names follow the
  tool's naming convention. A collision appends a number before the extension,
  starting at 2, the same number for every file of a split or a batch collage.
  A preset never asks and never replaces a file. A single file chosen in the
  save dialog uses that path.
- Overwrite, adding exports to a collection and browser downloads keep
  their existing behaviour.

[Export dialog, dark](assets/cn/export-selection.png) · [Light](assets/cn/light/export-selection.png)

[Preset settings, dark](assets/cn/export-presets.png) · [Light](assets/cn/light/export-presets.png)

### Export a selection as CSV

In the desktop gallery, select the photos, right-click a selected card and
choose **File Actions → Export Selection as CSV…**. To list an entire
collection, right-click it in the sidebar or collection manager and choose
**Export Collection as CSV…**. Both commands ask where to save the .csv file
independently of photo export presets.

Collection export uses the gallery sort and reads every page, leaving your
current selection and search in place. For a regular collection it follows
the subcollection switch and lists a shared photo once. A smart collection
uses its saved rules against the current catalog. Temporary search terms
or filters in the open view do not narrow either export.

Each selected card gets a row in gallery order, including offline photos and
files with identical names. The three columns contain the filename, rating
(0 for unrated) and flag. The column headings and flags use the app language.
Folder paths stay private. The UTF-8 file includes a byte order mark, and
names that could start a spreadsheet formula get a leading apostrophe.

## Remembered choices

A tool opens on what it was last set to rather than on its built-in default.
These are conveniences, global to this Mac unless the table says per library
(the library's path is then in the key), kept in renderer `localStorage` under
`afterframe.pref.*` (`src/utils/prefs.js`, `src/hooks/usePref.js`):

- No IPC: nothing to add to `shared/ipcChannels.mjs` or the web bridge.
- Every read is checked. A value the check rejects falls back to the
  default: an old version's value, an out-of-range number, a font that is no
  longer installed, a folder that is gone (`statDirs`).
- Nothing is written until the user changes the control, and a reset clears
  the key, so a later version can still change a default.
- Not part of a settings export (`.afsettings`).

| Area | Remembered | Starts fresh |
| --- | --- | --- |
| Text | The look of the text last styled (font, size, weight, fill, stroke, background, shadow, glow, spacing, case, alignment, opacity), for the next "+ Text". A preset still gives a preset's look. | Text, position, rotation, depth; frame text |
| Collage | Canvas ratio, gap, padding, corner radius, edge blend, background (with a "Defaults" reset), export width, export folder, "Highlight uncovered areas", batch group size, order, remainder, file-name prefix, the layout last picked for each image count | Images, single/batch mode, per-page layouts, pan/zoom |
| Split | Panel ratio (or custom W:H), output folder (with "Back to the original's folder"), subfolder toggle | Panel count, region |
| LUT | Strength for a LUT chosen on a photo that has none | Which LUT (never applied unasked) |
| AI Repaint | Style, temperature, aspect ratio, resolution, compact style list | Prompt typed for one photo |
| Handwriting | Style, fill, provider, model per provider | Text, reference image, a hand-edited prompt |
| Sticker | Cut-out outline width and colour | |
| Gallery | Display mode, thumbnail size, library sort (not a folder-only sort) | Search, filters, the photo, how far it was scrolled |
| The place | Per library, where the user was last: a page (Discover, Tags …), a view of the library, a collection, a folder on disk or a person. The next start opens there, or on All Assets when it is gone, and when the app is started with photos to open (`src/hooks/lastPlace.js`) | What narrowed it; a view of similar photos. Changing library opens All Assets |
| Window | Its size and place, and on Windows whether it is maximized, as JSON in app data, `afterframe/window.json`, once the user has changed it. Larger than the screen there is, it fills it (`electron/windowPlacement.js`) | Full screen |
| Compare | Side by side or top/bottom | |
| Sidebar | Folded sections, the collections' order and covers, and, per library, the collections and the folders on disk open to show those in them and the target collection | Searches in it |
| Collections, Tags, Statistics and People pages | Order, grid or list, level by level; the Tags page's order; the statistics' time range; per library, the pets prompt once closed | Search, filters, selection |
| Editor, split, AI Repaint and collage | Whether what they make joins the collection they were opened from | |
| Soft Proof | Paper (a preset or a printer's profile), rendering intent, paper and ink, gamut warning. Imported profiles are files in app data, `afterframe/proof-profiles/` | Whether the lightbox opens in it |
| Settings | Last tab (`models` and `people`, tabs until 0.6.0, open Photo Analysis) | |

Deliberately not remembered: the crop ratio (a remembered ratio would crop the
next photo unasked), the frame template and the LUT itself (both would change
every photo as it opens), filters and search (a view that silently shows
fewer photos reads as lost photos).

## Automatic annotation after import

On desktop, selecting a service or sending a photo once does not turn on
automatic sending. The old global `autoOnImport` preference remains in place
as a reminder to review each library. Moving or copying a catalog, restoring
settings on another device, and changing the destination require matching
approval before new imports can be sent. Returning to an approved service
restores its approval unless it was revoked or replaced.

The import remembers the approval in effect when it was requested. Only
photos and videos inserted by that import qualify, including those already
added when an import is stopped. Switching the setting off prevents future
jobs. Stop a running job in Background Activity. Already sent previews cannot be recalled.

## Follow-up decisions

The following are global today, but are good candidates for Catalog scope:

1. **Annotation behavior** — languages, limits, video sampling,
   and custom instructions can reasonably differ between a portraits catalog
   and a product catalog. Provider endpoints and credentials should remain
   global.
2. **HD preview generation** — different catalogs can have different offline or
   disk-space requirements. The default can remain global while a Catalog
   override is added later.
3. **Active face model** — installed model files should remain global, but a
   Catalog may eventually pin the model used for its embedding space. The
   catalog database already records model identity for index jobs.
4. **Sticker library** — the README describes it as per-catalog, while the
   desktop implementation currently stores it under the global app-support
   directory. Decide whether stickers are reusable across catalogs, then align
   the product copy and storage.

## Watched-directory invariants

- A new Catalog starts with no watched directories.
- Switching catalogs closes the old watcher, clears its debounce queue, and
  starts only the new Catalog's directories.
- A queued event includes the Catalog identity that produced it and is dropped
  if the current Catalog changed before delivery.
- Adding or removing a directory writes to the Catalog captured when the action
  began, so an in-flight settings write cannot land in a newly opened Catalog.
