// Both downloads and offline imports stream into private staging directories.
// Nothing becomes loadable until the exact pinned length and SHA-256 match.
const fs = require("node:fs");
const { createHash } = require("node:crypto");
const { Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");

async function writeVerified(stream, destination, size, digest, signal, advance) {
  const hash = createHash("sha256");
  let bytes = 0;
  const verify = new Transform({
    transform(chunk, _encoding, next) {
      bytes += chunk.length;
      if (bytes > size) return next(new Error("Invalid model size"));
      hash.update(chunk);
      advance(chunk.length);
      next(null, chunk);
    },
  });
  await pipeline(stream, verify, fs.createWriteStream(destination, { flags: "wx" }), { signal });
  if (bytes !== size || hash.digest("hex") !== digest) throw new Error("Invalid model digest");
}

module.exports = { writeVerified };
