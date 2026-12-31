// The MCP tool set, by domain. Each file exports (ctx) => tools[], a tool
// being { name, effect, description, inputSchema, async handler(args, { content }) }:
// the handler returns the JSON result (null when it filled `content` itself,
// as view_assets does with images). toolSchemas.test.js scans these files
// as text — keep the shape: `name:` on its own line, `inputSchema:` with a
// `properties: {` block, then `async handler(`.
//
// ctx (built in server.js):
//   deps                 assembled in server.js from the host (../host.js): the
//                        agent bridge (revealAssetsInApp, askRenderer,
//                        requireWindow, getCurrentSelection,
//                        broadcastCatalogChanged), task starters, the watcher, annotation / save-file apis,
//                        the media:// transcoder (transcodeToJpeg) and the folders it may
//                        read (addAllowedMediaDir), a stored recipe
//                        (getEditRecipe) and what this computer can draw (capabilities)
//   commands             sidecar verb layer
//   getCatalogState      catalog.state
//   port                 the server's port, for thumbnail URLs
//   sharp                image library (view_assets)
//   startImportTask, formatJobStatus, registerRoots
//   requireCatalog()     the open catalog's path, or throws
//   derivedOutputDir()   <catalog>/derived, created — where derived versions go
//   rememberPreview / forgetPreview / resolvePreviewPaths / withRawHdPreviews
//                        the preview-path cache behind /assets/{id}
//   editSourceFor(detail) the file an edit reads an asset's pixels from, and
//                        which: { path, source, error? } (../../rawEditSource.js), with
//                        `version`: which one of the asset's own file that is of; with
//                        { neutral: true } a RAW's neutral render, and `neutral`
//   readGivenRecipe(value) what an agent hands in as a recipe, checked (../givenRecipe.js)

const { loadMcpToolGroups } = require("../../features");

// The host's groups, then the feature modules' (features/<id>/manifest.mjs
// `contributes.mcpTools`; today repaint_asset).
const GROUPS = [
  require("./browse"),
  require("./app"),
  require("./assets"),
  require("./library"),
  require("./jobs"),
  require("./people"),
  require("./visual"),
  require("./render"),
  ...loadMcpToolGroups(),
];

function createTools(ctx) {
  const tools = GROUPS.flatMap((group) => group(ctx));
  const names = new Set();
  for (const { name } of tools) {
    if (names.has(name)) throw new Error(`MCP tool defined twice: ${name}`);
    names.add(name);
  }
  return tools;
}

const english = require("../../../src/i18n/locales/en/mcp.json");
const chinese = require("../../../src/i18n/locales/zh-CN/mcp.json");

// Classify the whole tool, including optional modes. "read" never changes
// user state, "add" only creates new outputs. "modify" includes replacing
// a selection, changing a running job or deleting data. Treat an unknown
// effect conservatively. These are client hints only, never permissions.
function describeTool({ name, effect, description, inputSchema }, locale) {
  const titles = locale === "zh-CN" ? chinese : english;
  const title = Object.hasOwn(titles, name) ? titles[name] : name;
  return {
    name, title, description, inputSchema,
    annotations: {
      title, // Clients predating MCP 2025-06-18 read the title here.
      readOnlyHint: effect === "read",
      destructiveHint: effect !== "read" && effect !== "add",
    },
  };
}

module.exports = { createTools, describeTool };
