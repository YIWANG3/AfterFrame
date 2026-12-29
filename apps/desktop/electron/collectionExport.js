const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { copyExclusive } = require("./copyExclusive");
const { targetNames } = require("./fileTransfer");
const { spaceBudget, requireSpace, isSpaceError } = require("./diskSpace");
const originals = require("./media/originalFiles");

const io = fs.promises;
const key = (name) => name.normalize("NFC").toLowerCase();
const identity = (dir) => io.lstat(dir, { bigint: true });
const absent = (err) => { if (err.code !== "ENOENT") throw err; return null; };

// A collection name is a label, never a path. Leave room for a counter
// and a temporary file suffix even on a volume limiting names by byte.
function component(label, maxBytes = 200) {
  let name = label.normalize("NFC").replace(/[<>:"/\\|?*\p{Cc}]/gu, "-").trim();
  name = name.slice(0, maxBytes);
  while (Buffer.byteLength(name) > maxBytes) name = name.slice(0, -1);
  name = name.replace(/[. \uD800-\uDBFF]+$/, "") || "_";
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) ? "_" + name : name;
}

function reserveFolder(name, taken) {
  const base = component(name);
  let value = base;
  for (let n = 2; taken.has(key(value)); n++) value = `${base} ${n}`;
  taken.add(key(value));
  return value;
}

// Build the entire outline before copying. Siblings, both folders and
// files, share a namespace. A RAW pair reserves the same suffix together.
function outline(nodes, base, taken, preset) {
  const children = new Map();
  for (const node of nodes) {
    if (!children.has(node.parent)) children.set(node.parent, []);
    children.get(node.parent).push(node);
  }
  const jobs = [];
  function add(node, parent, name) {
    const dir = { parent, target: path.join(parent.target, name), renamed: name !== node.name, original: node.name };
    jobs.push(dir);
    const used = new Set();
    const folders = (children.get(node.id) || []).map((sub) => [sub, reserveFolder(sub.name, used)]);
    for (const photo of node.photos) {
      const render = preset && ["image", "raw"].includes(photo.type);
      const files = !render && photo.raw ? [photo.path, photo.raw] : [photo.path];
      const labels = files.map((file) => {
        const { name: stem, ext } = path.parse(file);
        const suffix = render ? (preset.format === "png" ? ".png" : ".jpg") : ext && component(ext, 32);
        return component(stem) + suffix;
      });
      const { names, renamed } = targetNames(labels, dir.target, used, () => false);
      files.forEach((source, i) => jobs.push({
        parent: dir, target: path.join(dir.target, names[i]), source, original: source,
        render, raw: photo.type === "raw",
        renamed: renamed || (render ? path.parse(names[i]).name !== path.parse(source).name : names[i] !== path.basename(source)),
      }));
    }
    for (const [sub, childName] of folders) add(sub, dir, childName);
  }
  add(nodes[0], base, reserveFolder(nodes[0].name, taken));
  return jobs;
}

// Only use the destination audited at preview and folders created by this
// run. A different disk, a replaced folder or a late symlink fails closed.
async function verify(dir) {
  if (!dir.stat) throw new Error("Missing export folder");
  const now = await identity(dir.target);
  if (!now.isDirectory() || now.dev !== dir.stat.dev || now.ino !== dir.stat.ino ||
      path.relative(await io.realpath(dir.target), dir.target)) throw new Error("Export folder changed");
}

async function makeDir(dir) {
  await verify(dir.parent);
  await io.mkdir(dir.target);
  const stat = await identity(dir.target);
  await verify({ target: dir.target, stat });
  dir.stat = stat;
}

async function destination(folder, child, catalog) {
  if (!folder || !path.isAbsolute(folder) || (child && (component(child) !== child || /\.afcatalog$/i.test(child)))) return null;
  const target = await io.realpath(folder);
  const library = await io.realpath(catalog);
  const insideLibrary = (candidate) => {
    const rel = path.relative(library, candidate);
    return candidate.split(path.sep).some((part) => /\.afcatalog$/i.test(part)) ||
      (!path.isAbsolute(rel) && rel.split(path.sep)[0] !== "..");
  };
  if (insideLibrary(target)) return null;
  const base = { target, stat: await identity(target) };
  await verify(base);
  if (!child) return base;
  const dir = { target: path.join(target, child), parent: base };
  dir.stat = await identity(dir.target).catch(absent);
  if (dir.stat) {
    if (!dir.stat.isDirectory()) return null;
    dir.target = await io.realpath(dir.target);
    await verify(dir);
  }
  if (insideLibrary(dir.target)) return null;
  return dir;
}

async function measure(jobs) {
  // Many network originals can be offline. Keep only a few probes in flight.
  let bytes = 0;
  let copyBytes = 0;
  for (let i = 0; i < jobs.length; i += 8) {
    await Promise.all(jobs.slice(i, i + 8).map(async (job) => {
      if (!job.source) return;
      const stat = await originals.statOrNull(job.source);
      job.missing = !stat?.isFile();
      if (job.missing) return;
      bytes += stat.size;
      if (!job.render) copyBytes += stat.size;
    }));
  }
  return { bytes, copyBytes };
}

function collectionExporter({ getCatalogState, commands, processAndSave, rawEditSource }) {
  // The renderer holds an opaque ticket and row numbers, never supplies a
  // source file or an output path to a write. One plan per window.
  const plans = new WeakMap();
  async function plan({ sender }, { collectionId, folder, preset }) {
    const catalog = getCatalogState().currentCatalogPath;
    const nodes = await commands.collectionTree(collectionId);
    if (!nodes?.length || !nodes.some((n) => n.photos.length)) return null;
    if (preset && !["jpeg", "png"].includes(preset.format)) throw new Error("Invalid preset");
    const beside = preset?.destination === "source";
    const first = nodes.find((node) => node.photos.length).photos[0].path;
    const base = await destination(beside ? path.dirname(first) : folder, beside && preset.subfolder, catalog);
    if (!base) return { invalid: true };
    const volume = base.stat ? base.target : base.parent.target;
    await io.access(volume, fs.constants.W_OK);
    const names = base.stat ? await io.readdir(volume) : [];
    const jobs = outline(nodes, base, new Set(names.map(key)), preset);
    const { bytes, copyBytes } = await measure(jobs);
    const { available, reserve } = await spaceBudget(volume);
    if (getCatalogState().currentCatalogPath !== catalog) throw new Error("Expired export");
    const full = available < reserve + copyBytes;
    const id = randomUUID();
    plans.set(sender, { id, jobs, catalog, base, preset, full });
    return {
      id, folder: base.target, bytes, available, full,
      rows: jobs.map((job) => ({
        path: path.relative(base.target, job.target), folder: !job.source,
        from: job.renamed ? job.original : null, missing: job.missing,
      })),
    };
  }

  async function write({ sender }, id, index) {
    const state = plans.get(sender);
    if (!state || state.id !== id || state.busy) throw new Error("Expired export");
    if (index === -1) return plans.delete(sender);
    if (state.full || state.catalog !== getCatalogState().currentCatalogPath) throw new Error("Expired export");
    const { base, preset, jobs } = state;
    const job = jobs[index];
    if (!Number.isInteger(index) || !job) throw new Error("Invalid export row");
    if (job.done) return null;
    state.busy = true;
    try {
      if (!base.stat) await makeDir(base);
      if (!job.source) {
        await makeDir(job);
      } else {
        if (!await originals.isFile(job.source)) return "missing";
        const source = job.render && job.raw ? (await rawEditSource({ path: job.source }))?.path : job.source;
        if (!source) return "failed";
        if (getCatalogState().currentCatalogPath !== state.catalog) throw new Error("Expired export");
        await verify(job.parent);
        if (job.render) {
          await requireSpace(job.parent.target);
          await processAndSave({
            sourcePath: source, metadataPath: job.source, gps: await commands.fileLocation(job.source), savePath: job.target, unique: true, exactName: true, quality: preset.quality,
          });
        } else {
          await copyExclusive(source, job.target, { keepTimes: true, sync: true });
        }
      }
      job.done = true;
      return null;
    } catch (error) {
      if (isSpaceError(error)) throw error;
      return error.code === "EEXIST" ? "taken" : "failed";
    } finally {
      state.busy = false;
    }
  }

  return { plan, write };
}

module.exports = { collectionExporter };
