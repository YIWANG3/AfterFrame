// The app window: what the user has selected, and showing them things.
// Shape and ctx: see tools/index.js.
const { loadManifests } = require("../../features");
const { whyOf } = require("../editAgain");

// The library views show_in_app can switch to: the host's, then the feature
// modules' (manifest `contributes.sidebarView.id`; App.jsx opens them by the
// same id).
const CORE_VIEWS = ["gallery", "editor", "collage", "people"];
const FEATURE_VIEWS = loadManifests().flatMap((manifest) => (manifest.contributes?.sidebarView ? [manifest.contributes.sidebarView.id] : []));

// App.jsx says in a word what the editor opened and why not another thing (openEditor).
const NOT_OPENED = {
  notFound: "there is no such photo in the library",
  notAPhoto: "it is no photo: the editor doesn't open videos and audio",
  fileMissing: "its file is not on the disk",
  changedSince: "its file changed since the user began to edit it in the editor that is open, which keeps that edit",
  superseded: "another photo was opened, or the user went elsewhere, before it was ready",
};
function openedInEditor(answer) {
  // `via`: of which picture made of the original that is so (openRecipe.js).
  const { via, ...said } = answer;
  const { opened, reason } = said;
  if (!reason) return said;
  return {
    ...said,
    reason: opened
      ? `The saved file is open, not its original with the edit on it: ${whyOf(reason, via)}.`
      : `Nothing was opened: ${NOT_OPENED[reason] ?? whyOf(reason, via)}.`,
  };
}

module.exports = (ctx) => {
  const { deps, requireCatalog } = ctx;
  return [
    {
      name: "show_in_app",
      effect: "modify",
      description:
        "Show something to the USER in the AfterFrame window (brings it to front). Default view 'gallery' " +
        "selects the given assets and scrolls to them — prefer this over describing images. Other views hand " +
        "the baton to the user: 'editor' opens the first asset in the image editor, 'collage' opens the collage " +
        "composer with the assets, 'people' / 'stickers' switch to those library views (no asset_ids needed). " +
        "'editor' on a file that was saved with its edit opens its original with that edit on it, to go on with, as in " +
        "the app. The answer says what was opened: opened ('editor', or null for nothing), editing ('original', or " +
        "'file' for the picture as it is) and reason, why it is not the original, or null.",
      inputSchema: {
        type: "object",
        properties: {
          asset_ids: { type: "array", items: { type: "string" }, description: "Asset ids (required for gallery/editor/collage)" },
          view: { type: "string", enum: [...CORE_VIEWS, ...FEATURE_VIEWS], description: "Default gallery" },
        },
      },
      async handler(args) {
        requireCatalog();
        const ids = (args.asset_ids || []).map(String).filter(Boolean);
        const view = args.view || "gallery";
        if (view === "gallery") {
          if (!deps.revealAssetsInApp) throw new Error("App window bridge unavailable.");
          if (!ids.length) throw new Error("asset_ids is empty.");
          return await deps.revealAssetsInApp(ids);
        }
        if (!deps.askRenderer) throw new Error("App window bridge unavailable.");
        // Views resolve assets from the gallery's current item map — reveal
        // first so the items are guaranteed loaded (and the window is front).
        if (ids.length && deps.revealAssetsInApp) await deps.revealAssetsInApp(ids);
        const answer = await deps.askRenderer("open_view", { view, assetIds: ids }, { timeoutMs: 15_000 });
        return view === "editor" ? openedInEditor(answer) : answer;
      },
    },
    {
      name: "get_selection",
      effect: "read",
      description:
        "What the user currently has selected in the AfterFrame window. Call this when the user says " +
        "\"these photos\", \"this one\", \"my selection\" etc. Returns asset ids plus names/paths; " +
        "use view_assets on the ids to see them.",
      inputSchema: { type: "object", properties: {} },
      async handler() {
        requireCatalog();
        const selection = deps.getCurrentSelection ? deps.getCurrentSelection() : { assets: [], updatedAt: null };
        return {
          count: selection.assets.length,
          updated_at: selection.updatedAt,
          assets: selection.assets,
          note: selection.assets.length ? undefined : "Nothing is selected in the app right now.",
        };
      },
    },
  ];
};
