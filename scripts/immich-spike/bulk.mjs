// Upload N tiny, distinct JPEGs for the full-sync measurement.
//   node bulk.mjs 20000
// Pauses the thumbnail queue so the server only stores files and reads EXIF.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { api, login, DATA, IDS } from "./lib.mjs";

const N = Number(process.argv[2] || 20000);
const CONC = 6;
const token = await login();

// A 64 px copy of a sample photo; each upload appends a unique tail so the SHA-1 differs.
const tiny = path.join(DATA, "tiny.jpg");
if (!fs.existsSync(tiny)) {
  const ids = JSON.parse(fs.readFileSync(IDS, "utf8"));
  const res = await api("GET", `/assets/${ids["sample-01.jpg"]}/thumbnail?size=preview`, { token, raw: true });
  fs.writeFileSync(`${tiny}.src`, Buffer.from(await res.arrayBuffer()));
  execFileSync("sips", ["-Z", "64", `${tiny}.src`, "--out", tiny]);
}
const base = fs.readFileSync(tiny);

await api("PUT", "/queues/thumbnailGeneration", { token, body: { isPaused: true } });
let next = 0;
let done = 0;
let failed = 0;
const t0 = Date.now();
async function worker() {
  while (next < N) {
    const i = next++;
    const buf = Buffer.concat([base, Buffer.from(`spike-${i}-${crypto.randomUUID()}`)]);
    const when = new Date(Date.UTC(2020, 0, 1) + i * 3600_000).toISOString();
    const form = new FormData();
    form.append("assetData", new Blob([buf]), `bulk-${i}.jpg`);
    form.append("fileCreatedAt", when);
    form.append("fileModifiedAt", when);
    try { await api("POST", "/assets", { token, body: form }); done++; } catch (e) { failed++; if (failed < 3) console.log(e.message); }
    if ((done + failed) % 2000 === 0) console.log(done + failed, "in", ((Date.now() - t0) / 1000).toFixed(0), "s");
  }
}
await Promise.all(Array.from({ length: CONC }, worker));
console.log(`uploaded ${done}, failed ${failed}, ${(Date.now() - t0) / 1000}s`);
