// Files, sizes and hashes come from the pinned sidecar manifest, never IPC
// arguments. The renderer may ask to open a picker, never nominate a path.
const path = require("node:path");
const fs = require("node:fs");
const { createHash, randomUUID } = require("node:crypto");
const { Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { requireSpace } = require("./diskSpace");

const directory = (userData) => path.join(userData, "models", "chinese-clip-b16-u8");
const source = (revision) => "https://huggingface.co/Xenova/chinese-clip-vit-base-patch16/resolve/" + revision + "/";

async function readFile(folder, name, size, url, signal, fetchFile) {
  if (folder) {
    let file = path.join(folder, name);
    if (!fs.existsSync(file)) file = path.join(folder, path.basename(name));
    const stat = await fs.promises.stat(file);
    if (!stat.isFile() || stat.size !== size) throw new Error("Invalid model file");
    return fs.createReadStream(file);
  }
  const response = await fetchFile(url, { signal, credentials: "omit" });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error("Download failed");
  }
  return response.body;
}

// Only touch our two known files, never follow a link or recursively
// remove an unknown directory. Preserve unrelated files (e.g. Finder's
// .DS_Store) outside the active path so they cannot block a reinstall.
async function clean(dir, manifest) {
  if (!(await fs.promises.lstat(dir)).isDirectory()) return;
  for (const [name] of manifest.files) {
    const file = path.join(dir, path.basename(name));
    try {
      await fs.promises.unlink(file);
    } catch (err) {
      if (err.code !== "ENOENT" && !(await fs.promises.lstat(file)).isDirectory()) throw err;
    }
  }
  try {
    await fs.promises.rmdir(dir);
  } catch (err) {
    if (!["ENOTEMPTY", "EEXIST"].includes(err.code)) throw err;
  }
}

async function install({ target, folder, manifest, signal, progress, checkSpace = requireSpace, fetchFile = fetch }) {
  const parent = path.dirname(target);
  await fs.promises.mkdir(parent, { recursive: true });
  // An interrupted install can outlive the main process. Only one install
  // can be active per profile. Clean its leftovers before reserving space.
  for (const name of await fs.promises.readdir(parent)) {
    if (/^\.clip-(?:[A-Za-z0-9]{6}|retired-[0-9a-f-]{36})$/.test(name)) {
      await clean(path.join(parent, name), manifest).catch(() => {});
    }
  }
  const total = manifest.files.reduce((sum, [, bytes]) => sum + bytes, 0);
  await checkSpace(parent, total, { background: true });
  const stage = await fs.promises.mkdtemp(path.join(parent, ".clip-"));
  let received = 0;
  try {
    for (const [name, size, digest] of manifest.files) {
      signal.throwIfAborted();
      const stream = await readFile(folder, name, size, source(manifest.revision) + name, signal, fetchFile);
      const hash = createHash("sha256");
      let bytes = 0;
      const verify = new Transform({
        transform(chunk, _encoding, next) {
          bytes += chunk.length;
          if (bytes > size) return next(new Error("Invalid model size"));
          hash.update(chunk);
          received += chunk.length;
          progress(received / total);
          next(null, chunk);
        },
      });
      const file = path.join(stage, path.basename(name));
      await pipeline(stream, verify, fs.createWriteStream(file, { flags: "wx" }), { signal });
      if (bytes !== size || hash.digest("hex") !== digest) throw new Error("Invalid model digest");
    }
    signal.throwIfAborted();
    await fs.promises.rename(stage, target);
  } finally {
    await fs.promises.rm(stage, { force: true, recursive: true });
  }
}

async function remove(target, manifest) {
  // Detach atomically before yielding. Existing users are checked by
  // the caller immediately before this rename. Keep non-directory
  // obstructions too, without modifying their contents or link targets.
  const retired = path.join(path.dirname(target), ".clip-retired-" + randomUUID());
  fs.renameSync(target, retired);
  await clean(retired, manifest);
}

module.exports = { directory, install, remove, source };
