// Both downloads and offline imports stream into private staging directories.
// Nothing becomes loadable until the exact pinned length and SHA-256 match.
const fs = require("node:fs");
const { createHash } = require("node:crypto");
const { Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");

// `begun`: { bytes, hash } of what the file already holds; the stream is the rest.
async function writeVerified(stream, destination, size, digest, signal, advance, begun = null) {
  const hash = begun?.hash || createHash("sha256");
  let bytes = begun?.bytes || 0;
  const verify = new Transform({
    transform(chunk, _encoding, next) {
      bytes += chunk.length;
      if (bytes > size) return next(new Error("Invalid model size"));
      hash.update(chunk);
      advance(chunk.length);
      next(null, chunk);
    },
  });
  await pipeline(stream, verify, fs.createWriteStream(destination, { flags: begun ? "a" : "wx" }), { signal });
  // What came is right as far as it goes: a download can go on from here.
  if (bytes < size) throw Object.assign(new Error("Invalid model digest: incomplete"), { code: "AF_INCOMPLETE" });
  if (hash.digest("hex") !== digest) throw new Error("Invalid model digest");
}

// What an earlier try left of a file, read again so that the digest at the
// end is of the whole.
async function readBegun(file, signal, advance) {
  const hash = createHash("sha256");
  let bytes = 0;
  const handle = await fs.promises.open(file).catch((err) => {
    if (err.code === "ENOENT") return null;
    throw err;
  });
  if (!handle) return { bytes, hash };
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    for (;;) {
      signal.throwIfAborted();
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, bytes);
      if (!bytesRead) return { bytes, hash };
      hash.update(buffer.subarray(0, bytesRead));
      bytes += bytesRead;
      advance(bytesRead);
    }
  } finally {
    await handle.close();
  }
}

module.exports = { readBegun, writeVerified };
