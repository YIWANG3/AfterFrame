// LLM auto-annotation IPC — settings, single-asset trigger, fetch, tag list.
// Provider keys reuse the same token store as AI Repaint (different provider
// namespace) so users only ever have one place to think about keys. The
// "chatgpt" provider type has no key: it runs on the user's ChatGPT plan
// through the account in ../chatgptAccount.js, one per app.

const jobArgv = require("../sidecar/jobArgv");
const { createAnnotationImport, withoutRetiredModels } = require("../annotationImport");
const { annotationRecipient } = require("../../shared/annotationRecipient.mjs");
const { createChatgptAccount } = require("../chatgptAccount");
const { withCatalog, catalogRequired, jobStatusHandler } = require("./guard");
const { PRIORITY } = require("../tasks");
const { activeAnnotationProvider, applyAnnotationProvider } = require("../../shared/annotationProviders.mjs");

function register({
  ipcMain,
  shell,
  getUserDataPath,
  t,
  commands,
  catalog: { state: getCatalogState },
  readCatalogSettings,
  updateCatalogSettings,
  readAppSettings,
  updateAppSettings,
  appSettingsWritten,
  tokens: {
    encryptProviderConfig, decryptToken, getStoredProviderConfigWithMigration,
    providerCredentials, setStoredProviderConfig, deleteStoredProviderConfig,
  },
  launchSidecarJob,
  tasks: { createJob, latestJobStatus, formatJobStatus },
}) {
  const guarded = (fallback, fn) => withCatalog(getCatalogState, fallback, fn);

  const chatgpt = createChatgptAccount({
    shell,
    tokens: { getStoredProviderConfigWithMigration, setStoredProviderConfig, deleteStoredProviderConfig },
    readAppSettings,
    updateAppSettings,
    userDataDir: getUserDataPath(),
    translate: (key) => t()(key),
  });
  // The token keeper's question: is this batch still alive (queued, running
  // or paused)? Without a catalog no batch is.
  async function annotationJobActive(jobId) {
    try {
      const job = await latestJobStatus("annotation");
      return !!job?.active && job.jobId === jobId;
    } catch {
      return false;
    }
  }
  chatgpt.adoptJobTokens(annotationJobActive);
  // ChatGPT failures cross IPC as their code in the message ("chatgpt_signed_out: …"),
  // which is all of an Error that survives ipcMain.handle; the renderer
  // shows its own sentence for the code.
  const coded = (error) => (error?.code && !String(error.message).startsWith(error.code)
    ? Object.assign(new Error(`${error.code}: ${error.message}`), { code: error.code })
    : error);
  // Where a provider's key is stored: the repaint token store, under the
  // annotation namespace keyed by the provider instance (its id), falling
  // back to the provider type for single-config callers.
  const tokenNamespace = (providerKey) => `annotation:${providerKey || ""}`;
  // The stored key for a request's provider instance (providerId), or type.
  async function storedToken(opts) {
    const stored = await getStoredProviderConfigWithMigration(tokenNamespace(opts.providerId || opts.provider)) || {};
    return stored.token;
  }

  // Reading a draft must not migrate a legacy token. An explicit empty
  // string tests without credentials, even before Clear is committed.
  function probeKey(opts) {
    if (opts.apiKey != null) return opts.apiKey;
    const raw = readAppSettings()?.aiProviders?.[tokenNamespace(opts.providerId || opts.provider)]?.token;
    if (!raw) return "";
    try {
      const key = decryptToken(raw);
      if (key) return key;
    } catch { /* never expose the keychain error */ }
    throw new Error("Could not read the saved annotation key.");
  }

  // Resolve the active annotation provider + its API key from saved settings.
  // Mirrors the single-asset resolution in AnnotationsSection: anthropic stays
  // anthropic; every other type routes through the openai_compatible adapter.
  async function resolveActiveProvider() {
    const settings = readAppSettings()?.aiAnnotation || {};
    const active = activeAnnotationProvider(settings);
    if (!active) throw new Error("No AI provider configured. Open Settings → AI to add one.");

    if (active.type === "chatgpt") {
      // Status only, no network: hasProvider asks this on every import.
      const account = await chatgpt.status();
      if (!account.signedIn) throw new Error("chatgpt_signed_out: Sign in to ChatGPT in Settings → AI.");
      if (!account.planUsage) throw new Error("chatgpt_no_plan_permission: Allow AfterFrame to use your ChatGPT plan in Settings → AI.");
      return { settings, active, sidecarProvider: "chatgpt", apiKey: null, baseUrl: chatgpt.apiBase };
    }

    const sidecarProvider = active.type === "anthropic" ? "anthropic" : "openai_compatible";
    const ns = tokenNamespace(active.id || active.type);
    // The provider's own baseUrl from settings applies where the stored
    // openai_compatible token carries no base_url of its own.
    const { apiKey, baseUrl } = await providerCredentials(ns, sidecarProvider, { fallbackBaseUrl: active.baseUrl });
    if (sidecarProvider === "anthropic" && !apiKey) {
      throw new Error("annotation_key: No API key configured for the active provider.");
    }
    return { settings, active, sidecarProvider, apiKey, baseUrl };
  }

  // ── Settings (annotation-specific subtree under aiAnnotation) ────────────
  // Settings can be opened again while its last change is still being written.
  ipcMain.handle("workspace:get-annotation-settings", async () => {
    await appSettingsWritten();
    const settings = readAppSettings();
    return settings?.aiAnnotation ?? {};
  });

  ipcMain.handle("workspace:save-annotation-settings", async (_event, next) => {
    await updateAppSettings((s) => ({ ...s, aiAnnotation: { ...(s?.aiAnnotation || {}), ...(next || {}) } }));
    const settings = readAppSettings();
    return settings?.aiAnnotation ?? {};
  });

  ipcMain.handle("workspace:update-annotation-provider", async (_event, change) => {
    const next = await updateAppSettings((saved) => {
      const current = withoutRetiredModels(saved);
      const { settings, id, apiKey } = applyAnnotationProvider(current.aiAnnotation, change,
        (key) => !!current.aiProviders?.[tokenNamespace(key)]?.token);
      if (apiKey === null) return withoutRetiredModels({ ...current, aiAnnotation: settings }, current);
      const aiProviders = { ...current.aiProviders };
      const namespace = tokenNamespace(id);
      if (apiKey) {
        try {
          aiProviders[namespace] = encryptProviderConfig({ ...aiProviders[namespace], token: apiKey });
        } catch {
          // Settings write failures are logged. Never forward a keychain
          // error that may include the input.
          throw new Error("Could not protect the annotation key.");
        }
      } else {
        delete aiProviders[namespace];
      }
      return withoutRetiredModels({ ...current, aiAnnotation: settings, aiProviders }, current);
    });
    return next.aiAnnotation;
  });

  // ── Provider key (namespaced; reuses repaint token store) ────────────────
  // An edit needs only presence. Don't access the keychain, or mistake
  // temporarily inaccessible credentials for an empty slot.
  ipcMain.handle("workspace:has-annotation-key", (_event, providerKey) =>
    !!readAppSettings()?.aiProviders?.[tokenNamespace(providerKey)]?.token);

  ipcMain.handle("workspace:get-annotation-key", async (_event, providerKey) => {
    return await getStoredProviderConfigWithMigration(tokenNamespace(providerKey)) || {};
  });

  ipcMain.handle("workspace:set-annotation-key", async (_event, providerKey, token) => {
    return await setStoredProviderConfig(tokenNamespace(providerKey), { token: String(token || "") }) || {};
  });

  ipcMain.handle("workspace:delete-annotation-key", async (_event, providerKey) => {
    await deleteStoredProviderConfig(tokenNamespace(providerKey));
    return { configured: false };
  });

  const imports = createAnnotationImport({
    getCatalogState, readCatalogSettings, updateCatalogSettings,
    readAppSettings, updateAppSettings, resolveActiveProvider,
  });
  ipcMain.handle("workspace:annotation-import-policy", (_event, options) => imports.policy(options));

  // Only the desktop photo actions supply this review. Other callers
  // (including the import pipeline) use their own permission rules.
  function checkReview(opts, resolved) {
    imports.check(opts, resolved);
    const approval = opts.approval;
    if (!approval) return;
    const settings = readAppSettings();
    const provider = annotationRecipient(settings?.aiAnnotation);
    if (provider?.type === "chatgpt") provider.account = settings.chatgptAccount?.email || null;
    if (!provider || !approval.catalogPath || getCatalogState().currentCatalogPath !== approval.catalogPath ||
        JSON.stringify(provider) !== JSON.stringify(approval.provider)) throw new Error("Annotation recipient changed");
    if (opts.assetId) {
      const adapter = ["anthropic", "chatgpt"].includes(provider.type) ? provider.type : "openai_compatible";
      if (opts.providerId !== provider.id || opts.model !== provider.model || opts.provider !== adapter ||
          (opts.baseUrl || null) !== provider.baseUrl) throw new Error("Annotation recipient changed");
    } else if (!approval.scope) throw new Error("Missing annotation approval");
    if (resolved && (resolved.active.id !== provider.id || resolved.active.type !== provider.type ||
        resolved.active.model !== provider.model ||
        (resolved.sidecarProvider === "openai_compatible" && (resolved.baseUrl || null) !== provider.baseUrl))) {
      throw new Error("Annotation recipient changed");
    }
  }

  // ── Annotation actions ───────────────────────────────────────────────────
  ipcMain.handle("workspace:annotate-asset", guarded(catalogRequired("Open a catalog before annotating assets."), async (_event, options) => {
    const opts = options || {};
    checkReview(opts);
    if (!opts.assetId) throw new Error("assetId is required");
    if (!opts.imagePath) throw new Error("imagePath is required");
    if (!opts.provider) throw new Error("provider is required");
    if (!opts.model) throw new Error("model is required");

    let apiKey;
    let baseUrl = opts.baseUrl;
    if (opts.provider === "chatgpt") {
      try {
        apiKey = await chatgpt.accessToken();
      } catch (error) {
        throw coded(error);
      }
      baseUrl = chatgpt.apiBase;
    } else {
      apiKey = opts.apiKey || await storedToken(opts) || null;
    }

    checkReview(opts);
    const saved = await commands.annotateAsset({
      assetId: opts.assetId,
      imagePath: opts.imagePath,
      provider: opts.provider,
      model: opts.model,
      apiKey,
      baseUrl,
      languages: opts.languages,
      maxTags: opts.maxTags,
      maxCaptionChars: opts.maxCaptionChars,
      customInstructions: opts.customInstructions,
      hint: opts.hint,
    });
    // Why there is none, as its code (annotation.py AnnotationError).
    if (saved?.problem) throw new Error(saved.problem);
    return saved;
  }));

  // ── Batch annotation job ──────────────────────────────────────────────────
  // scope: "all" | "selection" | "collection"
  //   selection → opts.assetIds (multi-select)
  //   collection → opts.collectionId (a folder, or a list of them);
  //                opts.includeDescendants takes the folders under it too
  // onlyMissing (default true) skips already-annotated assets; pass false to
  // re-annotate. Reads provider + annotation options from saved settings.
  // Shared by the IPC handler below and the MCP annotate_assets tool.
  // importJobIds (scope "import"): the photos those imports added, the
  // import pipeline's follow-up (../pipeline.js) when autoOnImport is on.
  // auto: the app started it, not the user (the job list's order).
  const startAnnotationTask = guarded(catalogRequired("Open a catalog before annotating assets."), async (options) => {
    imports.check(options);
    const current = await latestJobStatus("annotation");
    imports.check(options);
    if (options?.auto && (current.active || current.running)) return { ...current, busy: true };
    if (options?.approval && (current.active || current.running)) throw new Error("Annotation in progress");
    if (current.running) return current;

    const opts = options || {};
    checkReview(opts);
    const receiver = await resolveActiveProvider();
    const { settings, sidecarProvider, active, apiKey, baseUrl } = receiver;
    checkReview(opts, receiver);

    const onlyMissing = opts.onlyMissing !== false;
    const assetIds = Array.isArray(opts.assetIds) ? opts.assetIds.filter(Boolean) : [];
    const collectionId = opts.collectionId || null;
    const includeDescendants = !!collectionId && opts.includeDescendants === true;
    const importJobIds = Array.isArray(opts.importJobIds) ? opts.importJobIds.filter(Boolean).map(String) : [];

    // A ChatGPT batch needs a live session: find out before the job exists,
    // so a signed-out account is an error here and not a failed job.
    if (sidecarProvider === "chatgpt") {
      try {
        await chatgpt.accessToken({ minValiditySec: 40 * 60 });
      } catch (error) {
        throw coded(error);
      }
    }

    checkReview(opts, receiver);
    const job = await createJob("annotation", {
      ...(opts.approval ? { approved_scope: opts.approval.scope } : {}),
      provider: sidecarProvider,
      model: active.model,
      scope: opts.scope || "all",
      only_missing: onlyMissing,
      asset_count: assetIds.length || null,
      collection_id: collectionId,
      ...(importJobIds.length ? { import_job_ids: importJobIds } : {}),
    }, { priority: opts.auto === true ? PRIORITY.auto : PRIORITY.user });

    // Its token lasts an hour; the batch may not. The file is kept fresh
    // for as long as the job is alive and read before every photo.
    let apiKeyFile;
    try {
      checkReview(opts, receiver);
      apiKeyFile = sidecarProvider === "chatgpt" ? await chatgpt.startJobToken(job.job_id, annotationJobActive) : null;
      checkReview(opts, receiver);
    } catch (error) {
      // Never send cancellation to another library.
      if ((opts.approval || opts.auto) && getCatalogState().currentCatalogPath === (opts.approval?.catalogPath || opts.catalogPath)) {
        await commands.cancelJob(job.job_id).catch(() => {});
      }
      throw error;
    }
    launchSidecarJob(jobArgv.annotationJob({
      jobId: job.job_id,
      provider: sidecarProvider,
      model: active.model || "",
      apiKey,
      apiKeyFile,
      baseUrl,
      reannotate: !onlyMissing,
      assetIds,
      collectionId,
      includeDescendants,
      importJobIds,
      settings,
    }));
    return formatJobStatus(job);
  });

  // Whether a batch could start: a provider configured, with the key it needs.
  async function hasProvider() {
    try {
      await resolveActiveProvider();
      return true;
    } catch {
      return false;
    }
  }

  ipcMain.handle("workspace:annotation-start", (_event, options) => startAnnotationTask(options));

  ipcMain.handle("workspace:annotation-status", jobStatusHandler({ getCatalogState, latestJobStatus, formatJobStatus }, "annotation"));

  ipcMain.handle("workspace:annotation-count", guarded({ count: 0 }, (_event, options) => {
    const opts = options || {};
    if (opts.review && (!opts.catalogPath || opts.catalogPath !== getCatalogState().currentCatalogPath)) {
      throw new Error("Catalog changed");
    }
    return commands.annotationCount({
      review: opts.review === true,
      onlyMissing: opts.onlyMissing,
      assetIds: opts.assetIds,
      collectionId: opts.collectionId,
      includeDescendants: opts.includeDescendants === true,
    });
  }));

  // `group`: where a tag new to the library goes (the Inspector's picker).
  ipcMain.handle("workspace:add-asset-tag", guarded(catalogRequired(), (_event, assetId, tag, group) =>
    (assetId && tag ? commands.addAssetTag(assetId, tag, group || undefined) : null)));

  // A photo's tags, hand-added and AI alike: { asset_id, tags }.
  ipcMain.handle("workspace:get-asset-tags", async (_event, assetId) => {
    const { catalogHasDb } = getCatalogState();
    if (!catalogHasDb() || !assetId) return { asset_id: assetId || null, tags: [] };
    return await commands.getAssetTags(assetId);
  });

  // Several photos, several tags, one write (the gallery's "Add Tags…").
  ipcMain.handle("workspace:add-asset-tags", guarded(catalogRequired(), (_event, assetIds, tags, group) => {
    const ids = [...new Set((assetIds || []).filter(Boolean))];
    const clean = [...new Set((tags || []).map((tag) => String(tag || "").trim()).filter(Boolean))];
    if (!ids.length || !clean.length) return null;
    return commands.addAssetTags(ids, clean, group || undefined);
  }));

  ipcMain.handle("workspace:remove-asset-tag", guarded(catalogRequired(), (_event, assetId, tag) =>
    (assetId && tag ? commands.removeAssetTag(assetId, tag) : null)));

  // Several photos, several tags off, one write (the batch "Remove Tags…"),
  // and its candidates: the tags the selection carries.
  ipcMain.handle("workspace:remove-asset-tags", guarded(catalogRequired(), (_event, assetIds, tags) => {
    const ids = [...new Set((assetIds || []).filter(Boolean))];
    const clean = [...new Set((tags || []).map((tag) => String(tag || "").trim()).filter(Boolean))];
    if (!ids.length || !clean.length) return null;
    return commands.removeAssetTags(ids, clean);
  }));
  ipcMain.handle("workspace:list-selection-tags", guarded([], (_event, assetIds) => {
    const ids = [...new Set((assetIds || []).filter(Boolean))];
    return ids.length ? commands.listSelectionTags(ids) : [];
  }));

  // ── Tags as entities: groups, aliases, pins (db/tags.py) ─────────────────
  // Library-level edits; the renderer refetches its tag caches after each.
  // A settings page or an Undo toast can outlive a catalog switch.
  ipcMain.handle("workspace:tag-shortcuts", guarded(null, (_event, options) =>
    options?.catalogPath && options.catalogPath === getCatalogState().currentCatalogPath
      ? commands.tagShortcuts(options) : null));
  ipcMain.handle("workspace:apply-tag-shortcut", guarded(null, (_event, options) => {
    if (options?.catalogPath !== getCatalogState().currentCatalogPath || !options.tag || !options.binding) return null;
    const assetIds = Array.isArray(options.assetIds) ? [...new Set(options.assetIds.filter(Boolean))] : [];
    return assetIds.length ? commands.applyTagShortcut({ ...options, assetIds }) : null;
  }));

  ipcMain.handle("workspace:list-tags", guarded({ count: 0, groups: [], ungrouped: [] }, (_event, options) =>
    commands.listTags(options || {})));
  ipcMain.handle("workspace:list-tag-groups", guarded([], () => commands.listTagGroups()));
  ipcMain.handle("workspace:manage-tag-groups", guarded(catalogRequired(), (_event, options) =>
    commands.manageTagGroups(options || {})));
  ipcMain.handle("workspace:set-tag-group", guarded(catalogRequired(), (_event, tags, group) =>
    commands.setTagGroup([...new Set((tags || []).filter(Boolean))], group || undefined)));
  ipcMain.handle("workspace:rename-tag", guarded(catalogRequired(), (_event, tag, to) =>
    (tag && to ? commands.renameTag(tag, to) : null)));
  ipcMain.handle("workspace:merge-tags", guarded(catalogRequired(), (_event, tags, into) =>
    (into ? commands.mergeTags([...new Set((tags || []).filter(Boolean))], into) : null)));
  ipcMain.handle("workspace:delete-tag", guarded(catalogRequired(), (_event, tag) =>
    (tag ? commands.deleteTag(tag) : null)));
  ipcMain.handle("workspace:pin-tag", guarded(catalogRequired(), (_event, tag, pinned) =>
    (tag ? commands.pinTag(tag, !!pinned) : null)));
  ipcMain.handle("workspace:regroup-tags", guarded(catalogRequired(), () => commands.regroupTags()));

  // User veto of a wrong AI location guess — nulls the annotation's
  // location and drops the resolved map point in one step.
  ipcMain.handle("workspace:clear-ai-location", guarded(null, (_event, assetId) =>
    (assetId ? commands.clearAiLocation(assetId) : null)));

  // Several photos put at one place by hand, in the catalog only: { placeId } of
  // a searched one, or { lat, lng }.
  const idsOf = (assetIds) => [...new Set((assetIds || []).filter(Boolean))];
  ipcMain.handle("workspace:set-asset-locations", guarded(catalogRequired(), (_event, assetIds, place) => {
    const ids = idsOf(assetIds);
    if (!ids.length || !(place?.placeId || (Number.isFinite(place?.lat) && Number.isFinite(place?.lng)))) throw new Error("Invalid location");
    return commands.setAssetLocations(ids, place);
  }));
  ipcMain.handle("workspace:clear-asset-locations", guarded(catalogRequired(), (_event, assetIds) =>
    commands.clearAssetLocations(idsOf(assetIds))));
  ipcMain.handle("workspace:undo-asset-locations", guarded(catalogRequired(), (_event, undo) =>
    commands.undoAssetLocations(undo)));

  ipcMain.handle("workspace:get-annotation", guarded(null, (_event, assetId) =>
    (assetId ? commands.getAnnotation(assetId) : null)));

  // Catalog-independent — works even when no catalog is open. Used by the
  // Settings panel for "Test connection" and "Fetch models" buttons.
  ipcMain.handle("workspace:test-annotation-connection", async (_event, options) => {
    const opts = options || {};
    if (!opts.provider) return { ok: false, error: "provider is required" };
    if (opts.provider === "chatgpt") {
      try {
        const models = await chatgpt.listModels();
        return { ok: true, count: models.length };
      } catch (error) {
        return { ok: false, code: error?.code, error: error?.message || String(error) };
      }
    }

    try {
      const apiKey = probeKey(opts);
      return await commands.annotationTestConnection({ provider: opts.provider, apiKey, baseUrl: opts.baseUrl });
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle("workspace:list-annotation-models", async (_event, options) => {
    const opts = options || {};
    if (!opts.provider) return { ok: false, error: "provider is required", models: [] };
    if (opts.provider === "chatgpt") {
      try {
        return { ok: true, models: await chatgpt.listModels() };
      } catch (error) {
        return { ok: false, code: error?.code, error: error?.message || String(error), models: [] };
      }
    }

    try {
      const apiKey = probeKey(opts);
      const result = await commands.annotationListModels({ provider: opts.provider, apiKey, baseUrl: opts.baseUrl });
      return result || { ok: false, error: "no result", models: [] };
    } catch (err) {
      return { ok: false, error: err?.message || String(err), models: [] };
    }
  });

  // ── ChatGPT account (Settings → AI) ────────────────────────────────────
  // Sign-in opens the system browser and resolves when OpenAI calls back
  // (or the user cancels, or ten minutes pass). Failures come back as
  // { ok: false, code } for the renderer to word.
  ipcMain.handle("workspace:chatgpt-status", () => chatgpt.status());
  ipcMain.handle("workspace:chatgpt-sign-in", async () => {
    try {
      return { ok: true, ...(await chatgpt.signIn()) };
    } catch (error) {
      return { ok: false, code: error?.code || "chatgpt_sign_in_failed", error: error?.message || String(error), ...(await chatgpt.status()) };
    }
  });
  ipcMain.handle("workspace:chatgpt-cancel-sign-in", () => {
    chatgpt.cancelSignIn();
    return true;
  });
  ipcMain.handle("workspace:chatgpt-sign-out", async () => ({ ok: true, ...(await chatgpt.signOut()) }));

  return { startAnnotationTask, hasProvider, importGrant: imports.grant, replaceRetiredModels: imports.replaceRetiredModels };
}

module.exports = { register };
