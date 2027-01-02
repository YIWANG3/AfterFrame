<p align="center">
  <img src="docs/assets/logo.png" width="140" alt="AfterFrame logo" />
</p>

# AfterFrame

**English** | [简体中文](README.zh-CN.md)

A local-first photo workspace for browsing, editing, and managing large photography libraries.

AfterFrame is built for photographers who work with thousands of exported images and want a fast, visual tool to browse, organize, crop, add text overlays, and experiment with AI-powered style transfer — all without leaving one app.

[Project site](https://yiwang3.github.io/AfterFrame/) · [Download](../../releases)

## Download

Download the latest version from [Releases](../../releases):

- **Mac:** `-arm64.dmg` for Apple Silicon on macOS 14 or later. On macOS 12 or 13, or on an Intel Mac, take `-macOS12-arm64.dmg` (Apple Silicon) or `-macOS12-Intel.dmg` (Intel): the same app without People & Pets, Scene Depth and Stickers, which need macOS 14, and without search by what photos show. Signed with an Apple Developer ID. If a build isn't notarized yet, macOS may warn on first launch — right-click the app and choose **Open**, or allow it under System Settings → Privacy & Security.
- **Windows:** the `-setup.exe`. Windows 10 or 11, 64-bit. The installer isn't signed yet: when Windows says "Windows protected your PC", click **More info**, then **Run anyway**. Stickers and People & Pets are in the macOS app only for now, and a LUT does not go on a RAW on Windows yet.
- **Updates:** AfterFrame checks for new versions and installs them itself, in Settings → About → Software Update. Versions before 0.5.29 can't, so update those once by hand.

![AfterFrame — Browse & Inspect](docs/assets/en/library.webp)

## Table of Contents

- [Features](#features)
  - [Library Management](#library-management)
  - [Browse & Organize](#browse--organize)
  - [Search & Filter](#search--filter)
  - [People & Pets](#people--pets)
  - [Edit](#edit)
  - [Video](#video)
  - [Audio](#audio)
  - [AI Repaint (BYOK)](#ai-repaint-byok)
  - [AI Auto-Annotation (BYOK)](#ai-auto-annotation-byok)
  - [Agent-Native (MCP)](#agent-native-mcp)
- [Getting Started](#getting-started)
- [Project Structure](#project-structure)
- [Customization](#customization)
- [Built With](#built-with)

## Features

### Library Management
The core of AfterFrame — a catalog-based workflow that keeps your originals on disk and everything else indexed and fast.

- Catalog-based workflow — one `.afcatalog` per project
- Import pipeline with automatic metadata extraction and preview generation; on a large import, photos show up a batch at a time, thumbnails included. On a Mac, drop photos, videos, audio files or folders on the Dock icon to import them. Importing a folder again reads only the files that changed
- Metadata read with [ExifTool](https://exiftool.org/): camera, lens, exposure, capture time, GPS and colour space from JPEG, HEIF and RAW files, CR3 and IIQ included
- RAW files from 1,200+ cameras read with [LibRaw](https://www.libraw.org/): the camera's embedded preview when it's big enough, a full decode when it isn't; RAW HD previews are made when you open the photo, not at import
- **Come over from Lightroom Classic or Capture One**: File → Import and Sync Catalogs… brings in a catalog's photos, left where they are, with their ratings, flags, keywords, collections and albums. The other catalog is only read, and its later changes can be fetched by hand
- **Several catalogs**: File → Open Recent has the last ones, and All Catalogs… lists every one, to search, pin or locate
- Two preview tiers: fast 512px thumbnails always, plus optional 2000px HD previews (toggle in Settings → Library, off by default to save disk)
- Optional RAW source indexing and matching by file name, or, for a RAW renamed and kept somewhere else, by the camera's serial number and shot number; a likely match waits in the Inspector for you to confirm or rule out
- **RAW sources and links in your hands**: Settings → Library → RAW sources lists the folders RAWs were added from and takes one out again; Unlink RAW takes a wrong RAW off a photo, a selection or a collection, and Match RAW Again looks for another. Only the library changes, never a file
- **A RAW+JPG shot is one photo**: a camera's RAW and JPG of one shot, side by side in a folder, show as one photo badged JPG+RAW, and a rating, flag or tag applies to both files. Settings → Library shows them as two again, per catalog
- **Missing originals as a filter**: photos whose files were moved or deleted show under the Missing files filter (Add filter → Library), in All Assets or any collection, folder or smart collection, to relink them all from a folder (by file name, and only where the content matches) or remove them from the library
- **A moved photo keeps its record**: import a file you moved or renamed in Finder, or let a synced folder find it, and the photo you already had follows it there, with its rating, tags, collections and versions, instead of a second photo being added
- Photos, RAW and video in the formats photographers actually shoot — JPEG, HEIF (`.heic` / `.hif`), TIFF, PSD, JPEG XL (on Windows, and on macOS 14 and later), 38 RAW types, AVCHD and the usual containers; the full list is in Settings → Library → Supported formats, and an import tells you which files it skipped. Anything the viewer can't decode itself is rendered on demand, so it shows at full resolution everywhere
- Unified background-activity dock: imports, previews, annotation, and AI jobs all report progress in one place, and all but AI Repaint and AI Handwriting can be cancelled
- **Room on the disk**: imports and background jobs pause when the catalog's drive is nearly full and go on once space is freed, and saves and exports check the destination first. Settings → Library → Cache & storage shows what a catalog takes on disk
- **Local models**: Settings → Photo Analysis lists what your computer works out about the photos by itself, each with its progress, its switch and its model in one row. People, text in photos and scene depth come with the app; cats and dogs (about 40 MB) and what photos show (1.54 GB) are optional downloads, or can be imported from files fetched elsewhere. Models are shared by every catalog
- Bilingual interface (English / 简体中文) — switch live in Settings → General
- **Interface scale** from 80 % to 125 % for the whole window, in Settings → General or View → Interface Scale
- **Keyboard shortcuts you can rebind** in Settings → Shortcuts, the menu's included
- Tools open on the settings you used last, after a restart too: text style, collage canvas and export, Split, LUT strength, AI styles, and the gallery's view and sort
- **Backup & transfer** your settings to another computer (Settings → General): AI services and app preferences in one file. API keys go in only if you ask for them, encrypted with a password, since keychain-encrypted keys do not survive a plain copy of the settings file
- Local-first: your files stay on your drives. Optional AI features send pictures to an AI service, and agents on your computer can read photo information and previews through MCP

![Library import and annotation actions](docs/assets/en/library-actions.webp)

### Browse & Organize
- Grid, tiles, justified, and waterfall layout modes; zoom the grid out to a whole year at a time, keeping your selection
- **Quick Jump** (⌘K): type a name, its pinyin or its initials to go to a view, collection, folder, tag, person, page or setting
- Sort by imported time, captured time, rating, or name
- Smart collections (a saved filter with a live count: exclude any filter, ratings below a value or unrated, either-or condition groups) and manual collections
- Collection list you can sort (custom order, name, newest, most photos) and search by name; new collections go on top
- **Collections nest**, any depth: the sidebar is a tree, dragging a collection onto another nests it, and a parent shows its own photos plus everything under it (a toolbar switch turns that to this collection only). Inside a collection, the collections in it come first, and ⌘↑ goes up a level
- **Move photos and collections**: Move to Collection, or a ⌘-drag (Shift-drag on Windows) onto another collection, takes photos out of one collection into another; several collections chosen in the sidebar move together. Every move has Undo
- The sidebar's Smart collections, Collections and Folders sections each fold down to their heading and can be searched. A row's actions (rename, delete, new collection inside it and the rest) are in its right-click menu
- **The sidebar is yours to arrange**: drag an entry to another place, or a section by its heading; hide what you don't use from its right-click menu, and show it again in Settings → General → Sidebar
- **Switch libraries from the sidebar**: press the library's name for the others, with their covers and counts. ⌥⌘S hides the sidebar and gives its room to the photos
- **Drag photos to the bottom of the gallery** to drop them into one of the collections used last, or into any other
- **Target collection**: the collection you last made or last added to is marked with a `B` in the sidebar, and **B** adds the selected photos to it (Shift+B adds one and moves on), like Lightroom's target collection
- **One shoot, one collection**: drag a folder from Finder onto the sidebar or the Collections page and it is imported and becomes a collection of that name (onto a collection's row or card, a collection inside it). A folder with subfolders can keep them as nested collections. Deleting a collection can take the photos only it holds out of the library, or move their files to the Trash
- **A page for your collections** shows every collection at once, with a mosaic of its newest photos, its count and the span of capture dates. Sort by last added or capture date too, filter by status, count or dates, switch to a sortable table, browse level by level, and select several to annotate, move or delete. Its Folders tab does the same for the folders on disk: select several to sync, save as collections or remove from the library
- **Folders on disk**: a Folders section mirrors the folders your photos are in, drive by drive, and never renames, moves or deletes a folder. Open one with or without the folders inside, Locate one you moved in Finder, Sync it or have it sync automatically, Save it as a collection, or Hide This Level to bring the folders under a top folder up to the top
- **Copy or move the files**: Copy Files To… and Move Files To… put the originals of the selected photos, or of a collection, in a folder you pick, each paired RAW with its photo and nothing overwritten. Moved photos keep their ratings, tags, collections and versions
- **Statistics**: a page in the sidebar counts what you shot with and how, for all time, this year or the last 12 months: cameras and lenses with their keep rate, focal length, aperture, shutter and ISO, culling progress, top cities, a shooting calendar, and where the disk space goes. Most bars and numbers open their photos in the gallery when clicked
- **Look-alikes**: every photo gets a perceptual hash and, on the Mac, Apple Vision's feature print, so another export, a re-encode or a crop of one picture is found. A Look-alikes view in the sidebar, **Find Similar** on any photo, and a Similar strip in the inspector
- **Copy** (⌘C) puts the selected photos on the clipboard as files, like Finder: paste them in Finder, WeChat, Notes or anything that takes a file drop
- Full metadata inspector: EXIF, camera, lens, exposure, dates; photos without GPS can be put on the map by place name (Set Location…)
- **A lightbox that gets out of the way**: the photo fills the window and the bars come out when the pointer reaches the top, the bottom or an arrow; the pin keeps them out, over the photo, which stays where it is. In the Apple Silicon macOS 14 build most photos are drawn on the GPU, sharp at every zoom
- **Black and white preview**, a **soft proof** of the photo on paper (⌘P / Ctrl+P) and **slideshows** of the selected photos or the current view, from the lightbox; zoom a RAW past its camera preview and the lightbox shows the RAW's full detail
- **Details in the lightbox**: **I** brings the photo's details out beside it (camera, exposure, dates, location, rating, flag, description and tags, editable there). The photo makes room for the pane with the bars pinned or unpinned
- Star rating system (imports Lightroom XMP ratings, from the file or its `.xmp` sidecar, and follows them until you rate here)
- Pick and reject flags as in Lightroom (**P** / **X** / **U**, with **Shift** to move on to the next photo), and **Delete Rejected Photos…** to take the rejects out of the library or move them to the Trash
- **Add Tags…** (**T**) tags every selected photo at once, and a tag can have a key of its own (Settings → Shortcuts → Tag shortcuts). Your tags and the AI's share one list, and a description you write wins over the AI's caption
- **Tags by group**: every tag sits in a group (weather, season, time of day, light, subject, place, occasion, gear, composition, style, color, mood, use, or your own), and a tag can have aliases, so `sunset` and `日落` are one tag. The inspector's **Add** opens a picker of every tag in the library, by group, that narrows as you type. A **Tags page** renames, merges, moves, pins and deletes them; **Remove Tags…** (**Shift+T**) takes tags off the selection
- **Open With** the apps you choose, and ⌘E sends the selection to your default external editor
- **Export** (⇧⌘E) JPEG, PNG or WebP copies. Resize by longest edge, bounding box or percentage. Limit each JPEG or WebP by bytes or quality, or optimize PNGs losslessly. Preview at 100% with the exact file size. Choose a JPEG background, remove location tags, keep only the credits or strip descriptive metadata. Shared presets stay intact. Export a collection as a folder tree, or a selection as a CSV pick list with ratings and flags
- **Copy Small Image** from File Actions in the right-click menu to paste a photo into a message. The longest edge is at most 1600 px. Transparency is preserved and descriptive metadata is removed. ⌘C / Ctrl+C still copies files
- Virtual-scroll gallery that handles 10,000+ images smoothly

![Lightbox](docs/assets/en/lightbox.webp)

### Search & Filter
One search box takes all of it, and the best matches come first:

- **Words**: names, places, tags, dates, file names and paths, camera and lens, descriptions and the text in the photo. Each word can match anywhere, and double quotes keep a phrase together
- **A sentence**: conditions in it, such as "last summer", "4 stars" or "vertical photos", become chips you can take off
- **A scene**: describe what the photo shows, in Chinese or English, and it turns up tagged or not. Needs an optional model that runs on your computer (SigLIP 2, 1.54 GB: download it in Settings → Photo Analysis, then choose Analyze). In the Apple Silicon macOS 14 build and on Windows
- **Numbers or file names**: paste a client's picks (`1723, 1746 1754`, separated by spaces, commas or line breaks) and each one is looked up by file name, a photo's own or its RAW's. Everything it finds can go into a collection at once
- **A picture**: click the icon in the box to choose one, or drop or paste it into the box, to find the photos most like it

And around the search box:

- **Text in photos** is recognized on your computer, in Chinese and English (Apple Vision on a Mac, RapidOCR on Windows)
- Faceted filter bar: camera and lens, ISO / aperture / focal-length ranges, capture-date range, star rating, flag, orientation (landscape / portrait / square, as the photo shows), colour (any colour, matched against each photo's dominant colours), country and city, location source, people, faces and pets, pixel dimensions, aspect ratio, file size, media type, and description / text in the picture / path — combined live. Tick several values of one facet. The bar starts with eight facets; Add filter lists every facet by group, ticked where it is on the bar, and chips drag into your own order
- Filters refine where you are: inside a collection or a folder, the filter bar and search cover it, with counts to match
- Tag filtering: click any tag in the inspector, or pick from a list grouped the way your tags are, searchable across groups and aliases, matching any tag, one per group, all, or none
- A **Paired RAW** filter for photos with, or without, a paired RAW file

### People & Pets
- On-device face detection and ArcFace grouping — photos and face embeddings stay inside the local catalog
- Review and name suggested groups, choose a cover, merge matches by dragging one group onto another, or move incorrectly grouped faces
- Select and delete multiple incorrect groups at once; deleted groups stay excluded from later rescans
- Filter the gallery by person or open every matching photo directly from the People view
- **Pets**: cats and dogs are recognized too, each animal's photos grouped on the same wall, with an All / People / Pets switch and a Pets filter. Off by default: download Cats and dogs (about 40 MB) in Settings → Photo Analysis, then turn on Detect in the same row
- Optionally analyze people right after import, and cats and dogs when they are on (Auto in Settings → Photo Analysis)

![People recognition](docs/assets/en/people.webp)

*Demo portraits are AI-generated and do not depict real people.*

### Edit
- **Crop** with preset aspect ratios, rotation, straightening and flip. After Done the crop can still be changed, and the text, frame and LUT stay as they are
- **Save As or Overwrite**: Save As writes the edit to a new file and leaves the photo as it is; Overwrite writes it back over a JPEG, PNG or WebP photo, which keeps its place, rating and tags in the library
- **Edit it again**: a file made with Save As opens from its original with the whole edit still there, as long as the original and the saved edit are there and neither the original nor the file has changed. Change the crop, the text, the frame or the LUT, then overwrite that version or save another; the original stays as it is
- **Save as New Version**: the photo with its crop, LUT, text and stickers becomes a new file beside it, and the edit goes on from there with the frame still live
- **Layers, and a panel for what is selected**: what is done to the photo is in a strip on the right (crop, frame, LUT, cut-out, repaint, split); a bar at the bottom adds text, stickers, pictures and shapes. A layers panel lists the artboard, the photo, a frame and everything you added, to select, hide, lock, rename and reorder; select one, and its settings open on the right. Layers can be grouped (⌘G), and several selected ones move, scale and turn together. Undo, redo, the photo's versions and the export size are in the top bar: the original size, a long edge of 2048 or 4096, or a size of your own
- **Shapes and pictures**: put in a rectangle, ellipse, triangle, polygon, star, line or arrow with its own fill and stroke, or a picture file, which can then be cropped, graded with a LUT and given round corners, an outline and a shadow of its own
- **Split** a wide photo into N seamless panels for social-media carousels — per-panel aspect presets (3:4, 4:5, 1:1, 9:16, 2:3 or custom), automatic or manual panel count, a draggable covered region, and full-resolution export of the whole edit, text, stickers, frame and LUT included, into a `<name>_split` folder with every panel registered as a version of the original

![Crop Editor](docs/assets/en/editor-crop.webp)

- **Text Overlay** with system fonts, solid/gradient fill, stroke, shadow, outer glow, background, opacity, and snap-to-center guides

![Text Editor](docs/assets/en/editor-text.webp)

- **AI Handwriting (BYOK)** — generate handwritten-calligraphy titles no font could give you. 17 built-in style presets (brush, pen signature, chalk, marker, English scripts — every preset ships its own reference image, all self-generated), or upload any handwriting sample as a style reference. It starts from a text: press AI handwriting in the text's panel, and the result takes its place. The full prompt is visible and editable, long sentences auto-break at punctuation, and the result is matted locally into an alpha sticker you can recolor (solid or gradient) at any time — no re-generation needed. Works with Gemini, GPT Image, Seedream (Volcengine Ark), or Jimeng

![AI Handwriting](docs/assets/en/editor-handwriting.webp)

![Four night photography pieces with AI handwriting — made with AfterFrame](docs/assets/editor-handwriting-gallery.jpg)

- **LUT** — apply `.cube` LUTs with a strength slider, from a grid that shows the photo through every LUT, grouped by pack and folder, with search, favorites and recently used. A set comes with the app; import LUT files into AfterFrame's library or read a LUT folder where it is. Log LUTs are tagged so you can hide them, hold to see the original, and on macOS RAW files are graded on Apple's rendering instead of the camera's embedded JPEG (on Windows a LUT does not go on a RAW yet)

![LUT panel](docs/assets/en/editor-lut.webp)

- **Overlay layers** — under Shape in the bar at the bottom: stackable solid/gradient washes that dim the photo for readable titles. They are normal layers: reorder them against text and stickers, add several, and they are drawn into the file when you save

- **Depth-aware Text** — on-device depth inference (Depth Anything V2, with Core ML on a Mac and ONNX Runtime on Windows) lets text sit behind subjects in the scene, iPhone-wallpaper style. On a Mac you can bring your own model via the model picker; preference is persisted

![Depth-aware Text](docs/assets/en/editor-text-depth.webp)

- **Stickers** — extract subjects from any photo with one click (VisionKit on macOS 14+), save to a per-catalog library with optional outline and shadow, then drop them as image layers on any other photo. Or put the subject straight on its own photo, exactly over itself, so text goes behind it. Stickers share the same depth, opacity, rotation, outline (with opacity), shadow, and outer-glow controls as text layers

- **Collage** maker with 80 layout templates for 1 to 12 photos, gap, padding and corner radius by slider or typed value, background color, an **edge blend** that cross-fades neighbouring photos, a box that marks the parts of a cell its photo doesn't cover, and export at 4096 px by default. Per-cell pan and zoom with snap-to-center alignment guides, precise zoom slider, and trackpad pinch sync — drag any cell to reframe, swap two cells by dropping one on the other, or **Shuffle** the photos into a new arrangement with one click

![Batch collage](docs/assets/en/collage-batch.webp)

![Single collage editor](docs/assets/en/collage.webp)

- **Frame** — brand-aware camera watermark frames driven by EXIF, under Frame on the right of the editor, with the templates, what the frame says and its layout in one panel. Pick from 20+ presets (bottom bars, dual-logo, and vertical side-strip layouts) or save your own as templates, rendered with real brand logos and colors for Hasselblad, Sony, Canon, Nikon, Leica, Fujifilm, Lumix, Ricoh, Pentax, Sigma, Olympus / OM System, Phase One, DJI, Insta360, GoPro, Apple, Xiaomi, OPPO, vivo, OnePlus, Huawei, Honor and more, plus a clean generic set. Import your own logos (a signature, a studio mark), or give a camera brand or one model a logo of your own. Camera model codes show as product names (DJI FC9184 as DJI Air 3S), and any camera can be renamed. Adaptive light/dark contrast, logos in any color, margins for each side, and export at the original resolution. The canvas can be made from the photo (its own colours, or the photo blurred), held to a ratio (1:1, 4:5, 3:4, 2:3 and 9:16, upright or lying), and the photo given soft corners, a shadow and an inner border with a width for each side. **Camera mockups** show the photo on the screen of one of 75 cameras, the photo's own by its EXIF. **The frame reflows with the photo**: after a crop, a turn, a mirror, new margins, another ratio or another camera it is laid out again from its template, and the words you changed, the logos you moved and what you added stay. A text dragged wholly off the photo into the margin becomes part of the frame

![Frame — Hasselblad wordmark](docs/assets/en/frame-hasselblad.webp)

![Frame — Canon bottom bar](docs/assets/en/frame-canon.webp)

### Video
- Index video files alongside photos — each clip is probed for duration, dimensions, and codec on import, and a poster frame is generated automatically
- Gallery cards show the poster with a duration badge; hover to scrub a keyframe filmstrip without opening anything
- Full playback in the lightbox via a custom player (play/pause, scrubber, volume, fullscreen, spacebar). On macOS, AVPlayer plays the original file at full resolution, ProRes included, with nothing transcoded
- On Windows, and on a Mac when AVPlayer can't open a clip: an automatic on-the-fly H.264 proxy for codecs the OS can't decode natively (e.g. 10-bit HEVC), so clips still play back

### Audio

- Import MP3, WAV, FLAC, M4A, AAC, Ogg and Opus recordings on desktop. Under Filters → Add filter, choose Media type → Audio. Search by track title or artist, rate tracks and save them alongside photos in collections.
- Embedded album covers appear in the gallery, inspector, lightbox and player. When a local recording has no artwork, AfterFrame draws its waveform on the thumbnail. You can spot a short hit or a long fade before pressing Play.
- Double-click a track or press Space to listen. Click the waveform to seek while browsing photos. Long or remote recordings use a plain seek bar. Drag the original into a video editor when you have a shortlist.

### AI Repaint (BYOK)
Bring your own API key. AfterFrame does not bundle or proxy any AI service — you connect your own provider and all requests go directly from your machine to the API.

- Supports Gemini, GPT Image, Seedream (Volcengine Ark), Jimeng, or any OpenAI-compatible endpoint — manage providers and per-provider model defaults in Settings → AI Repaint; model lists refresh live from each provider's API (Jimeng's is built in)
- 25 built-in style prompts (oil painting, anime, watercolor, ink, concept art, and more)
- Reference images: add one to four photos whose colours, tones and mood the repaint should take on (colour matching against another photographer's look, or your own earlier edit) while this photo's content stays as it is; also available to agents via the MCP `repaint_asset` tool
- Side-by-side and stacked before/after comparison
- In the editor the photo is drawn from the repaint as soon as it is done, with the crop, text, stickers, frame and LUT as they were. Undo takes it back, and the original and every version are there to switch between, as pictures in the AI Repaint panel and under the photo's name in the top bar
- Version history for every repaint

![AI Repaint — Before & After](docs/assets/en/ai-repaint-compare.webp)

### AI Auto-Annotation (BYOK)
Generate a caption, tags, and a location guess for your photos with your own LLM provider (Anthropic, OpenAI, or any OpenAI-compatible endpoint), or with your ChatGPT Plus or Pro plan instead of an API key. As with AI Repaint, requests go directly from your machine to the API.

- Annotate one photo, a multi-selection, one or more collections, or every un-annotated asset — all as tracked background jobs with live progress
- Asks before a service gets its first photo, and before every batch, naming the service and the number of photos; try one photo of a selection first
- Optional auto-annotate on import, allowed library by library, of the photos each import adds
- Bilingual tags (English / 中文), with configurable tag count and caption length
- Hand-edit per-photo tags — remove a wrong one or add your own (with the same tag search)
- Results power Search & Filter above; HEIC / RAW inputs handled

### Agent-Native (MCP)
AfterFrame embeds an [MCP](https://modelcontextprotocol.io) server, so any AI agent — Claude Code, Claude Desktop, or anything MCP-compatible — can drive your library in natural language while the app runs:

> "Import the photos on my Desktop" · "Find the vertical shots from last month and show them to me" · "Crop these to 4:3 for Xiaohongshu" · "Tag everything that has no tags yet" · "Export this collection at 2048px JPEG"

- **41 tools**: search (keywords, EXIF facets and, with the local model, by meaning), thumbnails the agent can actually see, look-alikes and similar photos, import, crop, export, tags/ratings, collections and smart collections, people, the map and locations, AI annotation & repaint jobs, collages, frames and text rendered by the app's own pipeline, saved edits read back and changed, library statistics, Find by List, library maintenance, deletion — plus job control
- **Two-way selection bridge** — select photos in the app and say "these"; the agent's picks get highlighted and scrolled into view right in your gallery (`show_in_app`)
- **Visible & cancellable** — agent-started work appears in the same background-activity dock as your own, with live progress, and a Cancel button for all but AI Repaint
- **Local-only** — the server listens on `127.0.0.1:41706` while the app runs; same BYOK privacy stance as everything else

**Connect an agent** (AfterFrame must be running): Settings → Integrations adds AfterFrame to Claude Code, Codex and Cursor in one click, with a skill that tells the agent how to use it. Or by hand:

```bash
# Claude Code
claude mcp add --transport http afterframe http://127.0.0.1:41706/mcp

# Codex CLI
codex mcp add afterframe --url http://127.0.0.1:41706/mcp
```

Working inside this repo? Nothing to do — the bundled `.mcp.json` connects Claude Code automatically. Other MCP clients (Claude Desktop etc.): add a remote HTTP server with the same URL.

Then just ask: *"Find my photos of California and show them in the app."*

![Agent-driven workflow](docs/assets/en/agent-mcp.webp)

The full interface in 简体中文 (switch live in Settings → General):

![AfterFrame in Simplified Chinese](docs/assets/cn/library.webp)

## Getting Started

### Requirements
- macOS 14 or later (Apple Silicon)
- Python 3.10+ (for the sidecar service, development only)
- Node.js 20.19+ or 22.13+ (development only)

### Development

```bash
# Install frontend dependencies
cd apps/desktop
npm install

# Start dev server
npm start
```

### Build

```bash
cd apps/desktop
npm run dist:mac          # rebuild sidecar, then package + sign (Developer ID)
npm run dist:mac:release  # also notarize — set APPLE_ID / APPLE_APP_SPECIFIC_PASSWORD / APPLE_TEAM_ID
npm run dist:mac:macos12-arm64  # Apple Silicon, macOS 12+, without People & Pets, Scene Depth and Stickers
npm run dist:mac:macos12-intel  # Intel, macOS 12+, the same
npm run dist:mac:intel          # Intel, macOS 14+
```

The `.dmg` will be in `apps/desktop/release/`, and the other builds' in `apps/desktop/release/<build>/` (`bash scripts/dist-mac-build.sh <build> --release` notarizes one). On macOS the sidecar step needs [uv](https://docs.astral.sh/uv/): it builds the sidecar from uv's CPython 3.12 with wheels for macOS 14, and fails if any bundled binary needs a newer macOS (see `docs/developer-setup.md`). ExifTool is fetched into `native/exiftool` by the build. Signing uses the Developer ID Application certificate in your keychain; `dist:mac:release` additionally uploads the build to Apple for notarization.

`npm run build` updates the workspace renderer only; it does not update an
installed `/Applications/AfterFrame.app`. To verify the actual packaged app
(including ASAR resources and the map Worker), run from `apps/desktop`:

```bash
AFTERFRAME_E2E_EXECUTABLE="/Applications/AfterFrame.app/Contents/MacOS/AfterFrame" npx playwright test e2e/23-map.spec.js
```

This uses a temporary test catalog and settings, leaving the personal library untouched.

## Project Structure

```
apps/desktop/          Electron + React desktop app (embedded MCP server in electron/mcp/)
services/sidecar/      Python backend (SQLite catalog, metadata, AI repaint)
RESOURCES/             AI style prompt libraries, design assets
docs/                  Screenshots and developer docs
```

## Customization

### AI Style Prompts
Edit `~/Library/Application Support/afterframe/ai-styles.json` to add or modify style prompts. Changes take effect on restart.

```json
[
  { "id": "my-style", "name": "My Style", "prompt": "Transform this photo into..." }
]
```

## Built With

This project was vibe-coded with [Claude Code](https://claude.ai/code).

---

For implementation details, see [docs/developer-setup.md](docs/developer-setup.md).
To contribute, see [CONTRIBUTING.md](CONTRIBUTING.md).
