// The optional model that finds photos by what they show. Its files, sizes and
// hashes come from the pinned sidecar manifest (picture_model.py), never IPC
// arguments. The renderer may ask to open a picker, never nominate a path.
//
// It is 1.5 GB. A download that was stopped or cut off goes on where it was,
// in this session or the next: what there is waits next to the model's folder
// until the user finishes it or throws it away.
const path = require("node:path");
const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const { readBegun, writeVerified } = require("./modelFile");
const { requireSpace } = require("./diskSpace");

const STALLED_MS = 60_000;
const TRIES = 4;

const directory = (userData) => path.join(userData, "models", "siglip2-base-patch16-224");
const source = (revision) => "https://huggingface.co/onnx-community/siglip2-base-patch16-224-ONNX/resolve/" + revision + "/";
const stageOf = (target, manifest) => path.join(path.dirname(target), ".picture-" + String(manifest.revision).slice(0, 12));
const total = (manifest) => manifest.files.reduce((sum, [, bytes]) => sum + bytes, 0);

function sizeOf(file) {
  try {
    const stat = fs.lstatSync(file);
    return stat.isFile() ? stat.size : 0;
  } catch {
    return 0;
  }
}

/** Of a download that was stopped, how much there is: 0 to 1. */
function begun(target, manifest) {
  const stage = stageOf(target, manifest);
  const bytes = manifest.files.reduce((sum, [name, size]) => {
    const file = path.join(stage, path.basename(name));
    return sum + Math.min(size, sizeOf(file) || sizeOf(file + ".part"));
  }, 0);
  return bytes / total(manifest);
}

// Only touch our own known files, never follow a link or recursively
// remove an unknown directory. Preserve unrelated files (e.g. Finder's
// .DS_Store) outside the active path so they cannot block a reinstall.
async function clean(dir, manifest) {
  if (!(await fs.promises.lstat(dir)).isDirectory()) return;
  for (const [name] of manifest.files) {
    for (const file of [path.join(dir, path.basename(name)), path.join(dir, path.basename(name) + ".part")]) {
      try {
        await fs.promises.unlink(file);
      } catch (err) {
        if (err.code !== "ENOENT" && !(await fs.promises.lstat(file)).isDirectory()) throw err;
      }
    }
  }
  try {
    await fs.promises.rmdir(dir);
  } catch (err) {
    if (!["ENOTEMPTY", "EEXIST"].includes(err.code)) throw err;
  }
}

const discard = (target, manifest) => clean(stageOf(target, manifest), manifest).catch((err) => {
  if (err.code !== "ENOENT") throw err;
});

async function copied(folder, name, size) {
  let file = path.join(folder, name);
  if (!fs.existsSync(file)) file = path.join(folder, path.basename(name));
  const stat = await fs.promises.stat(file);
  if (!stat.isFile() || stat.size !== size) throw new Error("Invalid model file");
  return fs.createReadStream(file);
}

// One file, from where it stopped. `progress` takes back what turns out to be
// of no use, so it is told how much of the file there is, not how much came.
async function download({ part, name, size, digest, url, signal, progress, fetchFile }) {
  for (let left = TRIES; ; left--) {
    let bytes = 0;
    const advance = (count) => progress(bytes += count);
    const connection = new AbortController();
    let stalled;
    const alive = (count = 0) => {
      clearTimeout(stalled);
      stalled = setTimeout(() => connection.abort(new Error("Download stalled")), STALLED_MS);
      if (count) advance(count);
    };
    try {
      let before = await readBegun(part, signal, advance);
      if (before.bytes >= size) {
        if (before.bytes === size && before.hash.digest("hex") === digest) return;
        await fs.promises.unlink(part);
        continue;
      }
      alive();
      const all = AbortSignal.any([signal, connection.signal]);
      const response = await fetchFile(url + name, {
        signal: all, credentials: "omit", ...(before.bytes ? { headers: { Range: `bytes=${before.bytes}-` } } : {}),
      });
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw new Error("Download failed");
      }
      if (before.bytes && response.status !== 206) {
        // A mirror that sends the whole file again.
        await fs.promises.unlink(part);
        before = null;
        progress(bytes = 0);
      }
      await writeVerified(response.body, part, size, digest, all, alive, before);
      return;
    } catch (err) {
      signal.throwIfAborted();
      if (/Invalid model (?:size|digest)/.test(err.message) && err.code !== "AF_INCOMPLETE") {
        await fs.promises.rm(part, { force: true });
        throw err;
      }
      if (left <= 1) throw err;
      await new Promise((resolve) => { setTimeout(resolve, 500 * (TRIES - left + 1)); });
    } finally {
      clearTimeout(stalled);
    }
  }
}

async function install({ target, folder, manifest, signal, progress, checkSpace = requireSpace, fetchFile = fetch }) {
  const parent = path.dirname(target);
  const stage = stageOf(target, manifest);
  await fs.promises.mkdir(parent, { recursive: true });
  await sweep(parent, manifest, path.basename(stage));
  if (folder) await discard(target, manifest);
  const size = total(manifest);
  await checkSpace(parent, Math.round(size * (1 - begun(target, manifest))), { background: true });
  await fs.promises.mkdir(stage, { recursive: true });
  let done = 0;
  try {
    for (const [name, bytes, digest] of manifest.files) {
      signal.throwIfAborted();
      const file = path.join(stage, path.basename(name));
      const part = file + ".part";
      const report = (count) => progress((done + count) / size);
      if (folder) {
        let count = 0;
        await writeVerified(await copied(folder, name, bytes), part, bytes, digest, signal, (more) => report(count += more));
        await fs.promises.rename(part, file);
      } else if (sizeOf(file) !== bytes) {
        await download({ part, name, size: bytes, digest, url: source(manifest.revision), signal, progress: report, fetchFile });
        await fs.promises.rename(part, file);
      }
      done += bytes;
      progress(done / size);
    }
    signal.throwIfAborted();
    await fs.promises.rename(stage, target);
  } catch (err) {
    if (folder) await discard(target, manifest); // a copy starts over
    throw err;
  }
}

// Leftovers of installs and removals the app did not live to finish.
async function sweep(parent, manifest, current) {
  for (const name of await fs.promises.readdir(parent)) {
    if (name !== current && /^\.picture-(?:[0-9a-f]{12}|retired-[0-9a-f-]{36})$/.test(name)) await clean(path.join(parent, name), manifest).catch(() => {});
  }
}

// What is left of the model before this one, which nothing reads any more:
// 200 MB the settings no longer show.
const OLD = /^(?:chinese-clip-b16-u8|\.clip-(?:[A-Za-z0-9]{6}|retired-[0-9a-f-]{36}))$/;
const OLD_FILES = { files: [["model_uint8.onnx"], ["tokenizer.json"]] };
async function removeOld(userData) {
  const parent = path.dirname(directory(userData));
  for (const name of await fs.promises.readdir(parent).catch(() => [])) {
    if (OLD.test(name)) await clean(path.join(parent, name), OLD_FILES).catch(() => {});
  }
}

async function remove(target, manifest) {
  // Detach atomically before yielding. Existing users are checked by
  // the caller immediately before this rename. Keep non-directory
  // obstructions too, without modifying their contents or link targets.
  const retired = path.join(path.dirname(target), ".picture-retired-" + randomUUID());
  fs.renameSync(target, retired);
  await clean(retired, manifest);
}

module.exports = { begun, directory, discard, install, remove, removeOld, source };
