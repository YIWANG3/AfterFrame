// AI annotation (Anthropic / OpenAI-compatible direct fetch, sidecar
// annotation.py semantics), the photos' tags, and the batch annotation job.

import { activeAnnotationProvider, annotationSettings, applyAnnotationProvider } from "../../../shared/annotationProviders.mjs";
import { assets, emitCatalogChanged, folderAssetIds, jobStatus, normalizeTag, sessionTokens, showDescription, TOKENS_KEY } from "./state";
import { buildAnnotationSystemPrompt, encodeImageForLlm, hasContent, parseLlmJson, parseTags } from "./llm";
import { gearCheck } from "./annotationGear";
import { ensureTag, groups as tagGroups, resolveTag, reuseHints, tagEntry, tagMethods } from "./tags";

const ANNOTATION_SETTINGS_KEY = "afterframe.annotationSettings";
let annotationJob = null; // batch job singleton

// Only a missing entry is empty. Never replace unreadable settings or
// credentials with a new object (or silently write properties to an array).
function storedObject(raw) {
  if (raw === null) return {};
  let value;
  try { value = JSON.parse(raw); } catch { /* reject below without echoing the input */ }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid saved annotation data.");
  return value;
}

function readAnnotationSettings() {
  return storedObject(localStorage.getItem(ANNOTATION_SETTINGS_KEY));
}

function storedKey(id) {
  return storedObject(localStorage.getItem(TOKENS_KEY))[`annotation:${id}`] || null;
}

function writeKey(id, token) {
  const namespace = `annotation:${id}`;
  const tokens = storedObject(localStorage.getItem(TOKENS_KEY));
  if (token) tokens[namespace] = { ...tokens[namespace], token };
  else delete tokens[namespace];
  localStorage.setItem(TOKENS_KEY, JSON.stringify(tokens));
  // Repaint persists this shared map. Keep it in sync after a successful write.
  if (token) sessionTokens.set(namespace, tokens[namespace]);
  else sessionTokens.delete(namespace);
}

// Keep the two existing localStorage entries. Both writes are synchronous.
// Restore the exact prior settings if the key write fails, and change the
// live key only after both succeed. A session-only key isn't a saved key.
function updateAnnotationProvider(change) {
  const previous = localStorage.getItem(ANNOTATION_SETTINGS_KEY);
  const { settings: changed, id, apiKey } = applyAnnotationProvider(storedObject(previous), change, (key) => !!storedKey(key)?.token);
  const settings = annotationSettings(changed);
  localStorage.setItem(ANNOTATION_SETTINGS_KEY, JSON.stringify(settings));
  if (apiKey !== null) {
    try {
      writeKey(id, apiKey);
    } catch (error) {
      if (previous === null) localStorage.removeItem(ANNOTATION_SETTINGS_KEY);
      else localStorage.setItem(ANNOTATION_SETTINGS_KEY, previous);
      throw error;
    }
  }
  return settings;
}

async function setAssetAnnotation(assetId, annotation) {
  const a = assets.find((x) => x.asset_id === assetId);
  if (a) a.annotation = annotation;
  return annotation;
}

// The sidecar's codes (annotation.py), for what a page is told of a refusal: its status.
const REFUSALS = { 401: "annotation_key", 402: "annotation_balance", 403: "annotation_key", 404: "annotation_model", 429: "annotation_busy", 503: "annotation_busy" };
const refusal = (status) => new Error(`${REFUSALS[status] || "annotation_service"}: HTTP ${status}`);

async function post(url, headers, body) {
  try {
    return await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  } catch {
    throw new Error("annotation_unreachable");
  }
}

async function answerOf(res) {
  if (!res.ok) throw refusal(res.status);
  const payload = await res.json().catch(() => null);
  if (!payload) throw new Error("annotation_model: no JSON");
  return payload;
}

// A message's text: a string, or the text among its parts.
const textOf = (content) => (Array.isArray(content)
  ? content.filter((part) => part?.type === "text").map((part) => part.text || "").join("") : content || "");

async function callAnnotationProvider({ provider, model, baseUrl, apiKey, systemPrompt, promptText, imageB64 }) {
  if (provider === "anthropic") {
    return textOf((await answerOf(await post("https://api.anthropic.com/v1/messages", {
      "x-api-key": apiKey || "",
      "anthropic-version": "2023-06-01",
      // Official opt-in for browser BYOK — the user's own key, stored locally.
      "anthropic-dangerous-direct-browser-access": "true",
    }, {
      model,
      // As in the sidecar (annotation.py): thinking counts toward the limit,
      // and before Claude 5 not every model takes the effort.
      max_tokens: 8192,
      ...(/^claude-[a-z]+-5\b/.test(model) ? { output_config: { effort: "low" } } : {}),
      system: systemPrompt,
      messages: [{
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: imageB64 } },
          { type: "text", text: promptText },
        ],
      }],
    }))).content);
  }
  const base = String(baseUrl || "https://api.openai.com/v1").replace(/\/+$/, "");
  const ask = (maxTokens) => post(`${base}/chat/completions`, apiKey ? { authorization: `Bearer ${apiKey}` } : {}, {
    model,
    max_tokens: maxTokens,
    messages: [
      { role: "system", content: systemPrompt },
      {
        role: "user",
        content: [
          { type: "image_url", image_url: { url: `data:image/jpeg;base64,${imageB64}` } },
          { type: "text", text: promptText },
        ],
      },
    ],
  });
  const first = await ask(8192);
  // More than the model has, or than the balance pays for (annotation.py).
  let answer = [400, 402, 413, 422].includes(first.status) ? { error: true } : await answerOf(first);
  if (answer.error && !answer.choices?.length) answer = await answerOf(await ask(1024));
  return textOf(answer.choices?.[0]?.message?.content);
}

async function annotateOne(opts) {
  const asset = assets.find((a) => a.asset_id === opts.assetId)
    || assets.find((a) => a.image_path === opts.imagePath);
  if (!asset) throw new Error("Asset not found.");
  const apiKey = opts.apiKey || storedKey(opts.providerId)?.token || null;
  const blob = await (await fetch(asset.image_path)).blob();
  const imageB64 = await encodeImageForLlm(blob);
  const systemPrompt = buildAnnotationSystemPrompt({
    languages: opts.languages,
    maxTags: opts.maxTags,
    maxCaptionChars: opts.maxCaptionChars,
    customInstructions: opts.customInstructions,
    tagGroups: reuseHints(),
  });
  let promptText = "Annotate this image as instructed.";
  if (opts.hint) promptText += ` User correction: this photo was taken at/in: ${opts.hint}. Trust this over visual inference.`;
  const raw = await callAnnotationProvider({
    provider: opts.provider, model: opts.model, baseUrl: opts.baseUrl,
    apiKey, systemPrompt, promptText, imageB64,
  }).catch((error) => {
    // A service that runs one model may not need its name, so it is asked first.
    throw !opts.model && /^annotation_(model|service)/.test(error.message) ? new Error("annotation_no_model") : error;
  });
  const parsed = parseLlmJson(raw);
  const now = new Date().toISOString();
  const maxTags = opts.maxTags || 10;
  const maxCaption = opts.maxCaptionChars || 200;
  // Each tag in the library's spelling with its record; the model's group
  // only places a tag that has none, into a group it may fill.
  const { tags: rawTags, groupsOf } = parseTags(parsed.tags, maxTags);
  const fillable = new Set(tagGroups.filter((g) => g.ai_fill).map((g) => g.group_id));
  const conflicts = gearCheck(asset.image_metadata);
  const aiTags = [];
  for (const raw of rawTags) {
    const resolved = resolveTag(raw);
    if (!resolved || aiTags.includes(resolved.tag)) continue;
    const known = tagEntry(resolved.tag);
    const group = groupsOf[raw] || (known ? known.group_id : resolved.groupId);
    if (conflicts(raw, resolved.tag, group)) continue;
    ensureTag(resolved, fillable.has(groupsOf[raw]) ? groupsOf[raw] : null, { fillable });
    aiTags.push(resolved.tag);
  }
  if (!hasContent(parsed, aiTags)) throw new Error("annotation_no_answer");
  // The run's tags join the photo's: the previous run's are replaced, the
  // user's stay (and an AI tag the user has is still the user's).
  const userTags = (asset.tags || []).filter((t) => !(asset.aiTags || []).includes(t));
  asset.aiTags = aiTags.filter((t) => !userTags.includes(t));
  asset.tags = [...userTags, ...asset.aiTags];
  const annotation = {
    asset_id: asset.asset_id,
    provider: opts.provider,
    model: opts.model || null,
    schema_version: 1,
    caption: typeof parsed.caption === "string" ? parsed.caption.slice(0, maxCaption) : "",
    tags: asset.tags,
    ai_tags: aiTags,
    location: parsed.location && typeof parsed.location === "object" && !Array.isArray(parsed.location) ? parsed.location : null,
    detected_text: typeof parsed.detected_text === "string" ? parsed.detected_text : null,
    created_at: now,
    updated_at: now,
  };
  await setAssetAnnotation(asset.asset_id, annotation);
  showDescription(asset);
  return annotation;
}

// GET the provider's model list — cheapest possible connectivity/CORS probe.
async function probeAnnotationEndpoint({ providerId, provider, apiKey, baseUrl } = {}) {
  const key = apiKey ?? storedKey(providerId)?.token ?? null;
  if (provider === "anthropic") {
    const res = await fetch("https://api.anthropic.com/v1/models?limit=100", {
      headers: {
        ...(key ? { "x-api-key": key } : {}),
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
    });
    if (!res.ok) throw refusal(res.status);
    return ((await res.json()).data || []).map((m) => ({ id: m.id, label: m.display_name || m.id }));
  }
  const base = String(baseUrl || "https://api.openai.com/v1").replace(/\/+$/, "");
  const res = await fetch(`${base}/models`, { headers: key ? { authorization: `Bearer ${key}` } : {} });
  if (!res.ok) throw refusal(res.status);
  const payload = await res.json();
  return (payload.data || payload.models || [])
    // Annotation needs a vision model — when the endpoint advertises input
    // modalities (OpenRouter does), keep only image-capable entries.
    .filter((m) => {
      const modalities = m.architecture?.input_modalities;
      return !Array.isArray(modalities) || modalities.includes("image");
    })
    .map((m) => ({ id: m.id || m.name, label: m.name || m.id }))
    .filter((m) => m.id);
}

// Why an endpoint didn't tell its models, as the sidecar's not_asked() has it. A
// fetch that dies before reaching the server (a TypeError) is, on a BYOK page,
// almost always a missing CORS header on the endpoint.
function notAsked(e) {
  const code = /^annotation_[a-z]+/.exec(e?.message)?.[0] || (e instanceof TypeError ? "annotation_cors" : "annotation_model");
  return { ok: false, code, error: e?.message || String(e) };
}

// Payload fields AnnotationsSection sends for a single asset — the batch job
// derives the same from stored settings.
function annotationOptsFromSettings(settings) {
  const active = activeAnnotationProvider(settings);
  if (!active) throw new Error("No annotation provider configured.");
  return {
    providerId: active.id,
    provider: active.type === "anthropic" ? "anthropic" : "openai_compatible",
    model: active.model,
    baseUrl: active.baseUrl || null,
    languages: settings.languages || ["en", "zh"],
    maxTags: settings.maxTags || 10,
    maxCaptionChars: settings.maxCaptionChars || 200,
    customInstructions: settings.customInstructions || null,
  };
}

function resolveAnnotationTargets({ scope = "all", onlyMissing = true, assetIds = null, collectionId = null, includeDescendants = false } = {}) {
  let list = assets;
  if (Array.isArray(assetIds) && assetIds.length) {
    const wanted = new Set(assetIds);
    list = list.filter((a) => wanted.has(a.asset_id));
  } else if (scope === "collection" && collectionId) {
    const member = new Set(folderAssetIds(collectionId, includeDescendants));
    list = list.filter((a) => member.has(a.asset_id));
  }
  if (onlyMissing) list = list.filter((a) => !a.annotation);
  return list;
}

// The running batch job as a getActiveJobs row, or null.
export function activeAnnotationJob() {
  if (!annotationJob?.running) return null;
  return {
    jobId: annotationJob.jobId,
    jobType: "annotation",
    kind: "annotation",
    running: true,
    status: "running",
    progress: annotationJob.progress,
    result: { current_phase: { result: { processed: annotationJob.done, total: annotationJob.total } } },
  };
}

// A tag by hand: onto the photo's tags (no annotation is made — a
// hand-tagged photo is still un-annotated). One the AI proposed becomes the user's.
async function addAssetTag(assetId, tag, group) {
  const asset = assets.find((a) => a.asset_id === assetId);
  if (!asset) return null;
  const resolved = resolveTag(tag);
  if (resolved) {
    ensureTag(resolved, group || null);
    const t = resolved.tag;
    asset.tags = asset.tags || [];
    if (!asset.tags.includes(t)) asset.tags = [...asset.tags, t];
    asset.aiTags = (asset.aiTags || []).filter((x) => x !== t);
    if (asset.annotation) asset.annotation = { ...asset.annotation, tags: asset.tags };
  }
  return { asset_id: assetId, tags: asset.tags || [] };
}

function takeOff(asset, tag) {
  const resolved = resolveTag(tag);
  const t = resolved ? resolved.tag : null;
  const same = (x) => x === t || normalizeTag(x) === normalizeTag(tag);
  asset.tags = (asset.tags || []).filter((x) => !same(x));
  asset.aiTags = (asset.aiTags || []).filter((x) => !same(x));
  if (asset.annotation) asset.annotation = { ...asset.annotation, tags: asset.tags };
}

export const annotationMethods = {
  getAnnotationSettings: async () => readAnnotationSettings(),
  saveAnnotationSettings: async (next) => {
    const merged = { ...readAnnotationSettings(), ...(next || {}) };
    localStorage.setItem(ANNOTATION_SETTINGS_KEY, JSON.stringify(merged));
    return merged;
  },
  updateAnnotationProvider: async (change) => updateAnnotationProvider(change),
  hasAnnotationKey: async (id) => !!storedKey(id)?.token,
  getAnnotationKey: async (id) => storedKey(id),
  setAnnotationKey: async (id, token) => { writeKey(id, token); return { token }; },
  deleteAnnotationKey: async (id) => { writeKey(id, null); },
  annotateAsset: async (opts = {}) => {
    return await annotateOne(opts);
  },
  getAnnotation: async (assetId) => {
    return assets.find((a) => a.asset_id === assetId)?.annotation || null;
  },
  addAssetTag,
  getAssetTags: async (assetId) => {
    const asset = assets.find((a) => a.asset_id === assetId);
    return { asset_id: assetId, tags: asset?.tags || [] };
  },
  addAssetTags: async (assetIds, tags, group) => {
    const updated = [];
    const written = [];
    for (const assetId of new Set(assetIds || [])) {
      if (!assets.some((a) => a.asset_id === assetId)) continue;
      for (const tag of tags || []) {
        const result = await addAssetTag(assetId, tag, group);
        const spelled = resolveTag(tag)?.tag;
        if (result && spelled && !written.includes(spelled)) written.push(spelled);
      }
      updated.push(assetId);
    }
    return { ok: true, asset_ids: updated, tags: written };
  },
  removeAssetTag: async (assetId, tag) => {
    const asset = assets.find((a) => a.asset_id === assetId);
    if (!asset) return null;
    takeOff(asset, tag);
    return { asset_id: assetId, tags: asset.tags };
  },
  removeAssetTags: async (assetIds, tags) => {
    const wanted = new Set(assetIds || []);
    let removed = 0;
    for (const asset of assets) {
      if (!wanted.has(asset.asset_id)) continue;
      for (const tag of tags || []) {
        const before = (asset.tags || []).length;
        takeOff(asset, tag);
        removed += before - asset.tags.length;
      }
    }
    return { ok: true, asset_ids: [...wanted], tags: [...new Set((tags || []).map((tag) => resolveTag(tag)?.tag).filter(Boolean))], removed };
  },
  ...tagMethods,
  clearAiLocation: async (assetId) => {
    const asset = assets.find((a) => a.asset_id === assetId);
    if (!asset?.annotation) return asset?.annotation || null;
    return await setAssetAnnotation(assetId, { ...asset.annotation, location: null, updated_at: new Date().toISOString() });
  },
  countAnnotationTargets: async (opts = {}) => {
    return { count: resolveAnnotationTargets(opts).length };
  },
  startAnnotationJob: async (opts = {}) => {
    if (annotationJob?.running) return jobStatus(annotationJob);
    const targets = resolveAnnotationTargets(opts);
    const shared = annotationOptsFromSettings(readAnnotationSettings()); // throws when unconfigured
    annotationJob = { jobId: `web-annotate-${Date.now()}`, running: true, active: true, status: "running", kind: "annotation", progress: 0, done: 0, failed: 0, total: targets.length };
    void (async () => {
      const errors = [];
      for (const asset of targets) {
        try {
          await annotateOne({ ...shared, assetId: asset.asset_id, imagePath: asset.image_path });
        } catch (error) {
          annotationJob.failed += 1;
          errors.push({ asset_id: asset.asset_id, error: error.message });
        }
        annotationJob.done += 1;
        annotationJob.progress = annotationJob.total ? annotationJob.done / annotationJob.total : 1;
      }
      annotationJob.running = false;
      annotationJob.active = false;
      const { failed, total } = annotationJob;
      annotationJob.status = failed && failed === total ? "failed" : "succeeded";
      annotationJob.result = { total, succeeded: total - failed, failed, errors, reason: errors[0]?.error };
      annotationJob.error = annotationJob.status === "failed" ? errors[0].error : null;
      annotationJob.finishedAt = Date.now();
      emitCatalogChanged("assets");
    })();
    return jobStatus(annotationJob);
  },
  getAnnotationJobStatus: async () => (annotationJob ? jobStatus(annotationJob) : jobStatus()),
  // Cheap connectivity probes (a /models GET, no tokens spent) — on the web
  // these double as a CORS check, since a blocked preflight fails right here.
  testAnnotationConnection: async (opts = {}) => {
    try {
      const models = await probeAnnotationEndpoint(opts);
      return { ok: true, count: models.length };
    } catch (e) { return notAsked(e); }
  },
  listAnnotationModels: async (opts = {}) => {
    try { return { ok: true, models: await probeAnnotationEndpoint(opts) }; }
    catch (e) { return notAsked(e); }
  },
};
