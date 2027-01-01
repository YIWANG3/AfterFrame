const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { renameWithRetry, retryInUse, unfinished } = require("./atomicReplace");

const asObject = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});

// For who only looks: {} also where the file can't be read. A change starts from readToChange().
function readJsonObject(filePath) {
  if (!filePath) return {};
  try {
    return asObject(JSON.parse(fs.readFileSync(filePath, "utf-8")));
  } catch {
    return {};
  }
}

const lastWrites = new Map(); // file → its last write { value, over }, until that is over

// One file's writes go in the order they were asked for: one that has to try again would else
// put what it has over what a later one wrote meanwhile.
function writeJsonAtomic(filePath, value) {
  const file = path.resolve(filePath);
  const write = (lastWrites.get(file)?.over || Promise.resolve()).then(() => replaceJson(file, value));
  const last = {
    value,
    over: write.catch(() => {}).finally(() => { if (lastWrites.get(file) === last) lastWrites.delete(file); }),
  };
  lastWrites.set(file, last);
  return write;
}

// What a file is asked to have last, as a write can wait a second, or has: null where there is
// none, or no JSON in it. One in use is an error, for nobody to write "none" over it.
function readJson(filePath) {
  const waiting = lastWrites.get(path.resolve(filePath));
  if (waiting) return JSON.parse(textOf(waiting.value));
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf-8"));
  } catch (error) {
    if (error.code && error.code !== "ENOENT") throw error;
    return null;
  }
}

// The settings a change is made to, and written whole with it. Where they are there and can't be
// read, also after a few tries, the change fails: made to {} it would leave nothing else of them.
const readToChange = async (filePath) => asObject(await retryInUse(() => readJson(filePath)));

// Quitting, after removeUnfinished(): what still waits is written here and now, or not at all.
function finishWrites() {
  for (const [file, { value }] of lastWrites) {
    const temporaryPath = temporaryPathFor(file);
    try {
      fs.writeFileSync(temporaryPath, textOf(value), { flag: "wx", mode: 0o600 });
      fs.renameSync(temporaryPath, file);
    } catch {
      try { fs.rmSync(temporaryPath, { force: true }); } catch { /* nothing more to do for it */ }
    }
  }
}

const textOf = (value) => `${JSON.stringify(value, null, 2)}\n`;
const temporaryPathFor = (file) => path.join(
  path.dirname(file),
  `.${path.basename(file)}.${process.pid}.${crypto.randomUUID()}.tmp`,
);

async function replaceJson(filePath, value) {
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = temporaryPathFor(filePath);
  let handle = null;
  unfinished.add(temporaryPath);
  try {
    handle = await fs.promises.open(temporaryPath, "wx", 0o600);
    await handle.writeFile(textOf(value), "utf-8");
    await handle.sync();
    await handle.close();
    handle = null;
    // Refused on Windows while anything has the old file open, the app's own read included.
    await renameWithRetry(temporaryPath, filePath);
  } catch (error) {
    if (handle) {
      try { await handle.close(); } catch { /* best-effort cleanup */ }
    }
    try { await fs.promises.rm(temporaryPath, { force: true }); } catch { /* best-effort cleanup */ }
    throw error;
  } finally {
    unfinished.delete(temporaryPath);
  }
}

function assertSettingsObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("Settings mutator must return an object.");
  }
  return value;
}

function createSettingsStore({ getAppSettingsPath, logger = console }) {
  if (typeof getAppSettingsPath !== "function") {
    throw new TypeError("getAppSettingsPath must be a function.");
  }

  let appWriteQueue = Promise.resolve();
  const catalogWriteQueues = new Map();

  // What the file last said, for while it can't be read: a list that is read here, added to and
  // saved (the LUT folders, the shortcuts) would else lose what was in it.
  let lastText = "{}";

  function readAppSettings() {
    const file = getAppSettingsPath();
    try {
      lastText = fs.readFileSync(file, "utf-8");
    } catch (error) {
      if (error.code === "ENOENT") lastText = "{}";
    }
    try {
      return asObject(JSON.parse(lastText));
    } catch {
      return {};
    }
  }

  function updateAppSettings(mutateFn) {
    const run = appWriteQueue.then(async () => {
      const current = await readToChange(getAppSettingsPath());
      const next = assertSettingsObject(await mutateFn(current));
      await writeJsonAtomic(getAppSettingsPath(), next);
      lastText = textOf(next);
      return next;
    });
    appWriteQueue = run.catch((error) => {
      logger.error?.("[settings] write failed:", error?.message || error);
    });
    return run;
  }

  // Resolves once the updates queued so far have been written (or have
  // failed, which is logged and never rejects here). readAppSettings() reads
  // the file as it is: a caller that must see a change just made waits first.
  function appSettingsWritten() {
    return appWriteQueue;
  }

  function catalogSettingsPath(catalogPath) {
    return catalogPath ? path.join(path.resolve(catalogPath), "settings.json") : null;
  }

  function readCatalogSettings(catalogPath) {
    return readJsonObject(catalogSettingsPath(catalogPath));
  }

  function updateCatalogSettings(catalogPath, mutateFn) {
    const targetCatalog = catalogPath ? path.resolve(catalogPath) : null;
    if (!targetCatalog) {
      return Promise.reject(new Error("Open a catalog before changing catalog settings."));
    }
    const previous = catalogWriteQueues.get(targetCatalog) || Promise.resolve();
    const run = previous.then(async () => {
      const current = await readToChange(catalogSettingsPath(targetCatalog));
      const mutation = assertSettingsObject(await mutateFn(current));
      const next = { version: 1, ...current, ...mutation };
      await writeJsonAtomic(catalogSettingsPath(targetCatalog), next);
      return next;
    });
    const settled = run.catch((error) => {
      logger.error?.("[catalog-settings] write failed:", error?.message || error);
    }).finally(() => {
      if (catalogWriteQueues.get(targetCatalog) === settled) {
        catalogWriteQueues.delete(targetCatalog);
      }
    });
    catalogWriteQueues.set(targetCatalog, settled);
    return run;
  }

  return {
    readAppSettings,
    updateAppSettings,
    appSettingsWritten,
    readCatalogSettings,
    updateCatalogSettings,
  };
}

module.exports = {
  createSettingsStore,
  writeJsonAtomic,
  readJson,
  finishWrites,
};
