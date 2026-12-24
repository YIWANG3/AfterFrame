// The repaint feature's MCP tool (features/repaint/manifest.mjs `mcpTools`):
// shape and ctx as in electron/mcp/tools/index.js, which appends this group
// to its own. `deps.startAiRepaintTask` / `deps.activeRepaintProvider` are the
// host's task starters (electron/tasks.js).

module.exports = (ctx) => {
  const { deps, commands, requireCatalog, editSourceFor } = ctx;

  // A photo of the library: its own file, and the one its pixels are read from. A RAW's is a
  // render of it, as the editor edits it: a provider reads no RAW, and what opens as a picture
  // in one can be a thumbnail 256 px wide.
  async function photoOf(assetId, what) {
    const detail = await commands.assetDetail({ assetId });
    if (!detail?.image_path) throw new Error(`No file path for ${what} ${assetId}.`);
    return { file: detail.image_path, pixels: (await editSourceFor(detail)).path };
  }

  // The answer where a repaint is running already: that one's job, and whose it is, or an agent
  // would take its result for what it asked for.
  function inTheWay({ jobId, status, origin }, assetId) {
    const ofWhich = !origin ? "" : origin.assetId === assetId ? " of this photo"
      : ` of ${origin.path}${origin.assetId ? ` (asset_id ${origin.assetId})` : ""}`;
    return {
      job_id: jobId,
      already_running: true,
      status,
      note: `Nothing was started: one repaint runs at a time, and one${ofWhich} is running already. job_id is that one's: poll get_job_status until it is over, then ask again.`,
    };
  }

  return [
    {
      name: "repaint_asset",
      effect: "add",
      description:
        "AI image generation on a photo (image-to-image) using the provider configured in the app's Settings → AI: " +
        "restyle, repaint, enhance, upscale per the prompt. The result is registered as a new version in the " +
        "original's version stack. Style references (colour matching): pass other catalog photos as " +
        "reference_asset_ids and/or image files as reference_paths — the result takes on their colours and mood " +
        "while keeping the photo's content. A RAW is repainted from the picture the editor edits it from (the first " +
        "time may take seconds while it is rendered), and the result is paired with it, the first of a version stack " +
        "of its own. Long-running: returns a job_id — poll get_job_status, then show_in_app the result. One repaint " +
        "runs at a time: while one does, nothing is started, already_running is true and job_id is that one's, which " +
        "can be of another photo (note says which); ask again once it is over.",
      inputSchema: {
        type: "object",
        properties: {
          asset_id: { type: "string" },
          prompt: { type: "string", description: "What to generate/change, in natural language" },
          model: { type: "string", description: "Provider-specific model id; default uses the provider's default" },
          aspect_ratio: { type: "string", description: "e.g. '4:3', '1:1'; default keeps the source ratio" },
          reference_asset_ids: {
            type: "array", items: { type: "string" },
            description: "Catalog photos to use as style references (their colour palette and mood are matched)",
          },
          reference_paths: {
            type: "array", items: { type: "string" },
            description: "Absolute paths of image files on this machine to use as style references",
          },
        },
        required: ["asset_id", "prompt"],
      },
      async handler(args) {
        requireCatalog();
        if (!deps.startAiRepaintTask || !deps.activeRepaintProvider) throw new Error("Repaint bridge unavailable.");
        // Before a RAW is rendered for it.
        const configured = deps.activeRepaintProvider();
        if (!configured) throw new Error("No AI repaint provider configured. Open Settings → AI to add one.");
        const photo = await photoOf(String(args.asset_id), "asset");
        // Style references: catalog photos resolve to their files; paths pass
        // through as given. The sidecar rejects a file that is not there.
        const referencePaths = [];
        for (const refId of Array.isArray(args.reference_asset_ids) ? args.reference_asset_ids : []) {
          referencePaths.push((await photoOf(String(refId), "reference asset")).pixels);
        }
        for (const refPath of Array.isArray(args.reference_paths) ? args.reference_paths : []) {
          if (refPath) referencePaths.push(String(refPath));
        }
        // Model precedence: explicit arg > the user's pick in the app UI
        // (selectedModels) > sidecar's per-provider default.
        const { provider: active, model: uiModel } = configured;
        const status = await deps.startAiRepaintTask({
          sourcePath: photo.pixels,
          outputBasePath: photo.file,
          originAssetId: String(args.asset_id),
          prompt: String(args.prompt),
          provider: active.id,
          providerType: active.type,
          model: args.model ? String(args.model) : uiModel,
          aspectRatio: args.aspect_ratio || null,
          referencePaths,
        });
        if (status.alreadyRunning) return inTheWay(status, String(args.asset_id));
        deps.broadcastCatalogChanged?.("jobs", { jobId: status.jobId, jobType: "ai_repaint" });
        return {
          job_id: status.jobId,
          already_running: false,
          status: status.status,
          provider: active.name || active.type,
          note: "Generation runs in the background — poll get_job_status. The result lands in the original's version stack.",
        };
      },
    },
  ];
};
