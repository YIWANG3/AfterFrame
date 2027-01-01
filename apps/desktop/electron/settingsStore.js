const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { renameWithRetry, retryInUse, unfinished } = require("./atomicReplace");

const asObject = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});

// For who only looks: {} also where the file can't be read. changeJson() is for who changes it.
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
// put what it has over what a later one wrote meanwhile. `makeFolder`: where there is none yet.
function writeJsonAtomic(filePath, value, { makeFolder = true } = {}) {
  const file = path.resolve(filePath);
  const write = (lastWrites.get(file)?.over || Promise.resolve()).then(() => replaceJson(file, value, makeFolder));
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

// The same, waiting a moment for one in use.
const readJsonInUse = (filePath) => retryInUse(() => readJson(filePath));

const changes = new Set(); // { file, make }: asked for and not made yet, in that order

// What a file has with a change made to it, written whole. Where it is there and can't be read, also
// after a few tries, the change fails: made to nothing it would leave nothing else of the file.
// `turn`: after the change before it. `make` is given what readJson() says and answers at once,
// for a quit meanwhile.
async function changeJson(filePath, turn, make, options) {
  const change = { file: path.resolve(filePath), make };
  changes.add(change);
  try {
    await turn;
    const next = change.make(await readJsonInUse(change.file));
    const written = writeJsonAtomic(change.file, next, options);
    changes.delete(change); // the write's from here on
    await written;
    return next;
  } finally {
    changes.delete(change);
  }
}

const listChanges = new Map(); // file → its last change, over or not

// A list kept whole in a file of its own (the stickers, the logos, the repaint styles): `make`
// answers at once what the file is to have, given what it has (null: nothing yet, or no JSON).
// One change at a time, also after one that failed.
function changeList(filePath, make) {
  const file = path.resolve(filePath);
  const run = changeJson(file, listChanges.get(file), (saved) => {
    const next = make(saved);
    if (!next || typeof next !== "object" || typeof next.then === "function") {
      throw new TypeError("A change to a list must answer what its file is to have, and no promise of it.");
    }
    return next;
  });
  const over = run.catch(() => {}).finally(() => { if (listChanges.get(file) === over) listChanges.delete(file); });
  listChanges.set(file, over);
  return run;
}

// Quitting, after removeUnfinished(): what still waits is written here and now, or not at all.
function finishWrites() {
  const last = new Map([...lastWrites].map(([file, { value }]) => [file, value]));
  for (const { file, make } of changes) {
    try { last.set(file, make(last.has(file) ? last.get(file) : readJson(file))); } catch { /* not made: the file stays */ }
  }
  for (const [file, value] of last) {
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

async function replaceJson(filePath, value, makeFolder) {
  if (makeFolder) await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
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
  if (!value || typeof value !== "object" || Array.isArray(value) || typeof value.then === "function") {
    throw new TypeError("Settings mutator must return an object, and no promise of one.");
  }
  return value;
}

function createSettingsStore({ getAppSettingsPath, logger = console }) {
  if (typeof getAppSettingsPath !== "function") {
    throw new TypeError("getAppSettingsPath must be a function.");
  }

  let appWriteQueue = Promise.resolve();
  const catalogWriteQueues = new Map();

  // What the file last said, for while it can't be read: shown as empty, the shortcuts would be
  // saved without those the user had set before.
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
    const run = changeJson(getAppSettingsPath(), appWriteQueue, (read) => assertSettingsObject(mutateFn(asObject(read))))
      .then((next) => {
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
    // A library moved away, or its drive unplugged, while it is open is not made anew where it was.
    const run = changeJson(catalogSettingsPath(targetCatalog), previous,
      (read) => {
        const current = asObject(read);
        return { version: 1, ...current, ...assertSettingsObject(mutateFn(current)) };
      }, { makeFolder: false });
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
  readJsonInUse,
  changeList,
  finishWrites,
};
