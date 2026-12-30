// Browsing: what is in the catalog and what it looks like.
// Shape and ctx: see tools/index.js.

const fs = require("node:fs");
const { readOnlyKind, readRecipe, sourceIdOf, viaOf } = require("../../../shared/editRecipe.mjs");
const { withKnownWords } = require("../boundWords");
const { ANY_OF_ARG, EXCLUDE_ARG, ONE_OR_MANY, compactAsset, facetFiltersFrom, nearToBounds, sweepIfAskingForMissing, withLiveSources } = require("./shared");

const VIEW_MAX_ASSETS = 8;
const VIEW_EDGE_PX = 384;
const VIEW_TIME_BUDGET_MS = 20000;
// The parts of the Statistics page's answer (services/sidecar db/stats.py).
const STATS_SECTIONS = ["overview", "gear", "exposure", "orientation", "formats", "culling", "places", "rhythm", "storage"];
// The sidecar reads at most this many keywords (db/browse.py FIND_KEYWORD_LIMIT).
const FIND_KEYWORD_MAX = 500;
// Why a described photo was looked for by its words alone (find.py `pictures`).
const PICTURES_OFF = {
  missing: "Words only: the picture model is not installed. The user can add it in Settings > Photo Analysis.",
  empty: "Words only: no photo is indexed for picture search yet. The user can start it in Settings > Photo Analysis.",
};

// Something else was writing to the catalog all along (find.py `partial`).
const PARTIAL = "Some photos that were just added or changed could not be looked up yet and may be missing. Search again in a moment.";

module.exports = (ctx) => {
  const { deps, commands, port, requireCatalog, rememberPreview, resolvePreviewPaths, sharp } = ctx;
  return [
    {
      name: "get_catalog_info",
      effect: "read",
      description:
        "Overview of the currently open AfterFrame catalog: path, asset counts, and available search facets " +
        "(camera models, lens models, ISO/aperture/focal ranges, capture-time span). " +
        "Call this first to learn what values are valid for search_assets filters.",
      inputSchema: { type: "object", properties: {} },
      async handler() {
        const catalogPath = requireCatalog();
        const [summary, facets] = await Promise.all([
          commands.summary(),
          commands.facetValues().catch(() => null),
        ]);
        return { catalog_path: catalogPath, summary, facets };
      },
    },
    {
      name: "search_assets",
      // A missing/present filter calls verify-assets. It updates presence
      // flags and can fold a moved file's two catalog records into one.
      effect: "modify",
      description:
        "Search photos, videos and audio in the catalog. Free-text `query` matches people's names, tags and their aliases, places (country, city, sight, in English and Chinese), collection names, the date taken (2025-11-03, November 2025, 2025年11月), filename and folders, track title, artist, camera, lens, description, AI caption and OCR text. " +
        "All filters are AND-combined. Returns compact records including a `thumbnail_url` " +
        "(fetchable over local HTTP) — use view_assets to actually look at the images. " +
        "Results are paginated via limit/offset.",
      inputSchema: {
        type: "object",
        properties: {
          semantic: { type: "string", maxLength: 512, description: "What a person would type in the app's search box, in Chinese or English: 'sunset over the sea last summer', '东京 雨夜 四星以上'. Dates, stars, RAW, orientation, people, cameras and lenses in it become conditions; the rest is looked up as words and compared with what the photos show (the optional local picture model; `pictures` in the answer says whether it took part). Best first, within your filters and keyword query; every match can be paged through. Approximate. Ignores sort. Cannot combine with similar_to." },
          similar_to: { type: "string", description: "An asset id: that photo first, then the ones that look like it, nearest first (the look-alike index; see find_similar). Sort is ignored." },
          query: { type: "string", description: "Whole words, all of which have to match, each in any field; the last may be the start of a word. Double-quote a phrase. A number also matches inside a filename." },
          status: { type: "string", enum: ["all", "matched", "unmatched", "rated", "recent", "missing"], description: "Asset subset; 'recent' = imported in the last 7 days; 'missing' = originals moved or deleted on disk (checks the whole library first). Default all" },
          sort: { type: "string", enum: ["name-asc", "name-desc", "imported-desc", "imported-asc", "captured-desc", "captured-asc", "rating-desc"], description: "Default name-asc" },
          limit: { type: "number", description: "Max results, default 24" },
          offset: { type: "number" },
          camera: { ...ONE_OR_MANY, description: "Exact camera model (see get_catalog_info facets). A list means any of them." },
          lens: { ...ONE_OR_MANY, description: "Exact lens model. A list means any of them." },
          iso_min: { type: "number" },
          iso_max: { type: "number" },
          aperture_min: { type: "number" },
          aperture_max: { type: "number" },
          focal_min: { type: "number", description: "Focal length lower bound (mm)" },
          focal_max: { type: "number" },
          date_from: { type: "string", description: "Capture date lower bound, ISO format e.g. 2026-05-01" },
          date_to: { type: "string" },
          date_within_days: { type: "number", description: "Captured in the last N days (relative to today)" },
          rating_min: { type: "number", description: "Minimum star rating 1-5" },
          rating_max: { type: "number", description: "Maximum star rating 0-5; 0 means unrated. With rating_min equal to it: exactly that many stars" },
          flag: {
            anyOf: [{ type: "string", enum: ["pick", "reject", "none"] }, { type: "array", items: { type: "string", enum: ["pick", "reject", "none"] } }],
            description: "Pick/reject flag (Lightroom's P/X/U): pick, reject, or none (unflagged). A list means any of them.",
          },
          width_min: { type: "integer", minimum: 1, description: "Displayed width in pixels, inclusive lower bound" },
          width_max: { type: "integer", minimum: 1, description: "Displayed width in pixels, inclusive upper bound" },
          height_min: { type: "integer", minimum: 1, description: "Displayed height in pixels, inclusive lower bound" },
          height_max: { type: "integer", minimum: 1, description: "Displayed height in pixels, inclusive upper bound" },
          aspect_ratio: { ...ONE_OR_MANY, description: "Width:height using positive integers, e.g. 3:2 or 2:3. Any listed ratio within 1%." },
          file_size_min: { type: "integer", minimum: 0, description: "Original file size in bytes, inclusive lower bound" },
          file_size_max: { type: "integer", minimum: 0, description: "Original file size in bytes, inclusive upper bound" },
          orientation: { type: "string", enum: ["portrait", "landscape", "square"] },
          tag: { ...ONE_OR_MANY, description: "Exact tag match (any spelling the library knows, aliases included). A list means any of them; see tag_match." },
          tag_group: { ...ONE_OR_MANY, description: "Photos carrying at least one tag of this tag group (a group_id from list_tags: weather, time, subject, place, ... or a custom group). A list means any of the groups." },
          location_source: {
            anyOf: [{ type: "string", enum: ["exif", "ai", "manual", "none"] }, { type: "array", items: { type: "string", enum: ["exif", "ai", "manual", "none"] } }],
            description: "What the photo's location is based on: exif (GPS), ai (guessed from the image), manual, or none (no location yet). A list means any of them.",
          },
          country: { ...ONE_OR_MANY, description: "Country or region the photo was taken in, as an ISO 3166-1 alpha-2 code (JP, US, FR, HK). Works for GPS, AI-guessed and manual locations alike. A list means any of them." },
          city: { ...ONE_OR_MANY, description: "City the photo was taken in, by its English name as in the offline gazetteer (Tokyo, New York City, Paris). A list means any of them." },
          color: { ...ONE_OR_MANY, description: "A colour the photo must contain, as hex (#3a7bd5): matches photos with a dominant colour near it. A list means any of them." },
          color_tolerance: { type: "string", enum: ["strict", "normal", "loose"], description: "How close a photo's colour must be to `color` (default normal)." },
          color_share_min: { type: "number", minimum: 0, maximum: 1, description: "How much of the picture `color` must cover at least, 0 to 1 (0.3 = 30%). Without it any dominant swatch of that colour counts." },
          caption_contains: { type: "string", description: "Text the AI description must contain (that field only, unlike query)" },
          ocr_contains: { type: "string", description: "Text that must appear IN the picture (signs, labels), as read by local OCR or AI annotation" },
          path_contains: { type: "string", description: "Text the file's folder or name must contain" },
          name_contains: { ...ONE_OR_MANY, description: "Text the file NAME must contain (the photo's, or its paired RAW's; not its folders): '1723' finds B0001723.3FR. With an extension, all of the name: 'IMG_1234.jpg' finds IMG_1234.CR3 and not IMG_12345. A list means any of them, which is how a client's list of picks (file numbers) is looked up." },
          tag_match: { type: "string", enum: ["any", "all", "by_group"], description: "With several tags: any of them (default), all of them, or by_group: tags of the same group are alternatives while groups stack ((sunny OR cloudy) AND street)" },
          asset_type: { type: "string", enum: ["image", "video", "raw", "audio"], description: "Filter by media type, including standalone audio" },
          extension: { ...ONE_OR_MANY, description: "File format, as a family ('jpeg' = .jpg/.jpeg/.jfif…, 'heif' = .heic/.heif/.hif, 'tiff', 'png', 'mp4', 'cr3', 'arw'; the values get_facet_values lists) or one extension ('jpg', 'hif'). A list means any of them." },
          shutter_min: { type: "number", description: "Shutter speed lower bound in seconds (e.g. 0.001 for 1/1000s)" },
          shutter_max: { type: "number" },
          people: { type: "string", enum: ["with_faces", "without_faces"], description: "Filter by detected faces (people only; pets are `pets`)" },
          pets: { type: "string", enum: ["any", "cat", "dog", "none"], description: "Filter by the cats and dogs the pet model found: any, only cats, only dogs, or none. Detection alone; a named pet is person_id." },
          person_id: { type: "string", description: "Only photos of this person (a people group id from list_people)" },
          annotated: { type: "string", enum: ["with", "without"], description: "Whether AI annotation exists" },
          has_raw: { type: "boolean", description: "true: only photos with their RAW file paired (bound on import or confirmed by hand); false: only photos without one" },
          missing: { type: "boolean", description: "true: only photos whose original file was moved or deleted on disk (checks the whole library first; the same as status 'missing'); false: only photos whose file is there" },
          collection_id: { type: "string", description: "Only photos in this collection (a manual collection from manage_collections)" },
          include_descendants: { type: "boolean", description: "With collection_id: photos in the collections under it count too (collections nest), each once. Default false." },
          folder: { type: "string", description: "Only photos in this folder on disk (an absolute path, as maintain_library list_folders lists them) and the folders under it" },
          folder_descendants: { type: "boolean", description: "With folder: false for the photos right in it only. Default true." },
          exclude: EXCLUDE_ARG,
          any_of: ANY_OF_ARG,
          geo: {
            type: "object",
            description: "Location filter. Either bounds {west,south,east,north} (degrees), or near {lat,lng,km}. " +
              "min_precision (exact|locality|admin1|country) drops coarse AI guesses; default includes all.",
            properties: {
              west: { type: "number" }, south: { type: "number" }, east: { type: "number" }, north: { type: "number" },
              near: { type: "object", properties: { lat: { type: "number" }, lng: { type: "number" }, km: { type: "number" } } },
              min_precision: { type: "string", enum: ["exact", "locality", "admin1", "country"] },
            },
          },
        },
      },
      async handler(args) {
        const catalog = requireCatalog();
        const filters = facetFiltersFrom(args);
        const checkCatalog = () => {
          if (args.semantic !== undefined && requireCatalog() !== catalog) throw new Error("Catalog changed");
        };
        if (args.semantic !== undefined) {
          if (args.similar_to) throw new Error("Choose semantic or similar_to");
          if (typeof args.semantic !== "string" || !args.semantic.trim() || args.semantic.length > 512) {
            throw new Error("Invalid description");
          }
        }
        // A folder on disk is a place to search in, not a condition a smart
        // collection keeps, so it is search_assets' alone (db/folders.py).
        if (args.folder) {
          filters.in_folder = String(args.folder);
          filters.in_folder_descendants = args.folder_descendants !== false;
        }
        if (args.geo && typeof args.geo === "object") {
          const geo = args.geo.near
            ? nearToBounds(args.geo.near)
            : { mode: "bounds", west: args.geo.west, south: args.geo.south, east: args.geo.east, north: args.geo.north };
          for (const edge of ["west", "south", "east", "north"]) {
            if (!Number.isFinite(Number(geo[edge]))) throw new Error("geo requires either near{lat,lng,km} or all of west/south/east/north.");
          }
          if (args.geo.min_precision) geo.min_precision = args.geo.min_precision;
          filters.geo = geo;
        }
        await sweepIfAskingForMissing(commands, { status: args.status, filters });
        checkCatalog();
        let read;
        let search = args.query ? String(args.query) : undefined;
        let base;
        let sort = args.sort ? String(args.sort) : undefined;
        if (args.semantic !== undefined) {
          // Among the photos the query finds, or the best ones may all be others.
          if (search) base = { status: "all", search };
          const found = await commands.find({ text: args.semantic, place: { status: args.status || "all", filters, ...(base ? { base } : {}) } });
          checkCatalog();
          // As the app's grid shows it: all of them, the best first. Nothing
          // but conditions ("four stars, last year") has no best.
          search = found;
          if (found.words) sort = "relevance";
          const notes = [PICTURES_OFF[found.pictures], found.partial && PARTIAL].filter(Boolean);
          read = {
            approximate: true, pictures: found.pictures,
            understood: {
              words: found.words, conditions: found.conditions.map(({ kind, label }) => ({ kind, label })),
              // A list of files' names or numbers, each looked up on its own.
              ...(found.list ? { names: found.list.keywords.map(({ keyword, count }) => ({ name: keyword, photos: count })) } : {}),
            },
            ...(notes.length ? { note: notes.join(" ") } : {}),
          };
        }
        const matches = await commands.browseImages({
          status: args.status || "all",
          limit: args.limit || 24,
          offset: args.offset || 0,
          search,
          sort,
          filters,
          ...(base ? { base } : {}),
          similarTo: args.similar_to ? String(args.similar_to) : undefined,
        });
        checkCatalog();
        const rows = await withLiveSources(commands, matches);
        checkCatalog();
        for (const row of rows) rememberPreview(row.asset_id, row.preview_path, row.preview_hd_path);
        return {
          ...read,
          count: rows.length,
          assets: rows.map((row) => compactAsset(row, port)),
        };
      },
    },
    {
      name: "get_asset",
      effect: "read",
      description:
        "Full detail for one asset by id: complete EXIF metadata, RAW match status and candidates, " +
        "version siblings in its resource set (crops, AI repaints), duplicates, effective location " +
        "(GPS or AI-resolved) and AI-repaint history. edit_source is there for a file that was saved with its edit: the " +
        "photo it was made from (asset_id, null while that is not in the library; name), and slice, which panel of a " +
        "split photo it is (index from 0, count) or null. Read the edit itself with get_edit_recipe.",
      inputSchema: {
        type: "object",
        properties: { asset_id: { type: "string" } },
        required: ["asset_id"],
      },
      async handler(args) {
        requireCatalog();
        const detail = await commands.assetDetail({ assetId: String(args.asset_id) });
        rememberPreview(detail?.asset_id, detail?.image_preview_path, detail?.image_preview_hd_path);
        // Best-effort enrichments — a missing gazetteer or history must not
        // break basic detail reads.
        const [location, repaintHistory] = await Promise.all([
          commands.getAssetLocation(String(args.asset_id)).catch(() => null),
          detail?.image_path ? commands.listRepaintHistory(detail.image_path).catch(() => []) : [],
        ]);
        return {
          ...detail,
          location: location || null,
          repaint_history: repaintHistory?.length ? repaintHistory : undefined,
        };
      },
    },
    {
      name: "get_edit_recipe",
      effect: "read",
      description:
        "The edit a file was saved with: the crop, text, stickers, frame, LUT and margins, as a recipe to change and " +
        "hand back to edit_asset. For files saved with Save As, Save as New Version, Save All or Split, and by edit_asset, " +
        "add_text, crop_assets and apply_frame. asset_id is the saved file's, not its original's. Returns sources (the photo it " +
        "was made from, then the pictures made of that its edit can be on, an AI repaint or the edit saved as a new version: " +
        "sid, its name in the recipe; asset_id; via: 'repaint', 'flatten' for a new version, null for the photo itself; " +
        "in_use: whether the edit is on it; missing: its file can't be read now; changed: it is another file than was edited), " +
        "recipe, read_only (null, or the reason and where in the recipe it is, for one this app or this computer can't " +
        "draw: don't hand that back), output_changed (another program has changed the file since, so the recipe is not " +
        "all that is in it) and slice (which panel of a split photo it is, or null; the recipe is of the whole " +
        "picture). A text with bind says what the photo's data does (its camera, lens, date); bind.resolved is what that " +
        "was. A picture put on the photo or beside it may have a crop, a LUT and round corners of its own, in the fields the " +
        "photo has them in (geometry, adjustments, style.radius). A layer may be in a group's children, on the photo or beside " +
        "it. With no recipe, recipe is null and note says why.",
      inputSchema: {
        type: "object",
        properties: { asset_id: { type: "string", description: "The saved file's" } },
        required: ["asset_id"],
      },
      async handler(args) {
        requireCatalog();
        const assetId = String(args.asset_id);
        const answer = await deps.getEditRecipe(assetId);
        if (!answer) {
          await commands.assetDetail({ assetId }); // of an id that is no asset's, an error
          return {
            asset_id: assetId, sources: [], recipe: null, read_only: null, output_changed: false, slice: null,
            note: "This file has no edit stored: it is a photo as it was imported, a collage or an AI repaint, or it was saved before edits were stored, or as a file that can't have one.",
          };
        }
        const { recipe, sources, output } = answer;
        const readOnly = answer.readOnly ?? readRecipe(recipe, { capabilities: deps.capabilities() }).readOnly;
        // Which is used, and how each was made, is not known of a document that can't be read.
        const { doc } = answer;
        return {
          asset_id: assetId,
          sources: Object.entries(sources).map(([sid, { assetId: id, state, changed }]) => ({
            sid,
            asset_id: id ?? recipe?.doc?.sources?.[sid]?.assetId ?? null,
            via: doc && viaOf(doc, sid),
            in_use: doc && sid === sourceIdOf(doc),
            missing: state !== "present",
            changed,
          })),
          // With what each text bound to the photo's data said, for edit_asset to tell words
          // that were changed (../boundWords.js).
          recipe: readOnly ? recipe : { ...recipe, doc: withKnownWords(recipe.doc) },
          read_only: readOnly && { reason: `${readOnlyKind(readOnly)} (${readOnly.code})`, at: readOnly.at },
          output_changed: output.changed,
          slice: recipe?.file?.slice ?? null,
        };
      },
    },
    {
      name: "view_assets",
      effect: "read",
      description:
        `Return small preview images (max ${VIEW_MAX_ASSETS} per call) so you can visually inspect photos — ` +
        "use after search_assets to judge content, pick the best shots, or confirm which photo the user means.",
      inputSchema: {
        type: "object",
        properties: {
          asset_ids: { type: "array", items: { type: "string" }, description: `Asset ids to view, max ${VIEW_MAX_ASSETS}` },
        },
        required: ["asset_ids"],
      },
      async handler(args, { content }) {
        requireCatalog();
        const ids = (args.asset_ids || []).slice(0, VIEW_MAX_ASSETS);
        const skipped = (args.asset_ids || []).length - ids.length;
        const deadline = Date.now() + VIEW_TIME_BUDGET_MS;
        for (const assetId of ids) {
          if (Date.now() > deadline) {
            content.push({ type: "text", text: "(time budget exhausted — remaining ids skipped)" });
            break;
          }
          const { preview, previewHd } = await resolvePreviewPaths(assetId);
          const source = preview || previewHd;
          if (!source || !fs.existsSync(source)) {
            content.push({ type: "text", text: `${assetId}: no preview available (previews may still be generating)` });
            continue;
          }
          const buffer = await sharp(source, { limitInputPixels: false })
            .resize(VIEW_EDGE_PX, VIEW_EDGE_PX, { fit: "inside", withoutEnlargement: true })
            .jpeg({ quality: 70 })
            .toBuffer();
          content.push({ type: "text", text: `asset ${assetId}:` });
          content.push({ type: "image", data: buffer.toString("base64"), mimeType: "image/jpeg" });
        }
        if (skipped > 0) content.push({ type: "text", text: `(${skipped} more ids skipped — max ${VIEW_MAX_ASSETS} per call)` });
        return null; // content already assembled
      },
    },
    {
      name: "list_tags",
      effect: "read",
      description:
        "The catalog's tags by tag group, with usage counts, pins and aliases (other spellings that resolve to the tag, " +
        "e.g. the Chinese name of an English tag). Built-in groups: weather, season, time, light, subject, place, event, gear, " +
        "technique, style, color, mood, workflow (workflow is the user's own; AI never fills it); users add custom groups. " +
        "`groups` lists each group with its tags, `ungrouped` the tags in no group, `tags` the same flat. " +
        "Use manage_tags to move, rename, merge, delete or pin tags and to edit groups.",
      inputSchema: {
        type: "object",
        properties: {
          group: { type: "string", description: "Only this group id, or 'ungrouped'" },
          query: { type: "string", description: "Only tags (or aliases) containing this text" },
          limit: { type: "number", description: "Max tags per group, most used first (default all)" },
        },
      },
      async handler(args) {
        requireCatalog();
        const listed = await commands.listTags({ limit: args.limit, query: args.query, group: args.group });
        const flat = [
          ...listed.groups.flatMap((group) => group.tags.map((entry) => ({ ...entry, group_id: group.group_id }))),
          ...listed.ungrouped.map((entry) => ({ ...entry, group_id: null })),
        ];
        return { count: flat.length, groups: listed.groups, ungrouped: listed.ungrouped, tags: flat };
      },
    },
    {
      name: "browse_map",
      effect: "read",
      description:
        "Photo locations for map-style queries: returns {asset_id, latitude, longitude, precision, source} points. " +
        "Scope with the same free-text query as search_assets, and/or a collection. min_precision hides coarse " +
        "AI-guessed locations (default locality). To filter full asset records by area instead, use " +
        "search_assets with the geo filter.",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", description: "Free-text scope, same as search_assets query" },
          collection_id: { type: "string" },
          include_descendants: { type: "boolean", description: "With collection_id: the collections under it too" },
          min_precision: { type: "string", enum: ["exact", "locality", "admin1", "country"], description: "Default locality" },
          limit: { type: "number", description: "Default 5000" },
        },
      },
      async handler(args) {
        requireCatalog();
        const points = await commands.browseMapPoints({
          collectionId: args.collection_id,
          includeDescendants: args.include_descendants === true,
          search: args.query,
          minPrecision: args.min_precision,
          limit: args.limit || 5000,
        });
        return { count: points.length, points };
      },
    },
    {
      name: "get_library_stats",
      effect: "read",
      description:
        "The library's statistics, as the app's Statistics page shows them: overview (photos, videos, audio, capture span, " +
        "picks and rejects, countries and cities, bytes), gear (cameras and lenses with counts), exposure (focal length, " +
        "aperture, shutter and ISO histograms), orientation, formats, culling (ratings and flags), places, rhythm (photos " +
        "per capture day, per hour) and storage. One call answers 'which lens do I use most', 'how many keepers this year', " +
        "'where did I shoot'. Narrow it with filters (the conditions search_assets takes) and/or a folder; `sections` keeps " +
        "the answer short. Read-only.",
      inputSchema: {
        type: "object",
        properties: {
          filters: {
            type: "object",
            description: "Conditions, AND-combined, with the same names and meanings as search_assets: camera, lens, date_from, date_to, " +
              "date_within_days, rating_min, rating_max, flag, tag, tag_group, person_id, pets, country, city, asset_type, extension, has_raw, " +
              "collection_id (+ include_descendants), exclude, any_of and the rest. Free-text query, status and geo are search_assets' alone.",
          },
          folder: { type: "string", description: "Only photos in this folder on disk (a maintain_library list_folders path) and the folders under it" },
          folder_descendants: { type: "boolean", description: "With folder: false for the photos right in it only. Default true." },
          sections: {
            type: "array",
            items: { type: "string", enum: STATS_SECTIONS },
            description: "Only these parts of the answer; default all. rhythm lists every capture day, so leave it out unless needed.",
          },
        },
      },
      async handler(args) {
        requireCatalog();
        const given = args.filters && typeof args.filters === "object" ? args.filters : {};
        const searchOnly = ["query", "status", "geo", "similar_to", "semantic"].filter((key) => given[key] !== undefined);
        if (searchOnly.length) {
          throw new Error(`filters: ${searchOnly.join(", ")} cannot narrow statistics (the Statistics page counts by conditions alone); use search_assets for those.`);
        }
        const filters = facetFiltersFrom(given);
        if (args.folder) {
          filters.in_folder = String(args.folder);
          filters.in_folder_descendants = args.folder_descendants !== false;
        }
        const stats = await commands.catalogStats({ filters });
        const wanted = (args.sections || []).filter((name) => STATS_SECTIONS.includes(name));
        if (!wanted.length) return stats;
        return Object.fromEntries(wanted.filter((name) => name in (stats || {})).map((name) => [name, stats[name]]));
      },
    },
    {
      name: "find_by_list",
      effect: "read",
      description:
        "Look up a client's list of picks (file numbers like 1723, or file names) the way the app's search box does: each " +
        "keyword is matched on its own against file names (the photo's, or its paired RAW's), case-insensitively. Without an " +
        "extension it may be any part of the name; with one (IMG_1234.jpg) it is the whole name, whatever type the photo's " +
        "file is; with its folder too (/CARD/A/IMG_1234.jpg) it is that file. The answer says per keyword how many photos it found. `not_found` are the keywords no photo holds (typos, or photos " +
        "not in the library), `several` those naming more than one photo, `too_broad` those matching more than `limit` " +
        "photos (left out of asset_ids). `asset_ids` are the photos found, each once, in the list's order: pass them to " +
        "manage_collections add_items, update_assets or show_in_app. Split the client's message into its numbers yourself. " +
        "Where to look: the whole library (default), a status, a collection (manual or smart) or a folder on disk.",
      inputSchema: {
        type: "object",
        properties: {
          keywords: { type: "array", items: { type: "string" }, description: `File numbers or names, up to ${FIND_KEYWORD_MAX}` },
          status: { type: "string", enum: ["all", "rated", "recent", "missing"], description: "Look only among these photos; default all" },
          collection_id: { type: "string", description: "Look only in this collection (manual or smart)" },
          include_descendants: { type: "boolean", description: "With a manual collection_id: the collections under it too" },
          folder: { type: "string", description: "Look only in this folder on disk (a maintain_library list_folders path) and the folders under it" },
          folder_descendants: { type: "boolean", description: "With folder: false for the photos right in it only. Default true." },
        },
        required: ["keywords"],
      },
      async handler(args) {
        requireCatalog();
        const keywords = (Array.isArray(args.keywords) ? args.keywords : [args.keywords])
          .map((k) => String(k ?? "").trim()).filter(Boolean);
        if (!keywords.length) throw new Error("keywords is empty.");
        if (keywords.length > FIND_KEYWORD_MAX) throw new Error(`At most ${FIND_KEYWORD_MAX} keywords per call (got ${keywords.length}).`);
        if (args.collection_id && args.folder) throw new Error("Pass collection_id or folder, not both.");
        const place = { keywords };
        if (args.collection_id) {
          const id = String(args.collection_id);
          const collection = (await commands.listCollections()).find((c) => c.collection_id === id);
          if (!collection) throw new Error(`No collection ${id}.`);
          // A smart collection has no members: its saved filter is the place.
          if (collection.kind === "smart") {
            if (!collection.rules) throw new Error("This smart collection's rules cannot be read by this version of AfterFrame.");
            place.base = collection.rules;
          } else {
            place.collectionId = id;
            place.includeDescendants = args.include_descendants === true;
          }
        } else if (args.folder) {
          place.base = { status: "all", filters: { in_folder: String(args.folder), in_folder_descendants: args.folder_descendants !== false } };
        } else {
          place.status = args.status || "all";
        }
        const result = await commands.findByKeywords(place);
        const limit = result?.limit || 50;
        const entries = result?.keywords || [];
        const notFound = [], several = [], tooBroad = [];
        const assetIds = [];
        const seen = new Set();
        for (const entry of entries) {
          if (!entry.count) { notFound.push(entry.keyword); continue; }
          if (entry.count > limit) { tooBroad.push(entry.keyword); continue; }
          if (entry.count > 1) several.push(entry.keyword);
          for (const match of entry.matches || []) {
            if (seen.has(match.asset_id)) continue;
            seen.add(match.asset_id);
            assetIds.push(match.asset_id);
          }
        }
        return {
          keywords: entries.length,
          found: entries.length - notFound.length - tooBroad.length,
          limit,
          asset_ids: assetIds,
          not_found: notFound,
          several: several.length ? several : undefined,
          too_broad: tooBroad.length ? tooBroad : undefined,
          results: entries,
        };
      },
    },
  ];
};
