// Create the throwaway admin, turn machine learning off, upload the samples.
//   node setup.mjs <repo root> [extra files…]
// Extra files (real camera RAWs, videos) are uploaded too.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { api, CREDS, IDS, login, upload, sha1File, waitQueuesIdle } from "./lib.mjs";

const [REPO, ...extra] = process.argv.slice(2);
if (!REPO) throw new Error("usage: node setup.mjs <repo root> [extra files…]");
if (!fs.existsSync(CREDS)) {
  const c = { email: "spike@example.test", password: crypto.randomBytes(12).toString("hex"), name: "Spike" };
  await api("POST", "/auth/admin-sign-up", { body: c });
  fs.writeFileSync(CREDS, JSON.stringify(c, null, 2));
}
const token = await login();
console.log("login ok");

const config = await api("GET", "/system-config", { token });
config.machineLearning.enabled = false;
await api("PUT", "/system-config", { token, body: config });
console.log("machine learning disabled");

const samples = path.join(REPO, "apps/desktop/sample-photos");
const files = [
  ...fs.readdirSync(samples).filter((n) => n.endsWith(".jpg")).map((n) => path.join(samples, n)),
  path.join(REPO, "apps/desktop/e2e/fixtures/raw/luna-evening.dng"),
  path.join(REPO, "apps/desktop/e2e/fixtures/raw/luna-morning.dng"),
  path.join(REPO, "apps/desktop/e2e/fixtures/heic/iphone-style.heic"),
  ...extra,
];
const ids = fs.existsSync(IDS) ? JSON.parse(fs.readFileSync(IDS, "utf8")) : {};
for (const f of files) {
  const r = await upload(f, { token, checksum: sha1File(f) });
  ids[path.basename(f)] = r.id;
  console.log(r.status, path.basename(f));
}
const again = await upload(files[0], { token, checksum: sha1File(files[0]) });
console.log("re-upload same file ->", again.status);
fs.writeFileSync(IDS, JSON.stringify(ids, null, 2));
const ms = await waitQueuesIdle(token, ["metadataExtraction", "thumbnailGeneration", "sidecar"]);
console.log("queues idle after", ms, "ms");
