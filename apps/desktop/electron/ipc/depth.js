// Scene depth (Depth Anything V2) — IPC handlers for on-device depth inference.
// Output PNGs are cached per (the picture on screen + active model) so the
// renderer rarely re-runs the depth tool on the same image.
//
// A depth map is of the upright photo, as the editor shows it (S1,
// shared/editGeometry.mjs). The tool is given the file the editor decodes
// (./renditionInfo.js decodedPath: a HEIC's JPEG render, the JPEG a RAW is
// edited as) and the orientation the editor turns it by. It says what it read,
// and a map of a photo of another shape than the one on screen never gets into
// the cache.
//
// On a Mac the tool is native/compute-depth, with Core ML. On Windows it is the
// sidecar's compute-depth (media_workspace/depth_model.py): the same model
// through ONNX Runtime, the same picture, and the same answer.

const path = require("path");
const fs = require("fs");
const { requireSpace } = require("../diskSpace");
const crypto = require("crypto");
const { spawn } = require("child_process");
const { spawnSafely } = require("../spawnSafely");
const { createCompiledModelCache } = require("./compiledModelCache");
const { modelFiles } = require("./modelFiles");
const { isCompletePng, pngSize, readPngText, withPngText } = require("./pngText");
const { pruneToBudget, touch } = require("../media/cacheBudget");
const originals = require("../media/originalFiles");
const { d4Dims, d4FromExif } = require("../../shared/editGeometry.mjs");

// Depth maps kept, the most recently used first (review 2026-11-27): one is a
// model-resolution PNG of about 50 KB, so this is some five thousand photos.
const DEPTH_CACHE_BUDGET_BYTES = 256 * 1024 ** 2;

// Part of every key. Raise the first when a photo's depth map comes out
// different (how the tool reads the photo, what it writes), the second when
// scripts/bundled-models.mjs pins another bundled model. 1 was everything
// before the pipeline had a version: keyed by the original's path, size and
// mtime, with nothing in the file to say what it is of.
const DEPTH_PIPELINE_VERSION = 2;
const DEPTH_MODEL_VERSION = 1;

// The note every cached map carries (PNG tEXt): what it is a depth map of.
// In the PNG rather than in a file beside it, which the cache's trimming
// (.png only) would never delete.
const DEPTH_NOTE = "AfterFrame-Depth";

const sha1 = (text) => crypto.createHash("sha1").update(text).digest("hex");

// The bundled model by its name and version: its path and mtime change with
// every app update, which must not drop the cache. A custom one by where it
// really is and what its files are (review 2026-12-01 F29). Worked out for
// every photo opened.
function modelKeyOf(modelPath, bundledModelPath) {
  if (modelPath === bundledModelPath) return `bundled:${path.basename(modelPath)}:${DEPTH_MODEL_VERSION}`;
  const real = fs.realpathSync(modelPath);
  return `custom:${sha1(JSON.stringify([real, modelFiles(real)]))}`;
}

function depthKeyOf({ renditionKey, modelKey }) {
  return sha1([DEPTH_PIPELINE_VERSION, renditionKey, modelKey].join("|"));
}

const isCount = (value) => Number.isInteger(value) && value > 0;

// What native/compute-depth says it made: { space, width, height, srcW, srcH }, srcW
// and srcH being the upright photo it read. Found by its prefix, not its place:
// the frameworks under Core ML print to stdout too (#215). Null when it is not
// there, which is a compute-depth from before it said so.
function parseToolLine(stdout) {
  for (const [, json] of stdout.matchAll(/AFDEPTH (\{[^\n]*\})/g)) {
    try {
      const said = JSON.parse(json);
      if (said.space === "S1" && [said.width, said.height, said.srcW, said.srcH].every(isCount)) return said;
    } catch { /* not the line */ }
  }
  return null;
}

// A map before it is renamed into the cache. A tool running when the app quits
// goes on and writes one that nobody renames, and that the cache's trimming
// (no names starting with a dot) leaves where it is. Only an old one is
// removed: macOS runs two AfterFrames, and the other may be about to rename it.
const PARTIAL_NAME = /^\.[0-9a-f]{40}\.\d+\.tmp$/;
const PARTIAL_STALE_MS = 10 * 60_000;
const partialName = (depthKey) => `.${depthKey}.${process.pid}.tmp`;

function removeStalePartials(dir) {
  let names;
  try { names = fs.readdirSync(dir); } catch { return; }
  for (const name of names) {
    if (!PARTIAL_NAME.test(name)) continue;
    const file = path.join(dir, name);
    try {
      if (Date.now() - fs.statSync(file).mtimeMs > PARTIAL_STALE_MS) fs.rmSync(file, { force: true });
    } catch { /* gone while we looked */ }
  }
}

// Two sizes of one picture: the same proportions, give or take rounding.
const sameShape = (a, b) => Math.abs((a.w * b.h) / (a.h * b.w) - 1) <= 0.005;

// A cached map and its note, or null: not there, cut short, or without a note
// that says it is what we are looking for.
function readDepthMap(file, { renditionKey, modelKey }) {
  try {
    const png = fs.readFileSync(file);
    const note = JSON.parse(readPngText(png, DEPTH_NOTE));
    const ours = note?.v === DEPTH_PIPELINE_VERSION && note.space === "S1" && isCount(note.srcW) && isCount(note.srcH)
      && note.renditionKey === renditionKey && note.modelKey === modelKey;
    return ours ? { ...pngSize(png), srcW: note.srcW, srcH: note.srcH } : null;
  } catch {
    return null;
  }
}

function register({
  app, ipcMain, dialog, isPackaged, readAppSettings, updateAppSettings, services, commands,
  platform = process.platform, spawnTool = spawn, cacheBudgetBytes = DEPTH_CACHE_BUDGET_BYTES,
}) {
  const isWindows = platform === "win32";
  // Precompiled by scripts/build-native.sh (it once ran as a `swift` script,
  // which needs Xcode or the Command Line Tools on the user's Mac).
  const depthToolPath = isPackaged
    ? path.join(process.resourcesPath, "native", "bin", "compute-depth")
    : path.join(__dirname, "..", "..", "native", "bin", "compute-depth");

  // Both are rows of scripts/bundled-models.mjs.
  const bundledDepthModel = isWindows ? "DepthAnythingV2SmallF16.onnx" : "DepthAnythingV2SmallF16.mlpackage";
  const bundledDepthModelPath = isPackaged
    ? path.join(process.resourcesPath, "native", bundledDepthModel)
    : path.join(__dirname, "..", "..", "native", bundledDepthModel);

  // The model the user picked, a Core ML one: there is no picking one on Windows.
  function customDepthModelPath() {
    const userPath = isWindows ? null : readAppSettings()?.depthModelPath;
    return userPath && fs.existsSync(userPath) ? userPath : null;
  }

  const resolveDepthModelPath = () => customDepthModelPath() ?? bundledDepthModelPath;

  // Per-image cache so the same source isn't re-inferred. The key has the
  // picture on screen (its file, and how it is turned or made) and the active
  // model, so editing the file or swapping models invalidates automatically.
  const depthCacheDir = path.join(app.getPath("userData"), "depth-cache");
  try { fs.mkdirSync(depthCacheDir, { recursive: true }); } catch (_) {}
  removeStalePartials(depthCacheDir);
  const depthMapPath = (depthKey) => path.join(depthCacheDir, `${depthKey}.png`);

  const compiledModels = createCompiledModelCache({
    dir: path.join(app.getPath("userData"), "depth-models"),
    appVersion: app.getVersion(),
  });

  function runTool(args) {
    return new Promise((resolve, reject) => {
      const child = spawnSafely(spawnTool, depthToolPath, args);
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
      child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
      child.on("error", (err) => reject(err));
      child.on("close", (code) => {
        if (code === 0) resolve(stdout);
        else reject(new Error(stderr.trim() || `Depth inference failed (exit ${code}).`));
      });
    });
  }

  // The depth of the file the editor decodes, into `target`. Answers what that is, see parseToolLine.
  async function runModel({ rendition, modelPath, target }) {
    const { decodedPath: source, orientation } = rendition;
    if (isWindows) {
      return commands.computeDepth({ source, target, model: modelPath, orientation }).catch((error) => {
        // The editor shows it, and the ONNX runtime logs a line of its own before the sidecar's.
        throw new Error(error.message.trim().split("\n").pop());
      });
    }
    const args = [source, target, modelPath, "--orientation", String(orientation)];
    const compiledModelPath = compiledModels.pathFor(modelPath);
    if (compiledModelPath) {
      if (!fs.existsSync(compiledModelPath)) compiledModels.pruneExcept(compiledModelPath);
      args.push("--compiled-model", compiledModelPath);
    }
    const said = parseToolLine(await runTool(args));
    if (!said) throw new Error("compute-depth is out of date: run npm run build:native.");
    return said;
  }

  // Runs the model and puts the map it makes into the cache, under `depthKey`.
  async function makeDepthMap({ sourcePath, rendition, modelPath, modelKey, depthKey }) {
    const needed = isWindows ? modelPath : depthToolPath;
    if (!fs.existsSync(needed)) {
      throw new Error(`Depth ${isWindows ? "model" : "tool"} missing at ${needed}`);
    }
    // Written under another name and renamed in once it is whole: a map cut
    // short by a quit or a crash would be found by its name for good.
    await fs.promises.mkdir(depthCacheDir, { recursive: true });
    await requireSpace(depthCacheDir, 0, { background: true });
    const outputPath = depthMapPath(depthKey);
    const partial = path.join(depthCacheDir, partialName(depthKey));
    try {
      const { space, srcW, srcH } = await runModel({ rendition, modelPath, target: partial });
      // The photo the tool read, against the one on screen: turned another way
      // (an AVIF's container is read twice), or another file by now, its depth
      // is not this picture's.
      const s1 = d4Dims(d4FromExif(rendition.orientation), rendition.W0, rendition.H0);
      if (!sameShape({ w: srcW, h: srcH }, s1)) {
        throw new Error(`compute-depth read a ${srcW}x${srcH} photo where the editor shows ${s1.w}x${s1.h}.`);
      }
      // The tool loads the model before it reads the photo: one replaced
      // meanwhile (Overwrite) can have the same shape, and another depth.
      const now = await services.renditionInfo({ path: sourcePath });
      if (now?.renditionKey !== rendition.renditionKey) throw new Error("The photo changed while its depth was worked out.");
      const png = fs.readFileSync(partial);
      if (!isCompletePng(png)) throw new Error("compute-depth wrote no whole depth map.");
      const { renditionKey } = rendition;
      const note = { v: DEPTH_PIPELINE_VERSION, space, srcW, srcH, renditionKey, modelKey };
      fs.writeFileSync(partial, withPngText(png, DEPTH_NOTE, JSON.stringify(note)));
      fs.renameSync(partial, outputPath);
      pruneToBudget(depthCacheDir, cacheBudgetBytes, { keep: [outputPath], include: (name) => name.endsWith(".png") });
      return { ...pngSize(png), srcW, srcH };
    } finally {
      fs.rmSync(partial, { force: true });
    }
  }

  // One run of the tool per map: whoever asks for it meanwhile gets that one.
  const making = new Map();
  function makeOnce(job) {
    let made = making.get(job.depthKey);
    if (!made) {
      made = makeDepthMap(job).finally(() => making.delete(job.depthKey));
      making.set(job.depthKey, made);
    }
    return made;
  }

  // sourcePath: the file the editor shows. Answers
  //   { outputPath, cached, width, height, space: "S1", srcW, srcH, renditionKey, modelKey, depthKey }
  // width and height are the map's, srcW and srcH the upright photo's. With
  // checkOnly nothing is computed: no cached map is outputPath null (the keys
  // are still given), and no picture to make one of is null.
  ipcMain.handle("workspace:compute-depth", async (_event, options) => {
    if (platform !== "darwin" && !isWindows) {
      throw new Error("Depth field generation requires macOS or Windows.");
    }
    const sourcePath = String(options?.sourcePath || "");
    if (!sourcePath) throw new Error("Missing source path");
    if (!(await originals.exists(sourcePath))) throw new Error(`Source not found: ${sourcePath}`);
    const force = !!options?.force;
    const checkOnly = !!options?.checkOnly;

    const rendition = await services.renditionInfo({ path: sourcePath });
    if (!rendition) {
      if (checkOnly) return null;
      throw new Error(`Not a picture the editor can show: ${sourcePath}`);
    }
    const { renditionKey } = rendition;
    const modelPath = resolveDepthModelPath();
    const modelKey = modelKeyOf(modelPath, bundledDepthModelPath);
    const depthKey = depthKeyOf({ renditionKey, modelKey });
    const keys = { space: "S1", renditionKey, modelKey, depthKey };
    const outputPath = depthMapPath(depthKey);

    const cached = force ? null : readDepthMap(outputPath, keys);
    if (cached) {
      touch(outputPath);
      return { outputPath, cached: true, ...cached, ...keys };
    }
    if (checkOnly) {
      return { outputPath: null, cached: false, width: null, height: null, srcW: null, srcH: null, ...keys };
    }
    const made = await makeOnce({ sourcePath, rendition, modelPath, modelKey, depthKey });
    return { outputPath, cached: false, ...made, ...keys };
  });

  ipcMain.handle("workspace:get-depth-model", () => {
    const userPath = customDepthModelPath();
    const activePath = userPath ?? bundledDepthModelPath;
    return {
      available: fs.existsSync(activePath),
      path: activePath,
      name: path.basename(activePath),
      isCustom: !!userPath,
      bundledPath: bundledDepthModelPath,
    };
  });

  ipcMain.handle("workspace:pick-depth-model", async () => {
    const result = await dialog.showOpenDialog({
      title: "Select depth model (.mlpackage or .mlmodelc)",
      properties: ["openFile", "openDirectory"],
      filters: [{ name: "CoreML model", extensions: ["mlpackage", "mlmodelc", "mlmodel"] }],
    });
    if (result.canceled || !result.filePaths?.[0]) return null;
    const picked = result.filePaths[0];
    if (!fs.existsSync(picked)) {
      throw new Error(`Path not found: ${picked}`);
    }
    await updateAppSettings((s) => ({ ...s, depthModelPath: picked }));
    return {
      available: true,
      path: picked,
      name: path.basename(picked),
      isCustom: true,
      bundledPath: bundledDepthModelPath,
    };
  });

  ipcMain.handle("workspace:reset-depth-model", async () => {
    await updateAppSettings((s) => {
      const { depthModelPath: _drop, ...rest } = s || {};
      return rest;
    });
    return {
      available: fs.existsSync(bundledDepthModelPath),
      path: bundledDepthModelPath,
      name: path.basename(bundledDepthModelPath),
      isCustom: false,
      bundledPath: bundledDepthModelPath,
    };
  });

  return { depthMapPath, resolveDepthModelPath };
}

module.exports = { register, depthKeyOf, modelKeyOf, parseToolLine, DEPTH_PIPELINE_VERSION, DEPTH_MODEL_VERSION };
