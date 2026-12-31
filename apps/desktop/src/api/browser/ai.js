// AI repaint (Gemini direct fetch, sidecar ai_repaint.py semantics) and the
// AI settings store the repaint panel reads on mount. Preferences/styles
// persist in localStorage; provider keys are the BYOK tokens of state.js.

import { applyAiPreference } from "../../../shared/aiPreferences.mjs";
import { assets, jobStatus, persistTokens, sessionTokens } from "./state";
import { ingestFile } from "./files";
import { collectionMethods } from "./collections";
import { base64ToBlob, blobToBase64, randomHex } from "./llm";

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";
const DEFAULT_GEMINI_MODEL = "gemini-3-pro-image";
// Both as the sidecar has them, and for its reasons (_draws_pictures and _takes_image_size).
const drawsPictures = (model) => /image|banana/i.test(model);
const takesImageSize = (model) => !model.startsWith("gemini-2.") && !model.includes("-lite");

// The repaint running now, or the last one: one at a time, as on the desktop.
let repaintJob = null;
// Every repaint of this session by its id, for who followed it to its end.
const repaintJobs = new Map();
// What each repaint of this session is of and was made with, the oldest first.
const repaintHistory = [];

/** What an error of Gemini's says: the message in its JSON, or the start of what else it is. */
function saidIn(body) {
  let message;
  try { message = JSON.parse(body).error.message; } catch { /* not Gemini's own */ }
  return message || body.slice(0, 500);
}

async function geminiGenerateImage({ apiKey, model, prompt, sourceBlob, aspectRatio, imageSize }) {
  const generationConfig = { responseModalities: ["TEXT", "IMAGE"] };
  const imageConfig = {};
  if (aspectRatio) imageConfig.aspectRatio = aspectRatio;
  if (imageSize && takesImageSize(model)) imageConfig.imageSize = imageSize;
  if (Object.keys(imageConfig).length) generationConfig.imageConfig = imageConfig;
  const res = await fetch(`${GEMINI_BASE}/models/${model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({
      contents: [{
        parts: [
          { text: prompt },
          { inline_data: { mime_type: sourceBlob.type || "image/jpeg", data: await blobToBase64(sourceBlob) } },
        ],
      }],
      generationConfig,
    }),
  });
  if (!res.ok) throw new Error(`Gemini request failed: HTTP ${res.status}: ${saidIn(await res.text())}`);
  const payload = await res.json();
  const parts = payload?.candidates?.[0]?.content?.parts || [];
  for (const part of parts) {
    const inline = part.inlineData || part.inline_data;
    if (inline?.data) return base64ToBlob(inline.data, inline.mimeType || inline.mime_type || "image/png");
  }
  throw new Error(`Gemini returned no image output: ${JSON.stringify(payload).slice(0, 500)}`);
}

async function runRepaint(job, opts) {
  const providerConfig = sessionTokens.get(opts.provider);
  if (!providerConfig?.token) throw new Error("No API token configured for provider.");
  // A version of the photo, whichever of its versions it is made from.
  const source = assets.find((a) => a.image_path === job.origin.path);
  const sourceBlob = await (await fetch(opts.sourcePath)).blob();
  const model = opts.model || DEFAULT_GEMINI_MODEL;
  const outputBlob = await geminiGenerateImage({
    apiKey: providerConfig.token,
    model,
    prompt: opts.prompt || "",
    sourceBlob,
    aspectRatio: opts.aspectRatio || null,
    imageSize: opts.resolution ? String(opts.resolution).toUpperCase() : null,
  });
  // Register the result as a catalog asset (the desktop registers it as an
  // ai_repaint version via the sidecar).
  const stem = source?.stem || "image";
  const name = `${stem}_ai-repaint_${randomHex(8)}.png`;
  const outputAsset = await ingestFile(new File([outputBlob], name, { type: outputBlob.type || "image/png" }));
  if (!outputAsset) throw new Error("Could not decode the generated image.");
  const now = new Date();
  const createdAt = now.toISOString().slice(0, 19).replace("T", " "); // UTC and not saying so, as the desktop's library has it
  const row = {
    job_id: job.jobId,
    source_asset_id: source?.asset_id || null,
    output_asset_id: outputAsset.asset_id,
    prompt: opts.prompt || "",
    provider: opts.providerType || "nanobanana",
    model,
    temperature: opts.temperature ?? null,
    aspect_ratio: opts.aspectRatio || null,
    resolution: opts.resolution || null,
    created_at: createdAt,
  };
  repaintHistory.push(row);
  return { outputAsset, row };
}

// The running repaint as a getActiveJobs row, or null.
export function activeRepaintJob() {
  if (!repaintJob?.running) return null;
  const { jobId, kind, running, status, progress, origin } = repaintJob;
  return { jobId, jobType: "ai_repaint", kind, running, status, progress, origin, result: null };
}

function readAiPreferences() {
  try { return JSON.parse(localStorage.getItem("afterframe.aiPrefs")) || {}; } catch { return {}; }
}

export const aiMethods = {
  getAiPreferences: async () => readAiPreferences(),
  updateAiPreferences: async (change) => {
    const prefs = applyAiPreference(readAiPreferences(), change);
    localStorage.setItem("afterframe.aiPrefs", JSON.stringify(prefs));
    return prefs;
  },
  getAiStyles: async () => {
    try { return JSON.parse(localStorage.getItem("afterframe.aiStyles")); } catch { return null; }
  },
  saveAiStyles: async (styles) => {
    localStorage.setItem("afterframe.aiStyles", JSON.stringify(styles ?? null));
  },
  getAiProviderToken: async (id) => sessionTokens.get(id) || null,
  setAiProviderToken: async (id, token) => { sessionTokens.set(id, { token }); persistTokens(); return { token }; },
  deleteAiProviderToken: async (id) => { sessionTokens.delete(id); persistTokens(); },
  listAiModels: async (providerId) => {
    const key = sessionTokens.get(providerId)?.token;
    if (!key) return [];
    try {
      const res = await fetch(`${GEMINI_BASE}/models?pageSize=1000`, { headers: { "x-goog-api-key": key } });
      if (!res.ok) return [];
      const payload = await res.json();
      const seen = new Map();
      for (const m of payload.models || []) {
        const id = String(m.name || "").replace(/^models\//, "");
        if (!(m.supportedGenerationMethods || []).includes("generateContent")) continue;
        if (!drawsPictures(id)) continue;
        const label = m.displayName || id;
        // Prefer non-preview ids per display name, like list_gemini_models.
        if (!seen.has(label) || (seen.get(label).id.includes("preview") && !id.includes("preview"))) {
          seen.set(label, { id, name: label });
        }
      }
      // The first is taken where none was picked, and Google lists them in any order.
      return [...seen.values()].sort((a, b) => (b.id === DEFAULT_GEMINI_MODEL) - (a.id === DEFAULT_GEMINI_MODEL));
    } catch { return []; }
  },

  // ── AI repaint job (one at a time, ai_repaint.py semantics) ──
  startAiRepaint: async (opts = {}) => {
    if (repaintJob?.running) return { ...jobStatus(repaintJob), alreadyRunning: true };
    const job = {
      jobId: `web-repaint-${randomHex(8)}`,
      kind: "ai_repaint",
      origin: { assetId: opts.originAssetId || null, path: opts.outputBasePath || opts.sourcePath },
      running: true, active: true, status: "running", progress: 0.1, startedAt: Date.now(),
    };
    repaintJob = job;
    repaintJobs.set(job.jobId, job);
    void (async () => {
      const ended = { running: false, active: false };
      try {
        const { outputAsset, row } = await runRepaint(job, opts);
        // Opened from a folder with its box ticked, the editor asks for the
        // result there, as the desktop job does.
        if (opts.collectionId) await collectionMethods.collectionAddItems(opts.collectionId, [outputAsset.asset_id]);
        Object.assign(job, ended, {
          status: "succeeded", progress: 1, finishedAt: Date.now(),
          result: {
            provider: row.provider, model: row.model,
            output_path: outputAsset.image_path,
            mime_type: "image/png", prompt: row.prompt,
            asset_id: outputAsset.asset_id, notes: [], current_phase: null,
          },
        });
      } catch (err) {
        Object.assign(job, ended, { status: "failed", progress: 0, finishedAt: Date.now(), error: err?.message || String(err) });
      }
    })();
    return jobStatus(job);
  },
  getAiRepaintStatus: async ({ jobId } = {}) => jobStatus((jobId ? repaintJobs.get(jobId) : repaintJob) || {}),
  listRepaintHistory: async (photoPath) => {
    const source = assets.find((a) => a.image_path === photoPath);
    if (!source) return [];
    const byId = new Map(assets.map((a) => [a.asset_id, a]));
    return repaintHistory
      .filter((r) => r.source_asset_id === source.asset_id && byId.has(r.output_asset_id))
      .reverse() // the newest first, two of one second too
      .map((r) => ({
        asset_id: r.output_asset_id,
        job_id: r.job_id,
        output_path: byId.get(r.output_asset_id).image_path,
        parent_asset_id: r.source_asset_id,
        input_path: source.image_path,
        prompt: r.prompt, provider: r.provider, model: r.model,
        temperature: r.temperature, aspect_ratio: r.aspect_ratio,
        resolution: r.resolution, created_at: r.created_at,
        finished_at: r.created_at, // a row is made as the repaint is there
      }));
  },
};
