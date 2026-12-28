// The single place that knows how to build argv for the detached `run-*-job`
// sidecar runners. commands.js owns the request/response verbs (one-shot or
// resident `serve` calls); this file owns the six job launchers, which are
// spawned detached via transport.launchJob and report back through the jobs
// table instead of stdout.
//
// Until review 2026-09-16 §1 each launch site (tasks.js, ipc/annotation.js,
// ipc/people.js) hand-built its own argv — the same drift that commands.js
// was created to stop for the verbs. Every flag emitted here is pinned to the
// argparse definition in services/sidecar/src/media_workspace/cli.py by
// jobArgv.test.js, so a renamed or removed flag fails the unit run instead of
// surfacing as an argparse rejection in a detached process.
//
// Rules: pure functions, no I/O, no validation of business state (callers
// decide whether a job may start; this only knows how to spell it). Values
// are stringified here so callers can pass numbers/booleans as they are.
// `--api-key` stays in argv on purpose: transport.extractSecretEnv moves it
// into MEDIA_WORKSPACE_API_KEY before spawning so it never reaches `ps`.

function pushIf(argv, flag, value) {
  if (value === null || value === undefined || value === "") return;
  argv.push(flag, String(value));
}

function pushEach(argv, flag, values) {
  for (const value of values || []) {
    if (value === null || value === undefined || value === "") continue;
    argv.push(flag, String(value));
  }
}

function enrichmentJob({ jobId }) {
  return ["run-enrichment-job", "--job-id", String(jobId)];
}

function importJob({ jobId, mode, rawDirs, imageDirs, generateHd, respectTombstones, rescan, analyzeColors }) {
  const argv = ["run-import-job", "--job-id", String(jobId), "--mode", String(mode)];
  // HD (2000px) previews are opt-in — Settings ▸ Library. Off by default.
  if (generateHd === true) argv.push("--generate-hd");
  if (analyzeColors === false) argv.push("--skip-colors");
  // Auto imports (watched dirs live + catch-up) must not resurrect files the
  // user removed from the catalog but left on disk. Manual imports omit this
  // so an explicit re-import clears the tombstone.
  if (respectTombstones === true) argv.push("--respect-tombstones");
  // Folders the library already knows, gone over again ("images" or "all"),
  // not picked for this import: a deleted one is no news (#789).
  pushIf(argv, "--rescan", rescan);
  pushEach(argv, "--raw-dir", rawDirs);
  pushEach(argv, "--image-dir", imageDirs);
  return argv;
}

function previewJob({ jobId, kind = "preview", assetType = "image", analyzeColors }) {
  const argv = ["run-preview-job", "--job-id", String(jobId), "--kind", String(kind), "--asset-type", String(assetType)];
  if (analyzeColors === false) argv.push("--skip-colors");
  return argv;
}

function aiRepaintJob({
  jobId, provider, inputPath, outputPath, originPath, prompt,
  aspectRatio, imageSize, temperature, model, baseUrl, apiKey, collectionId, referencePaths,
}) {
  const argv = [
    "run-ai-repaint-job",
    "--job-id", String(jobId),
    "--provider", String(provider),
    "--input", String(inputPath),
    "--output", String(outputPath),
    "--origin-path", String(originPath ?? inputPath),
    "--prompt", String(prompt),
  ];
  pushIf(argv, "--aspect-ratio", aspectRatio);
  pushIf(argv, "--image-size", imageSize);
  if (typeof temperature === "number" && Number.isFinite(temperature)) argv.push("--temperature", String(temperature));
  pushIf(argv, "--model", model);
  pushIf(argv, "--base-url", baseUrl);
  pushIf(argv, "--api-key", apiKey);
  pushIf(argv, "--collection-id", collectionId);
  // Style reference images (colour / mood to match), one --reference each.
  for (const ref of referencePaths || []) pushIf(argv, "--reference", ref);
  return argv;
}

function textImageJob({
  jobId, provider, outputPath, prompt,
  aspectRatio, imageSize, quality, model, baseUrl, refImagePath, apiKey,
}) {
  const argv = [
    "run-text-image-job",
    "--job-id", String(jobId),
    "--provider", String(provider),
    "--output", String(outputPath),
    "--prompt", String(prompt),
  ];
  pushIf(argv, "--aspect-ratio", aspectRatio);
  pushIf(argv, "--image-size", imageSize);
  pushIf(argv, "--quality", quality);
  pushIf(argv, "--model", model);
  pushIf(argv, "--base-url", baseUrl);
  pushIf(argv, "--ref-image", refImagePath);
  pushIf(argv, "--api-key", apiKey);
  return argv;
}

// `settings` is the aiAnnotation subtree of app settings (languages, maxTags,
// maxCaptionChars, customInstructions, videoFrameInterval, maxWorkers); unset
// or out-of-range fields fall through to the sidecar's argparse defaults.
function annotationJob({
  jobId, provider, model, apiKey, apiKeyFile, baseUrl, reannotate, assetIds, collectionId, includeDescendants, importJobIds, settings,
}) {
  const argv = [
    "run-annotation-job",
    "--job-id", String(jobId),
    "--provider", String(provider),
    "--model", String(model ?? ""),
  ];
  pushIf(argv, "--api-key", apiKey);
  // A key that changes while the job runs (a ChatGPT access token, refreshed
  // by ../chatgptAccount.js): the runner re-reads the file before each photo.
  pushIf(argv, "--api-key-file", apiKeyFile);
  pushIf(argv, "--base-url", baseUrl);
  if (reannotate === true) argv.push("--reannotate");
  if (Array.isArray(assetIds) && assetIds.length) argv.push("--asset-ids", assetIds.map(String).join(","));
  const collections = [].concat(collectionId || []);
  for (const id of collections) argv.push("--collection-id", String(id));
  if (collections.length && includeDescendants) argv.push("--include-descendants");
  for (const importJobId of Array.isArray(importJobIds) ? importJobIds.filter(Boolean) : []) {
    argv.push("--import-job-id", String(importJobId));
  }
  const s = settings || {};
  if (Array.isArray(s.languages) && s.languages.length) argv.push("--languages", s.languages.join(","));
  if (Number.isFinite(s.maxTags)) argv.push("--max-tags", String(s.maxTags));
  if (Number.isFinite(s.maxCaptionChars)) argv.push("--max-caption-chars", String(s.maxCaptionChars));
  pushIf(argv, "--custom-instructions", s.customInstructions);
  // Video frame sampling interval (seconds). 0 / unset → default 3 frames.
  if (Number.isFinite(s.videoFrameInterval) && s.videoFrameInterval > 0) {
    argv.push("--video-frame-interval", String(s.videoFrameInterval));
  }
  if (Number.isFinite(s.maxWorkers) && s.maxWorkers > 0) argv.push("--max-workers", String(s.maxWorkers));
  return argv;
}

function colorsJob({ jobId, force = false }) {
  const argv = ["run-colors-job", "--job-id", String(jobId)];
  if (force) argv.push("--force");
  return argv;
}

// The image-features helper reaches the runner as IMAGE_FEATURES_PATH
// (transport.js), like the people worker; without one it hashes only.
function visualJob({ jobId, force = false }) {
  const argv = ["run-visual-job", "--job-id", String(jobId)];
  if (force) argv.push("--force");
  return argv;
}

function orientationJob({ jobId }) {
  return ["run-orientation-job", "--job-id", String(jobId)];
}

// The folders to look in are on the job row (payload.dirs): there can be
// many, and the runner reads them back with the rest of the job.
function watchedScanJob({ jobId }) {
  return ["run-watched-scan-job", "--job-id", String(jobId)];
}

// The selection lives in the job row, never on the process command line.
function semanticJob({ jobId }) {
  return ["run-semantic-job", "--job-id", String(jobId)];
}

function localOcrJob({ jobId }) {
  return ["run-local-ocr-job", "--job-id", String(jobId)];
}

// File ▸ Verify Files. The scope (all | image | raw) is on the job row.
function verifyJob({ jobId }) {
  return ["run-verify-job", "--job-id", String(jobId)];
}

// pets: { modelId, modelVersion, modelPath, manifestHash, threshold?,
// compiledModelPath? } runs the pet model in the same pass
// (docs/pet-recognition-design.md), or null. compiledModelPath: where the
// workers keep that model compiled (ipc/compiledModelCache.js).
function peopleIndexJob({ jobId, modelId, modelVersion, modelPath, compiledModelPath, manifestHash, assetIds, pets = null }) {
  const argv = [
    "run-people-index-job",
    "--job-id", String(jobId),
    "--model-id", String(modelId),
    "--model-version", String(modelVersion),
    "--model-path", String(modelPath),
    "--manifest-hash", String(manifestHash),
  ];
  pushIf(argv, "--compiled-model-path", compiledModelPath);
  if (pets) {
    argv.push(
      "--pet-model-id", String(pets.modelId),
      "--pet-model-version", String(pets.modelVersion),
      "--pet-model-path", String(pets.modelPath),
      "--pet-manifest-hash", String(pets.manifestHash),
    );
    pushIf(argv, "--pet-compiled-model-path", pets.compiledModelPath);
    if (Number.isFinite(pets.threshold)) argv.push("--pet-threshold", String(pets.threshold));
  }
  pushEach(argv, "--asset-id", assetIds);
  return argv;
}

// Only these image analyses know how to yield between independent photos.
// The detached workers never need stdin for their own input.
function canYieldToBrowsing(command) {
  return ["run-colors-job", "run-visual-job", "run-semantic-job", "run-local-ocr-job"].includes(command[0]);
}

module.exports = {
  canYieldToBrowsing,
  enrichmentJob,
  importJob,
  previewJob,
  aiRepaintJob,
  textImageJob,
  annotationJob,
  peopleIndexJob,
  colorsJob,
  visualJob,
  orientationJob,
  watchedScanJob,
  semanticJob,
  localOcrJob,
  verifyJob,
};
