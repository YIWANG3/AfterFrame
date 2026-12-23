---
name: afterframe
description: Work with the user's photo library in AfterFrame, the desktop photo app, through its MCP tools - find photos by camera, lens, date, place, person, tag, rating or what they show; look at them; rate, flag and tag them; arrange collections; make collages, frames and crops; get library statistics. Use when the user mentions AfterFrame, their photo library or catalog, or asks to find, sort, pick or edit their photos.
---

# AfterFrame

AfterFrame is a photo library app on the user's computer. While it runs, it serves an MCP server on 127.0.0.1: `afterframe` for the released app, `afterframe-dev` for a development build. Its tools work on the user's real library, live, in the window they are looking at.

## Before you start

- No AfterFrame tools available, or calls fail to connect: AfterFrame is not running. Ask the user to open it; don't try to read its catalog files yourself.
- Work through the tools only. Don't drive AfterFrame's window with screen or browser control (clicking, typing, its dialogs or settings); when something needs the user in the app, tell them what to do there.
- The server's own instructions (sent when you connect) explain the library's model: assets, version stacks, collections, folders, people, tags, jobs. Read them.
- Call `get_catalog_info` first when you need to know what is in the library: cameras, lenses, tags and other values to filter by.

## Finding photos

- "These photos", "this one": `get_selection` is what the user has selected in the window right now.
- By facts (camera, lens, focal length, aperture, date, rating, flag, place, person, tag, file type): `search_assets` with filters. Use exact values from `get_catalog_info` or `list_tags`.
- By what they show: `search_assets` with `query` matches file names, cameras and lenses, and the captions, tags and text in the picture that AI annotation writes. Few hits on a described subject usually means the photos aren't annotated yet: offer `annotate_assets`, which uses the AI provider set up in the app.
- Look-alikes and near duplicates: `find_similar`, `list_lookalikes`.
- A client's list of file numbers: `find_by_list`, which says which numbers matched nothing.
- Questions about the whole library (which lens most, how many keepers, where, when): `get_library_stats`, not paging through search results.
- To see the pictures yourself: `view_assets`. To show them to the user: `show_in_app`, which selects them in the app's window; prefer it over describing photos in text.
- Pictures cost many tokens. Decide from what `search_assets` returns first (file name, caption, tags, camera, date, rating), and look only when that can't tell; then pass several `asset_ids` (up to 8) to one `view_assets` call rather than one photo per call.

## Changing things

- Rating, flags and tags: `update_assets`. Tag groups and merges: `manage_tags`.
- Collections (albums; smart collections are saved filters): `manage_collections`.
- People and pets: `list_people`, `update_person` to name, merge or hide groups.
- Location: `set_asset_location`.
- Crops, collages, frames and text: `crop_assets`, `render_collage`, `apply_frame`, `edit_asset`. Check `get_editor_capabilities` for valid template and font ids first. `edit_asset` and `apply_frame` accept `quality`; RAW works. Results land in the library as new photos or versions, and the original files are left as they are. None of these tools writes over a photo; only the user can, with Overwrite in the app's editor.
- An edit that was saved can be changed later, also one the user made in the app: `get_edit_recipe` on the saved file, change what is to be another in the `recipe`, and hand it to `edit_asset` as `recipe` with the same `asset_id`. It is drawn again on the original, or on the AI repaint or new version of it that the edit is on (`in_use` in its `sources`), not over the finished picture (`rebased: true`). Use it for "another crop", "fix the caption", "without the sticker". In a recipe opacities are 0-100 and colours `#rrggbb`; a frame's words are changed in the frame's `overrides`, not in `components`; a layer may be in a group's `children` (`type: "group"`), whose `opacity` is that of the whole group; `note` in the result says which layers are not to be seen on the file. `get_asset` has `edit_source` for such a file.
- `apply_frame` on such a file replaces the frame it has. Where it can't, the result says `rebased: false` and why.
- For a single text block, `add_text`. Its `size` is a fraction of the photo's height (`edit_asset` uses width). `stroke_width` is in pixels.
- `render_collage`, `apply_frame`, `edit_asset` and `add_text` are drawn in the app's window. Without one open they are refused and nothing is made: ask the user to open it.
- Exports to a folder: `export_assets`.
- `delete_assets` removes photos from the library. The original files stay on disk; files AfterFrame made inside the catalog (edits, collages, frames) go to the Trash. Confirm with the user first unless they asked for it in so many words.

## Long jobs

Import, annotation, preview generation and face indexing run as jobs: the tool returns a `job_id` at once. Check `get_job_status` now and then instead of waiting, and tell the user they can watch it in the app.

## Good habits

- Work on the photos the user means. When a request could match hundreds of photos, say how many and check before changing them all.
- After changing or making photos, `show_in_app` so the user sees the result.
- `thumbnail_url` links only work on this computer; don't pass them on as if they were public.
