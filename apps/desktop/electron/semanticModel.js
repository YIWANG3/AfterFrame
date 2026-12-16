// Files, sizes and hashes come from the pinned sidecar manifest, never IPC
// arguments. The renderer may ask to open a picker, never nominate a path.
const path = require("node:path");
const fs = require("node:fs");
const { createHash } = require("node:crypto");
const { Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { requireSpace } = require("./diskSpace");

const directory = (userData) => path.join(userData, "models", "chinese-clip-b16-u8");
const source = (revision) => "https://huggingface.co/Xenova/chinese-clip-vit-base-patch16/resolve/" + revision + "/";

async function readFile(folder, name, size, url, signal) {
  if (folder) {
    let file = path.join(folder, name);
    if (!fs.existsSync(file)) file = path.join(folder, path.basename(name));
    const stat = await fs.promises.stat(file);
    if (!stat.isFile() || stat.size !== size) throw new Error("Invalid model file");
    return fs.createReadStream(file);
  }
  const response = await fetch(url, { signal, credentials: "omit" });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error("Download failed");
  }
  return response.body;
}

async function install({ target, folder, manifest, signal, progress, checkSpace = requireSpace }) {
  const parent = path.dirname(target);
  await fs.promises.mkdir(parent, { recursive: true });
  const total = manifest.files.reduce((sum, [, bytes]) => sum + bytes, 0);
  await checkSpace(parent, total, { background: true });
  const stage = await fs.promises.mkdtemp(path.join(parent, ".clip-"));
  let received = 0;
  try {
    for (const [name, size, digest] of manifest.files) {
      signal.throwIfAborted();
      const stream = await readFile(folder, name, size, source(manifest.revision) + name, signal);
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
  const stat = await fs.promises.lstat(target);
  if (!stat.isDirectory()) throw new Error("Invalid model directory");
  for (const [name] of manifest.files) {
    await fs.promises.rm(path.join(target, path.basename(name)), { force: true });
  }
  await fs.promises.rmdir(target);
}

module.exports = { directory, install, remove, source };
