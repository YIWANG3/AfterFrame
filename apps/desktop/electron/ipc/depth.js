// Scene depth (Depth Anything V2) — IPC handlers for on-device depth inference.
// Output PNGs are cached per (source file fingerprint + active model) so the
// renderer rarely re-runs the depth tool on the same image.

const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { spawn } = require("child_process");
const { spawnSafely } = require("../spawnSafely");
const { createCompiledModelCache } = require("./compiledModelCache");
const { pruneToBudget, touch } = require("../media/cacheBudget");

// Depth maps kept, the most recently used first (review 2026-11-27): one is a
// model-resolution PNG of about 50 KB, so this is some five thousand photos.
const DEPTH_CACHE_BUDGET_BYTES = 256 * 1024 ** 2;

// A PNG's pixel size from its header: the 8-byte signature, then the IHDR
// chunk whose width and height are big-endian at bytes 16–23. Null for
// anything that is not a PNG (or cannot be read). A cache hit used to answer
// the bundled model's 518×392 whatever file was there, so a model with
// another output size reported the right size on the first run only.
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function pngSize(file) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const header = Buffer.alloc(24);
    if (fs.readSync(fd, header, 0, 24, 0) < 24) return null;
    if (!header.subarray(0, 8).equals(PNG_SIGNATURE) || header.toString("latin1", 12, 16) !== "IHDR") return null;
    return { width: header.readUInt32BE(16), height: header.readUInt32BE(20) };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// The files of a custom model by path inside it: a package's own, or the one
// file ("") a .mlmodel is. Core ML goes by a package's Manifest.json, whatever
// the folder is called. Any other folder counts as itself only: the picker
// takes one, and the key is worked out for every photo opened, so a photo
// library picked by mistake must not be walked each time.
function modelFiles(real) {
  const isPackage = fs.statSync(real).isDirectory()
    && (/\.mlmodelc$/i.test(real) || fs.existsSync(path.join(real, "Manifest.json")));
  if (!isPackage) return [""];
  const list = (dir) => fs.readdirSync(path.join(real, dir), { withFileTypes: true }).flatMap((entry) => {
    const relative = path.join(dir, entry.name);
    return entry.isDirectory() ? list(relative) : [relative];
  });
  return list("").sort();
}

// The cache key of a custom model: where it really is and what each of its
// files is (review 2026-12-01 F29). A package is a folder, and its own mtime
// stays when a file deeper in it is rewritten. "custom:" keeps the key apart
// from the bundled model's, which is a file name.
function customModelKey(modelPath) {
  const real = fs.realpathSync(modelPath);
  const files = modelFiles(real).map((relative) => {
    const stat = fs.statSync(path.join(real, relative));
    return [relative, stat.size, Math.floor(stat.mtimeMs)];
  });
  return `custom:${crypto.createHash("sha1").update(JSON.stringify([real, files])).digest("hex")}`;
}

function register({
  app, ipcMain, dialog, isPackaged, readAppSettings, updateAppSettings,
  cacheBudgetBytes = DEPTH_CACHE_BUDGET_BYTES,
}) {
  // Precompiled by scripts/build-native.sh (it once ran as a `swift` script,
  // which needs Xcode or the Command Line Tools on the user's Mac).
  const depthToolPath = isPackaged
    ? path.join(process.resourcesPath, "native", "bin", "compute-depth")
    : path.join(__dirname, "..", "..", "native", "bin", "compute-depth");

  const bundledDepthModelPath = isPackaged
    ? path.join(process.resourcesPath, "native", "DepthAnythingV2SmallF16.mlpackage")
    : path.join(__dirname, "..", "..", "native", "DepthAnythingV2SmallF16.mlpackage");

  function resolveDepthModelPath() {
    const settings = readAppSettings();
    const userPath = settings?.depthModelPath;
    if (userPath && fs.existsSync(userPath)) return userPath;
    return bundledDepthModelPath;
  }

  // Per-image cache so the same source isn't re-inferred. Key includes size +
  // mtime + active model so editing the file or swapping models invalidates
  // automatically. The bundled model is its file name alone: its path and
  // mtime change with every app update, which must not drop the cache.
  const depthCacheDir = path.join(app.getPath("userData"), "depth-cache");
  try { fs.mkdirSync(depthCacheDir, { recursive: true }); } catch (_) {}

  const compiledModels = createCompiledModelCache({
    dir: path.join(app.getPath("userData"), "depth-models"),
    appVersion: app.getVersion(),
  });

  function depthCachePath(sourcePath, modelPath) {
    try {
      const real = fs.realpathSync(sourcePath);
      const stat = fs.statSync(real);
      const modelKey = modelPath === bundledDepthModelPath ? path.basename(modelPath) : customModelKey(modelPath);
      const key = crypto
        .createHash("sha1")
        .update(`${real}|${stat.size}|${Math.floor(stat.mtimeMs)}|${modelKey}`)
        .digest("hex");
      return path.join(depthCacheDir, `${key}.png`);
    } catch {
      return null;
    }
  }

  ipcMain.handle("workspace:compute-depth", async (_event, options) => {
    if (process.platform !== "darwin") {
      throw new Error("Depth field generation requires macOS.");
    }
    const sourcePath = String(options?.sourcePath || "");
    if (!sourcePath) throw new Error("Missing source path");
    if (!fs.existsSync(sourcePath)) throw new Error(`Source not found: ${sourcePath}`);

    const modelPath = resolveDepthModelPath();
    const outputPath = depthCachePath(sourcePath, modelPath);
    if (!outputPath) throw new Error("Could not derive cache path for source");

    const force = !!options?.force;
    const checkOnly = !!options?.checkOnly;

    if (!force && fs.existsSync(outputPath)) {
      touch(outputPath);
      const size = pngSize(outputPath);
      return { outputPath, cached: true, width: size?.width ?? null, height: size?.height ?? null };
    }
    if (checkOnly) return null;

    if (!fs.existsSync(depthToolPath)) {
      throw new Error(`Depth tool missing at ${depthToolPath}`);
    }
    const args = [sourcePath, outputPath, modelPath];
    const compiledModelPath = compiledModels.pathFor(modelPath);
    if (compiledModelPath) {
      if (!fs.existsSync(compiledModelPath)) compiledModels.pruneExcept(compiledModelPath);
      args.push("--compiled-model", compiledModelPath);
    }

    return await new Promise((resolve, reject) => {
      const child = spawnSafely(spawn, depthToolPath, args);
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
      child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
      child.on("error", (err) => reject(err));
      child.on("close", (code) => {
        if (code !== 0) {
          reject(new Error(stderr.trim() || `Depth inference failed (exit ${code}).`));
          return;
        }
        pruneToBudget(depthCacheDir, cacheBudgetBytes, { keep: [outputPath], include: (name) => name.endsWith(".png") });
        const lines = stdout.trim().split("\n");
        const sizeMatch = (lines[1] || "").match(/(\d+)x(\d+)/);
        resolve({
          outputPath,
          cached: false,
          width: sizeMatch ? Number(sizeMatch[1]) : null,
          height: sizeMatch ? Number(sizeMatch[2]) : null,
        });
      });
    });
  });

  ipcMain.handle("workspace:get-depth-model", () => {
    const settings = readAppSettings();
    const userPath = settings?.depthModelPath;
    const isCustom = !!(userPath && fs.existsSync(userPath));
    const activePath = isCustom ? userPath : bundledDepthModelPath;
    return {
      path: activePath,
      name: path.basename(activePath),
      isCustom,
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
      path: bundledDepthModelPath,
      name: path.basename(bundledDepthModelPath),
      isCustom: false,
      bundledPath: bundledDepthModelPath,
    };
  });

  return { depthCachePath, resolveDepthModelPath };
}

module.exports = { register, pngSize };
