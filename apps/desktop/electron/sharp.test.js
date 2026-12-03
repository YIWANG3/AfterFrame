// A file replaced on disk while the app runs is read again (./sharp.js): with
// libvips's operation cache on, a WebP or an SVG that had been opened once kept
// answering with its old size and pixels, and the files stayed open.

const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const sharp = require("./sharp");

async function tempDir(t) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-sharp-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  return dir;
}

function encode(format, width, height, background) {
  if (format === "svg") {
    return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="${background}"/></svg>`);
  }
  return sharp({ create: { width, height, channels: 3, background } }).toFormat(format).toBuffer();
}

// Both ways a program replaces a photo: over the same file, and by renaming a
// new one onto it (most editors).
const REPLACE = {
  rewrite: (file, bytes) => fs.writeFileSync(file, bytes),
  rename: (file, bytes) => {
    fs.writeFileSync(`${file}.new`, bytes);
    fs.renameSync(`${file}.new`, file);
  },
};

// The ways main reads a photo by its path: the header, the pixels in order
// (a save) and a smaller copy (a thumbnail). Each answers with the size, and
// the last two with the colour.
const READ = {
  metadata: async (file) => {
    const { width, height } = await sharp(file, { limitInputPixels: false }).metadata();
    return { landscape: width > height };
  },
  pixels: async (file) => {
    const { data, info } = await sharp(file, { limitInputPixels: false, sequentialRead: true }).raw().toBuffer({ resolveWithObject: true });
    return { landscape: info.width > info.height, red: data[0] > 128 };
  },
  thumbnail: async (file) => {
    const { data, info } = await sharp(file, { limitInputPixels: false })
      .resize({ width: 60, height: 60, fit: "inside" }).raw().toBuffer({ resolveWithObject: true });
    return { landscape: info.width > info.height, red: data[0] > 128 };
  },
};

for (const format of ["webp", "jpeg", "png", "gif", "avif", "tiff", "svg"]) {
  for (const [how, replace] of Object.entries(REPLACE)) {
    test(`a ${format} replaced on disk (${how}) is read again`, async (t) => {
      const dir = await tempDir(t);
      for (const [name, read] of Object.entries(READ)) {
        const file = path.join(dir, `${name}.${format}`);
        fs.writeFileSync(file, await encode(format, 600, 400, "#ff0000"));
        const before = await read(file);
        assert.equal(before.landscape, true, `${name} before`);
        replace(file, await encode(format, 400, 600, "#0000ff"));
        const after = await read(file);
        assert.equal(after.landscape, false, `${name}: still the old size`);
        if ("red" in before) assert.deepEqual([before.red, after.red], [true, false], `${name}: still the old pixels`);
      }
    });
  }
}

// How many of `dir`'s files this process holds, as a descriptor or as a memory
// mapping (libvips maps a JPEG and closes its descriptor), or null where there
// is no way to count them.
function heldFiles(dir) {
  const name = path.basename(dir);
  if (process.platform === "darwin") {
    const list = execFileSync("/usr/sbin/lsof", ["-nP", "-p", String(process.pid)], { encoding: "utf8" });
    return list.split("\n").filter((line) => line.includes(name)).length;
  }
  if (process.platform === "linux") {
    const descriptors = fs.readdirSync("/proc/self/fd").map((fd) => {
      try {
        return fs.readlinkSync(`/proc/self/fd/${fd}`);
      } catch {
        return ""; // the one readdir itself used
      }
    });
    const maps = fs.readFileSync("/proc/self/maps", "utf8").split("\n");
    return [...descriptors, ...maps].filter((line) => line.includes(name)).length;
  }
  return null;
}

// Windows refuses to rename, rewrite or delete a file that is held.
for (const format of ["webp", "jpeg", "png", "tiff"]) {
  test(`no ${format} is held once it has been read`, async (t) => {
    const dir = await tempDir(t);
    const files = [];
    for (let i = 0; i < 12; i += 1) {
      const file = path.join(dir, `${i}.${format}`);
      fs.writeFileSync(file, await encode(format, 600, 400, "#ff0000"));
      files.push(file);
    }
    for (const [name, read] of Object.entries(READ)) {
      for (const file of files) await read(file);
      const held = heldFiles(dir);
      if (held !== null) assert.equal(held, 0, name);
    }
    for (const file of files) {
      fs.writeFileSync(file, "replaced");
      fs.renameSync(file, `${file}.moved`);
      fs.rmSync(`${file}.moved`);
    }
  });
}
