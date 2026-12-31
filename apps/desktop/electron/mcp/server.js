// Embedded MCP server — lets external AI agents (Claude Code, etc.) control
// AfterFrame while it runs. Speaks MCP streamable-HTTP (JSON-RPC over POST)
// on 127.0.0.1 only, plus a /assets/{id} endpoint that serves preview bytes
// so agents and chat UIs can actually see the images instead of file paths.
// Design doc: docs/agent-native-mcp.md. The tools themselves live in
// ./tools/*.js, one file per domain; this file is the transport, the
// preview-path cache behind /assets/{id}, and the assembly.

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { requireCatalogPath } = require("../ipc/guard");
const { createTools, describeTool } = require("./tools");
const { createRawEditSource } = require("../rawEditSource");
const { capabilitiesHere } = require("../capabilities");
const { personalLogosIn } = require("../ipc/frameTemplates");
const { createGivenRecipe } = require("./givenRecipe");
const { mimeForExport } = require("../../shared/formats.mjs");

const DEFAULT_PORT = 41706;
// The app's version (package.json; app.getVersion() reads the same field).
const SERVER_INFO = { name: "afterframe", version: require("../../package.json").version };

// Injected into every connecting agent's context via the initialize response —
// the crash course in AfterFrame's domain model that tool descriptions alone
// can't carry.
const SERVER_INSTRUCTIONS = `AfterFrame is a desktop photo library the user is running right now. You are operating on their real catalog.

Domain model:
- ASSET: one photo, video or audio file (an export/processed file, optionally paired with its RAW source file). Identified by asset_id; asset_type identifies the media type.
- RESOURCE SET (version stack): a family of versions of the same photo — original, crops, text overlays, AI repaints. crop_assets/add_text add versions. No tool here writes over an original file; the user can, with Overwrite in the app's editor, and the photo then keeps its asset_id with the new pixels.
- COLLECTION: an album the user arranges in the app. A manual collection holds the photos added to it (collections nest, any depth); a SMART collection is a saved filter (the same conditions search_assets takes) that fills itself and stays current; create and edit both with manage_collections. Photos cannot be added to a smart collection by hand. The app calls these Collections; older versions called the manual ones folders.
- FOLDER: a directory on disk the library's photos are in, a read-only mirror of the disk (maintain_library list_folders). The app never renames, moves or deletes a folder; the user can move photos' files from one folder to another with Move Files To… in the app. search_assets folder filters by one. A collection never follows a folder.
- PERSON: a face group produced by the offline face recognizer (list_people). person_id filters search_assets; update_person renames/merges/hides groups.
- TAG: a short label on a photo, written by hand or by AI annotation. Every tag belongs to one TAG GROUP (weather, time, subject, place, gear, mood, … or a custom group) or is ungrouped; a tag may have aliases (its Chinese or English spelling, a merged-away name) that resolve to it. list_tags shows them by group; update_assets adds/removes tags on photos; manage_tags moves, renames, merges, deletes and pins tags and edits groups; search_assets filters by tag (tag_match: any | all | by_group) and by tag_group.
- LOCATION: one effective location per asset, priority manual > EXIF GPS > AI-resolved place guess. browse_map lists points; search_assets geo filters by area; set_asset_location pins manually.
- JOB: long-running background work (import / annotation / previews / people indexing). Jobs appear in the app's JobDock where the user can watch, pause and cancel them.

Working style:
- "These photos" / "this one" → call get_selection (the user's live selection in the app window).
- Creative output (collages, frames/EXIF watermarks, text/sticker composites) → render_collage / apply_frame / edit_asset render with the app's own pipeline, and so does add_text. All of them need the app's window open: without one they are refused before anything is read or written; ask the user to open it. Check get_editor_capabilities for valid template/font ids first. Results land in the catalog like any user export. show_in_app with view "editor"/"collage" hands unfinished work to the user.
- An edit AfterFrame saved can be changed later, also one the user made: get_edit_recipe on the saved file reads it, edit_asset with that recipe, changed, and the same asset_id draws it again on the original, or on the AI repaint or new version of it that the edit is on (rebased: true). "Another crop", "fix the caption", "without the sticker" on a finished picture → that, not a second edit over the first. apply_frame on such a file replaces its frame. get_asset edit_source says whether a file is one, and of which photo.
- For a single text block, use add_text. Its size is a fraction of the photo's height (edit_asset uses width), and stroke_width is in pixels.
- To find photos the way the app's own search box does, give search_assets semantic a natural sentence in Chinese or English: conditions in it are understood, words are looked up, and with the optional local picture model what the photos show is compared too. Results are approximate.
- Locating photos by known words → search_assets query matches names, places, tags, captions, OCR text, file names and cameras. If results are ambiguous, view_assets and look. Annotation coverage determines text-search quality — annotate_assets fills it.
- A client's list of picks (file numbers) → find_by_list, which says per number what it found and which ones match nothing. Questions about the library as a whole (which lens, how many keepers, where, when) → get_library_stats, not paging through search_assets.
- After finding or producing images for the user, prefer show_in_app over describing them: the app window is the best viewer. Use view_assets when YOU need to see them.
- Destructive-ish operations: crops, renders and exports write new files and leave the original as it is. delete_assets removes catalog records and leaves the original files on disk, but files AfterFrame made inside the catalog (edits, collages, frames) go to the Trash with them — still, confirm with the user before deleting unless they explicitly asked. Ratings/tags/collections are cheap to write and easy for the user to revert.
- Long jobs return a job_id immediately — poll get_job_status rather than blocking, and tell the user the job is visible in the app.

Paths: thumbnail_url fields are localhost HTTP URLs servable only on this machine.`;
const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_BODY_BYTES = 2 * 1024 * 1024; // JSON-RPC requests are tiny; cap abuse
// RAW HD previews made per sidecar call when a tool needs them. Each call has
// the resident's 30 s timeout; a few at a time finish inside it.
const HD_ENSURE_CHUNK = 8;

// asset_id -> { preview, previewHd } absolute paths, filled by search results
// so /assets/{id} usually serves without spawning the sidecar again.
//
// MUST be cleared on every catalog switch: asset_id is a stable hash of
// fingerprint + path (metadata.py stable_asset_id), so the same photo carries
// the same id in two different catalogs — a stale entry would serve the OTHER
// library's preview file. main.js calls clearPreviewCache() from
// switchCatalogTo; keep it in the returned API.
const previewPathCache = new Map();

function rememberPreview(assetId, preview, previewHd) {
  if (!assetId) return;
  const prior = previewPathCache.get(assetId) || {};
  previewPathCache.set(assetId, {
    preview: preview || prior.preview || null,
    previewHd: previewHd || prior.previewHd || null,
  });
}

function jsonRpcResult(id, result) {
  return { jsonrpc: "2.0", id, result };
}

function jsonRpcError(id, code, message) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function contentTypeFor(filePath) {
  return mimeForExport(filePath);
}

// host: the main-process host (../host.js). The tools read what they need
// through ctx.deps, assembled here, so no tool file depends on the host's shape.
// name: what agent clients call this server in their config. The packaged app
// and a dev build register under different names (main.js), the same way they
// listen on different ports, so adding one never overwrites the other.
function createMcpServer(host, { port = DEFAULT_PORT, name = "afterframe" } = {}) {
  const { catalog, commands, tasks, registerRoots, sharp, agentBridge, services } = host;
  const getCatalogState = catalog.state;
  const { formatJobStatus } = tasks;
  // Through the import pipeline (../pipeline.js): behind an import already
  // running, an agent's waits its turn instead of being turned away.
  const startImportTask = (options) => services.pipeline.startImport(options);
  const capabilities = () => capabilitiesHere(host.platform, host.nativeBin);
  const deps = {
    // The agent ↔ app window bridge.
    revealAssetsInApp: agentBridge.revealAssetsInApp,
    getCurrentSelection: agentBridge.getCurrentSelection,
    broadcastCatalogChanged: agentBridge.broadcastCatalogChanged,
    askRenderer: agentBridge.askRenderer,
    requireWindow: agentBridge.requireWindow,
    // Background-task starters.
    startAiRepaintTask: tasks.startAiRepaintTask,
    activeRepaintProvider: tasks.activeRepaintProvider,
    listActiveJobsFormatted: tasks.listActiveJobsFormatted,
    resumeJob: tasks.resumeJob,
    startVisualTask: tasks.startVisualTask,
    // Remove from Library sends the files AfterFrame made to the Trash (../derivedFiles.js).
    trashItem: (file) => host.shell.trashItem(file),
    // What other modules registered (host.services). The server is created
    // last, after all of them; they are still read at call time.
    startAnnotationTask: (...args) => services.annotation.startAnnotationTask(...args),
    processAndSave: (...args) => services.saveFile.processAndSave(...args),
    prepareEditRecipe: async (request) => services.editRecipes.prepareEditRecipe(request),
    getEditRecipe: async (assetId) => services.editRecipes.getEditRecipe(assetId),
    // What this computer can draw, as the renderer has it (main.js app:capabilities).
    capabilities,
    // The JPEG media:// shows for a HEIF / PSD / TIFF, which crop_assets cuts
    // from when sharp can't read the original (./saveGeometry.js).
    transcodeToJpeg: host.transcodeToJpeg,
    // A folder media:// may read originals from, from now on (../media/allowlist.js).
    addAllowedMediaDir: host.media?.addAllowedMediaDir,
    startPeopleIndex: (options) => services.people?.startPeopleIndex(options),
    watcher: services.watcher,
  };

  const requireCatalog = () => requireCatalogPath(getCatalogState);

  const readGivenRecipe = createGivenRecipe({
    catalogPath: requireCatalog,
    capabilities,
    isAllowed: (file) => host.media.isAllowedMediaPathLoaded(file),
    personalLogos: () => personalLogosIn(host.getUserDataPath()),
    luts: () => services.luts ?? null,
  });

  async function resolvePreviewPaths(assetId) {
    const cached = previewPathCache.get(assetId);
    if (cached && (cached.preview || cached.previewHd)) return cached;
    let detail;
    try {
      detail = await commands.assetDetail({ assetId });
    } catch (error) {
      // Unknown asset id is a lookup miss (→ 404 at the endpoint), not a
      // server fault — anything else propagates.
      if (!/unknown export asset/i.test(error.message)) throw error;
      return { preview: null, previewHd: null };
    }
    rememberPreview(assetId, detail?.image_preview_path, detail?.image_preview_hd_path);
    return previewPathCache.get(assetId) || { preview: null, previewHd: null };
  }

  // A RAW's HD preview is made on demand (not at import), so asking for HD
  // makes it first rather than answering with the 512px thumbnail.
  async function resolveHdPreviewPaths(assetId) {
    const paths = await resolvePreviewPaths(assetId);
    if (paths.previewHd) return paths;
    const detail = await commands.assetDetail({ assetId }).catch(() => null);
    if (detail?.asset_type !== "raw" || !detail.image_path) return paths;
    await commands.ensureHdPreviews([detail.image_path]).catch(() => null);
    previewPathCache.delete(assetId);
    return resolvePreviewPaths(assetId);
  }

  // Tools that draw from the preview (render_collage) need a RAW's HD one, or
  // its cells are upscaled from the 512px thumbnail; it isn't made at import.
  // Makes the missing ones, then reads those assets again. `details[i]` is
  // ids[i]'s; the result keeps that order.
  async function withRawHdPreviews(ids, details) {
    const missing = [];
    details.forEach((detail, i) => {
      if (detail?.asset_type === "raw" && detail.image_path && !detail.image_preview_hd_path) missing.push(i);
    });
    if (!missing.length) return details;
    for (let start = 0; start < missing.length; start += HD_ENSURE_CHUNK) {
      const paths = missing.slice(start, start + HD_ENSURE_CHUNK).map((i) => details[i].image_path);
      // A failure leaves those cells on the thumbnail rather than failing the render.
      await commands.ensureHdPreviews(paths).catch(() => null);
    }
    const next = [...details];
    for (const i of missing) {
      previewPathCache.delete(ids[i]);
      const fresh = await commands.assetDetail({ assetId: ids[i] }).catch(() => null);
      if (fresh?.image_path) next[i] = fresh;
    }
    return next;
  }

  // Derived versions (crops, text, collages, frames) go in the catalog's own
  // folder — never next to the source, which would litter the user's folders.
  function derivedOutputDir() {
    const dir = path.join(requireCatalog(), "derived");
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  // The file an agent's edit reads an asset's pixels from: for a RAW, the picture
  // the editor edits (../rawEditSource.js), its HD preview made first where missing.
  const rawSource = createRawEditSource({ commands, getUserDataPath: host.getUserDataPath, addAllowedMediaDir: host.media?.addAllowedMediaDir });
  // `version`: which one of the asset's own file it is, asked before that is read. What is
  // written over the file meanwhile is another photo than the edit is of (its recipe).
  // `neutral`: of a RAW, the render a LUT is for, never the camera's own picture; only for an
  // edit that was made on it (docs/lut-plan.md).
  const editSourceFor = async (detail, { neutral = false } = {}) => {
    const version = (await host.heldOriginals?.versionOf(detail?.image_path)) ?? null;
    if (neutral && detail?.asset_type === "raw") {
      const render = await rawSource.rawEditSource({ path: detail.image_path, hdPath: detail.image_preview_hd_path, neutral: true });
      if (!render?.full) throw new Error(`${detail.image_path}: the RAW could not be rendered for its LUT (${render?.error ?? "its file is not on disk"})`);
      return { path: render.path, source: "full-render", neutral: true, version };
    }
    const edit = await rawSource.editSourceFor(detail, {
      withHd: async (raw) => (await withRawHdPreviews([raw.asset_id], [raw]))[0],
    });
    return { ...edit, version };
  };

  // ---- Tool definitions: ./tools/*.js ---------------------------------------

  const tools = createTools({
    deps, commands, getCatalogState, port, sharp,
    startImportTask, formatJobStatus, registerRoots,
    requireCatalog, derivedOutputDir,
    rememberPreview, forgetPreview: (assetId) => previewPathCache.delete(assetId),
    resolvePreviewPaths, withRawHdPreviews, editSourceFor, readGivenRecipe,
  });

  const toolsByName = new Map(tools.map((tool) => [tool.name, tool]));

  // ---- JSON-RPC dispatch ---------------------------------------------------

  async function handleRpc(message) {
    const { id, method, params } = message;
    const isNotification = id === undefined || id === null;

    if (method === "initialize") {
      const requested = params?.protocolVersion;
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
        ? requested
        : SUPPORTED_PROTOCOL_VERSIONS[0];
      return jsonRpcResult(id, {
        protocolVersion,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
        instructions: SERVER_INSTRUCTIONS,
      });
    }
    if (isNotification) return null; // notifications/initialized etc. — ack with 202
    if (method === "ping") return jsonRpcResult(id, {});
    if (method === "tools/list") {
      const locale = host.locale?.current?.();
      return jsonRpcResult(id, { tools: tools.map((tool) => describeTool(tool, locale)) });
    }
    if (method === "tools/call") {
      const tool = toolsByName.get(params?.name);
      if (!tool) return jsonRpcError(id, -32602, `Unknown tool: ${params?.name}`);
      const content = [];
      try {
        const result = await tool.handler(params?.arguments || {}, { content });
        if (result !== null && result !== undefined) {
          content.push({ type: "text", text: JSON.stringify(result, null, 2) });
        }
        return jsonRpcResult(id, { content, isError: false });
      } catch (error) {
        console.error(`[mcp] tool ${params?.name} failed:`, error);
        return jsonRpcResult(id, {
          content: [{ type: "text", text: `Error: ${error.message}` }],
          isError: true,
        });
      }
    }
    return jsonRpcError(id, -32601, `Method not found: ${method}`);
  }

  // ---- HTTP server ---------------------------------------------------------

  async function serveAsset(req, res, url) {
    const assetId = decodeURIComponent(url.pathname.slice("/assets/".length));
    if (!assetId) {
      res.writeHead(400).end("missing asset id");
      return;
    }
    try {
      requireCatalog();
      const wantHd = url.searchParams.get("kind") === "hd";
      const { preview, previewHd } = wantHd
        ? await resolveHdPreviewPaths(assetId)
        : await resolvePreviewPaths(assetId);
      const filePath = (wantHd ? previewHd || preview : preview || previewHd);
      if (!filePath || !fs.existsSync(filePath)) {
        res.writeHead(404).end("no preview for asset");
        return;
      }
      const bytes = await fs.promises.readFile(filePath);
      res.writeHead(200, {
        "Content-Type": contentTypeFor(filePath),
        "Content-Length": bytes.length,
        "Cache-Control": "no-cache",
      });
      res.end(bytes);
    } catch (error) {
      res.writeHead(500).end(String(error.message || error));
    }
  }

  const server = http.createServer(async (req, res) => {
    // DNS-rebinding guards: this server is for local agents, never for web
    // pages. Origin catches browser fetches; Host catches rebound domains
    // pointing at 127.0.0.1 (no token by explicit user decision — local only).
    const origin = req.headers.origin;
    if (origin && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
      res.writeHead(403).end("forbidden origin");
      return;
    }
    const host = String(req.headers.host || "");
    if (host && !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) {
      res.writeHead(403).end("forbidden host");
      return;
    }
    const url = new URL(req.url, `http://127.0.0.1:${port}`);

    if (url.pathname.startsWith("/assets/") && req.method === "GET") {
      await serveAsset(req, res, url);
      return;
    }

    if (url.pathname === "/mcp") {
      if (req.method !== "POST") {
        res.writeHead(405, { Allow: "POST" }).end();
        return;
      }
      const chunks = [];
      let received = 0;
      for await (const chunk of req) {
        received += chunk.length;
        if (received > MAX_BODY_BYTES) {
          res.writeHead(413).end("payload too large");
          return;
        }
        chunks.push(chunk);
      }
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf-8"));
      } catch {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify(jsonRpcError(null, -32700, "Parse error")));
        return;
      }
      const messages = Array.isArray(body) ? body : [body];
      const responses = (await Promise.all(messages.map((m) => handleRpc(m)))).filter(Boolean);
      if (!responses.length) {
        res.writeHead(202).end();
        return;
      }
      const payload = Array.isArray(body) ? responses : responses[0];
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(payload));
      return;
    }

    res.writeHead(404).end("not found");
  });

  // Settings → Integrations shows this, so a swallowed start failure is still
  // visible to the user instead of only in the log.
  let status = "starting";
  let lastError = null;

  function start() {
    return new Promise((resolve) => {
      server.once("error", (error) => {
        // Most likely EADDRINUSE from a second app instance — log and carry on,
        // the app itself must not be affected by MCP server failures.
        console.error("[mcp] server failed to start:", error.message);
        status = error.code === "EADDRINUSE" ? "port_in_use" : "error";
        lastError = error.message;
        resolve(null);
      });
      server.listen(port, "127.0.0.1", () => {
        console.log(`[mcp] AfterFrame MCP server listening on http://127.0.0.1:${port}/mcp`);
        status = "running";
        resolve(server);
      });
    });
  }

  function getStatus() {
    return { status, port, name, url: `http://127.0.0.1:${port}/mcp`, toolCount: tools.length, error: lastError };
  }

  return { start, getStatus, server, port, clearPreviewCache: () => previewPathCache.clear() };
}

module.exports = { createMcpServer };
