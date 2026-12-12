#!/usr/bin/env node
// Write sample-photos/manifest.json from the sample photos themselves. The
// desktop app reads only the file names; the site's demos read the rest.
// (The try page's own photos: scripts/web-photos.mjs.)
//
//   node scripts/sample-manifest.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { manifestEntry, readExif } from "./lib/photo-metadata.mjs";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "sample-photos");

const manifest = {};
for (const name of fs.readdirSync(DIR).filter((f) => /\.jpe?g$/i.test(f)).sort()) {
  const file = path.join(DIR, name);
  manifest[name] = manifestEntry(await readExif(file), await sharp(file).metadata());
}
fs.writeFileSync(path.join(DIR, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`sample-manifest: ${Object.keys(manifest).length} photos`);
