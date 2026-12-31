// Files in and out: "import" backed by the file picker / drag-drop (object
// URLs, nothing leaves the browser), ingestion as an async job so the
// ActivityCenter shows live progress exactly like a desktop import
// (getActiveJobs poll → finish → refresh), and saves that degrade to
// browser downloads.

import exifr from "exifr";
import { DEFAULT_QUALITY } from "../../../shared/saveQuality.mjs";
import { countWebSkipped, webImportKind } from "../../utils/webImport";
import { assets, emitCatalogChanged, hydrateAsset, jobStatus, newAssetId } from "./state";
import { getInitialLocale } from "./settings";

// Files staged for import, keyed by the pseudo-path handed to the app
// (pickDirectories/getPathForFile return keys; startImport consumes them):
// { files: the photos to decode, refused: the files the web shell doesn't take
// (utils/webImport.js), which the import counts when it ends }.
const pendingFiles = new Map();
let nextPathId = 1;

// Downscale a decoded bitmap to maxDim, or null when the source is already
// small enough. Mirrors the desktop preview tiers (512px gallery thumbs,
// 2000px HD) so the gallery never decodes originals.
async function makePreviewBlob(bmp, maxDim) {
  const scale = maxDim / Math.max(bmp.width, bmp.height);
  if (scale >= 1) return null;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.85));
}

// What the camera's clock said, from EXIF's "2026:06:02 06:30:00", as the sidecar has it
// (metadata.py _normalize_capture_time): with no zone on it, also where the photo names one.
// The day it was shot is the one it was there. Null for a clock never set, all zeros.
function cameraClock(value) {
  const parts = /^\s*(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}:\d{2}:\d{2})/.exec(value ?? "");
  if (!parts) return null;
  const time = `${parts[1]}-${parts[2]}-${parts[3]}T${parts[4]}`;
  const date = new Date(`${time}Z`); // only to see that there is such a day and hour
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(time) ? time : null;
}

// EXIF → the sidecar's image_metadata field names (what Inspector, frame
// auto-params and the capture-time sort read).
async function readExifMetadata(file) {
  try {
    // reviveValues: its Dates read the camera's clock in the visitor's zone.
    const exif = await exifr.parse(file, { reviveValues: false });
    if (!exif) return {};
    return {
      camera_model: exif.Model || null,
      // Sidecar field name — frame brand auto-match reads camera_make.
      camera_make: exif.Make || null,
      lens_model: exif.LensModel || null,
      lens_make: exif.LensMake || null,
      aperture: exif.FNumber ?? null,
      shutter_speed: exif.ExposureTime ?? null,
      iso: exif.ISO ?? null,
      focal_length: exif.FocalLength ?? null,
      capture_time: cameraClock(exif.DateTimeOriginal) ?? cameraClock(exif.CreateDate),
      software: exif.Software || null,
      gps_latitude: exif.latitude ?? null,
      gps_longitude: exif.longitude ?? null,
    };
  } catch { return {}; }
}

export async function ingestFile(file, source = "generated") {
  // Real dimensions matter: Gallery treats missing width/height as a broken
  // asset and queues repair loops (Gallery.jsx queueAssetRepair).
  let bmp;
  try {
    bmp = await createImageBitmap(file);
  } catch { /* undecodable file — keep it out of the catalog */ return; }
  const { width, height } = bmp;
  const thumbBlob = await makePreviewBlob(bmp, 512);
  // Keep only a small thumbnail; editing/export reads the original File.
  bmp.close();
  const exifMeta = await readExifMetadata(file);
  // The filename rides in a URL fragment (see hydrateAsset): blob resolution
  // ignores it, but every basename-of-path UI shows the real name — and
  // Gallery's `?r=` cache-bust lands harmlessly inside it.
  const record = {
    asset_id: newAssetId(),
    source,
    asset_type: "image",
    stem: file.name.replace(/\.[^.]+$/, ""),
    file_name: file.name,
    exists_on_disk: true,
    app_rating: 0,
    annotation: null,
    // The photo's tags, hand-added and AI alike; aiTags: the AI ones the user
    // hasn't made theirs, which the next run replaces (as the sidecar's asset_tags).
    tags: [],
    aiTags: [],
    // The description as shown and whose (the user's wins over the AI's).
    description: null,
    description_source: null,
    userDescription: null,
    has_face: false,
    imported_at: new Date().toISOString(),
    modified_time: Math.floor((file.lastModified || Date.now()) / 1000),
    image_metadata: {
      width,
      height,
      file_size: file.size,
      modified_time: file.lastModified ? new Date(file.lastModified).toISOString() : null,
      ...exifMeta,
    },
  };
  // The original File remains the source for editor and collage exports.
  const blobs = { original: file, thumb: thumbBlob, hd: null };
  const hydrated = hydrateAsset(record, blobs);
  assets.push(hydrated);
  return hydrated;
}

// Stages what the user gave under one pseudo-path: the photos, and the files
// the web shell doesn't take, which the import counts when it ends. Null for
// nothing at all.
function stageFiles(given) {
  if (!given?.length) return null;
  const files = [];
  const refused = [];
  for (const file of given) {
    const kind = webImportKind(file);
    if (kind === "image") files.push(file);
    else if (kind !== "ignore") refused.push(file);
  }
  const key = `/web-import/${nextPathId++}`;
  pendingFiles.set(key, { files, refused });
  return key;
}

// The files chosen in the browser's picker; none when it is cancelled.
// accept="image/*": on a phone it opens the photo library, and iOS hands a HEIC
// over as a JPEG only when accept doesn't name HEIC. On a Mac it offers RAW
// files too; one chosen is counted, and named as the desktop app's, when the
// import ends.
function chooseImages({ multiple }) {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.multiple = multiple;
    input.onchange = () => resolve([...input.files]);
    input.oncancel = () => resolve([]);
    input.click();
  });
}

async function pickFiles() {
  const key = stageFiles(await chooseImages({ multiple: true }));
  return key ? [key] : [];
}

// A picture for the editor's artboard: its object URL is the path the editor draws it from,
// and lets go of (useImageInsert).
async function pickLayerImage() {
  const [file] = await chooseImages({ multiple: false });
  return file ? { path: URL.createObjectURL(file), name: file.name } : null;
}

// The import running now, or the last one; progress surfaces through
// getActiveJobs / getImportStatus like a desktop sidecar import.
let importJob = null;
let nextImportId = 1;
// Each ended import's account, until the job poller asks for it by id
// (useJobs, once it sees the job gone): a second import can start before the
// poller has seen the first one end, and the first one's report is its own.
const endedImports = new Map();

// An import's account, in the shape useImportPipeline reads the sidecar's:
// nothing is ever in the catalog already here. skipped_unsupported: the types
// the catalog doesn't import, by extension, as the sidecar counts them;
// desktop_only: the RAW, video and audio files; both only the picker's (a drop
// counts its own, in App). undecodable: the photos this browser couldn't
// decode, by name.
function importReport(job) {
  const { desktop, unsupported } = countWebSkipped(job.refused);
  return [{
    key: "import",
    label: "Import",
    result: {
      already_in_catalog: 0,
      newly_added: job.done - job.undecodable.length,
      skipped_unsupported: unsupported,
      desktop_only: desktop,
      undecodable: { count: job.undecodable.length, paths: [...job.undecodable] },
    },
  }];
}

const importJobStatus = (job) => (job
  ? jobStatus({
    jobId: job.jobId,
    running: job.running,
    active: job.running,
    status: job.status,
    progress: job.progress,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    kind: "import",
    phaseResults: job.running ? [] : importReport(job),
    result: { current_phase: { result: { processed: job.done, total: job.total } } },
  })
  : jobStatus());

// The running import as a getActiveJobs row, or null.
export function activeImportJob() {
  if (!importJob?.running) return null;
  return {
    jobId: importJob.jobId,
    jobType: "import",
    kind: "import",
    running: true,
    status: "running",
    progress: importJob.progress,
    result: { current_phase: { result: { processed: importJob.done, total: importJob.total } } },
  };
}

const isPngBytes = (buffer) => {
  const b = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength));
  return b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
};

// A collage hands saveImage a lossless PNG and leaves the encoding to the save
// (sharp, on desktop). Here the browser does it, once, at the same quality.
async function encodePngAsJpeg(buffer) {
  const bmp = await createImageBitmap(new Blob([buffer], { type: "image/png" }));
  const canvas = document.createElement("canvas");
  canvas.width = bmp.width;
  canvas.height = bmp.height;
  canvas.getContext("2d", { alpha: false }).drawImage(bmp, 0, 0);
  bmp.close();
  const jpeg = await new Promise((r) => canvas.toBlob(r, "image/jpeg", DEFAULT_QUALITY / 100));
  if (!jpeg) throw new Error("Failed to encode image");
  return jpeg;
}

async function downloadBuffer(savePath, buffer) {
  const name = String(savePath).split("/").pop() || "export.jpg";
  const type = /\.png$/i.test(name) ? "image/png" : "image/jpeg";
  const data = type === "image/jpeg" && isPngBytes(buffer) ? await encodePngAsJpeg(buffer) : buffer;
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Chrome needs the URL alive until the download actually starts.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const fileMethods = {
  // ── import (mapped onto the desktop flow) ──
  // pickDirectories opens the browser file picker and returns a staged
  // pseudo-path; startImport ingests whatever was staged under those paths.
  // getPathForFile does the same per dropped File, so drag-drop import works.
  // It has a path for a photo only (utils/webImport.js): the drop counts the
  // RAW, video, audio and other files it has none for and says so (App), and
  // passes over a macOS metadata companion without a word.
  pickDirectories: () => pickFiles(),
  pickLayerImage: () => pickLayerImage(),
  getPathForFile: (file) => (webImportKind(file) === "image" ? stageFiles([file]) : undefined),
  startImport: async ({ imageDirs = [], rawDirs = [] } = {}) => {
    // A second drop while decoding extends this browser job. Count the
    // files yet to be read too, or two drops can exceed the session limit.
    const staged = [...imageDirs, ...rawDirs].map((d) => {
      const entry = pendingFiles.get(d) || { files: [], refused: [] };
      pendingFiles.delete(d);
      return entry;
    });
    const files = staged.flatMap((entry) => entry.files);
    const refused = staged.flatMap((entry) => entry.refused);
    const incoming = importJob?.running ? [...importJob.files.slice(importJob.done), ...files] : files;
    const existing = assets.filter(a => a.source === "user");
    if (existing.length + incoming.length > 30 ||
        existing.reduce((n, a) => n + (a.image_metadata.file_size || 0), 0) + incoming.reduce((n, f) => n + f.size, 0) > 200 * 1024 * 1024) {
      throw new Error(getInitialLocale().startsWith("zh")
        ? "在线体验最多导入 30 张照片、合计 200 MB，示例图片不计入限制。"
        : "The browser demo supports up to 30 imported photos and 200 MB per session. Sample photos do not count toward this limit.");
    }
    if (importJob?.running) {
      importJob.files.push(...files);
      importJob.refused.push(...refused);
      importJob.total = importJob.files.length;
      importJob.progress = importJob.done / importJob.total;
      return { ...importJobStatus(importJob), queued: true };
    }
    const job = {
      jobId: `web-import-${nextImportId++}`,
      running: true, status: "running", progress: 0,
      files, done: 0, total: files.length,
      refused, undecodable: [],
      startedAt: Date.now(), finishedAt: null,
    };
    importJob = job;
    void (async () => {
      // A second drop while this runs adds to job.files, and this loop reads them.
      for (const file of job.files) {
        // A file this browser can't decode (HEIC in Chrome, a damaged JPEG)
        // stays out of the catalog and is named when the import ends.
        let added = null;
        try { added = await ingestFile(file, "user"); } catch { /* named below */ }
        if (!added) job.undecodable.push(file.name);
        job.done += 1;
        job.progress = job.total ? job.done / job.total : 1;
      }
      job.files = [];
      job.running = false;
      job.status = "succeeded";
      job.finishedAt = Date.now();
      endedImports.set(job.jobId, importJobStatus(job));
      // Belt and suspenders alongside job-finish detection: force a browse
      // reload even if the poll never saw this (very fast) job.
      emitCatalogChanged("assets");
    })();
    return importJobStatus(job);
  },

  // ── jobs the sidecar would run ──
  // By id, the one asked about: an ended import's own account (once), or the
  // running one's. No id: the latest.
  getImportStatus: async (jobId) => {
    const ended = jobId ? endedImports.get(jobId) : undefined;
    if (ended) {
      endedImports.delete(jobId);
      return ended;
    }
    return !jobId || jobId === importJob?.jobId ? importJobStatus(importJob) : jobStatus({ jobId });
  },
  getPreviewStatus: async () => jobStatus(),
  // No colour extraction in the browser: nothing to analyse, ever.
  getColorsStatus: async () => ({ ...jobStatus(), analyzed: 0, missing: 0 }),
  startColorAnalysis: async () => ({ ...jobStatus(), missing: 0 }),
  getEnrichmentStatus: async () => jobStatus(),

  // ── export: file dialogs degrade to browser downloads ──
  pickSavePath: async ({ defaultPath } = {}) => defaultPath || "export.jpg",
  pickDirectory: async () => "downloads",
  // The desktop's (path, bytes, metadataPath, { quality }): here the page has encoded
  // the file already (render/encodeOutput.js), and there is no metadata to write.
  saveImage: async (savePath, buffer) => downloadBuffer(savePath, buffer),
  quickRegister: async () => {},
};
