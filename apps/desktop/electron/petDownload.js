// Optional DINOv2. The archive URL, name and digests are compiled into the
// app. The same pins validate a file picked offline and a network response.
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { requireSpace } = require("./diskSpace");
const { pathDigest } = require("./peopleModel");
const { BUNDLED_DINOV2_SMALL: pet } = require("./petModel");
const { writeVerified } = require("./modelFile");

const unpack = promisify(execFile);
const directory = (userData) => path.join(userData, "models", "dinov2-small-" + pet.version + ".mlpackage");

// Only remove our known files. Leave any unrelated entries in the retired
// directory, and never follow a symlink in a package that was moved/edited.
const contents = {
  "Manifest.json": 617,
  Data: { "com.apple.CoreML": { "model.mlmodel": 139394, weights: { "weight.bin": 43271872 } } },
};

function complete(dir, files = contents) {
  if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return false;
  return Object.entries(files).every(([name, size]) => {
    const file = path.join(dir, name);
    if (typeof size === "object") return complete(file, size);
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    return stat?.isFile() && stat.size === size;
  });
}

async function clean(dir, files) {
  if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return;
  for (const [name, size] of Object.entries(files)) {
    const file = path.join(dir, name);
    if (typeof size === "object") await clean(file, size);
    else if (fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) await fs.promises.unlink(file);
  }
  try {
    await fs.promises.rmdir(dir);
  } catch (err) {
    if (err.code !== "ENOTEMPTY") throw err;
  }
}

async function remove(target) {
  const retired = path.join(path.dirname(target), ".pet-retired-" + randomUUID());
  fs.renameSync(target, retired);
  await clean(retired, contents);
}

async function install({ target, archive, signal, progress, fetchFile, checkSpace = requireSpace }) {
  const parent = path.dirname(target);
  await fs.promises.mkdir(parent, { recursive: true });
  for (const name of await fs.promises.readdir(parent)) {
    if (/^\.pet-[A-Za-z0-9]{6}$/.test(name)) {
      await clean(path.join(parent, name), { archive: 1, [pet.model_path]: contents });
    } else if (/^\.pet-retired-[0-9a-f-]{36}$/.test(name)) {
      await clean(path.join(parent, name), contents);
    }
  }
  await checkSpace(parent, pet.archive_bytes + pet.size_bytes, { background: true });
  const stage = await fs.promises.mkdtemp(path.join(parent, ".pet-"));
  try {
    const file = path.join(stage, "archive");
    const pkg = path.join(stage, pet.model_path);
    signal.throwIfAborted();
    let stream;
    if (archive) {
      const stat = await fs.promises.stat(archive);
      if (!stat.isFile() || stat.size !== pet.archive_bytes) throw new Error("Invalid pet archive");
      stream = fs.createReadStream(archive);
    } else {
      const response = await fetchFile(pet.archive_url, { signal, credentials: "omit" });
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw new Error("Download failed");
      }
      stream = response.body;
    }
    let received = 0;
    await writeVerified(stream, file, pet.archive_bytes, pet.archive_sha256, signal, (bytes) => {
      received += bytes;
      progress(received / pet.archive_bytes);
    });
    // Only the exact archive published on the models release reaches tar.
    signal.throwIfAborted();
    await unpack("/usr/bin/tar", ["-xzf", file, "-C", stage], { signal });
    if (!complete(pkg) || (await pathDigest(pkg)).sha256 !== pet.manifest_hash) throw new Error("Invalid pet model");
    signal.throwIfAborted();
    fs.renameSync(pkg, target);
  } finally {
    await fs.promises.rm(stage, { force: true, recursive: true });
  }
}

module.exports = { directory, install, complete, remove, contents };
