// Phase-0 probes: auth vs sync, full + incremental sync, image sizes, write-back.
//   node probe.mjs [file name to check image sizes for…]
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { api, login, syncStream, ackAll, countByType, upload, sha1File, DATA, IDS } from "./lib.mjs";

const OUT = path.join(DATA, "out");
fs.mkdirSync(OUT, { recursive: true });
const ids = JSON.parse(fs.readFileSync(IDS, "utf8"));
const token = await login();

const TYPES = ["AuthUsersV2", "AssetsV2", "AssetExifsV1", "AlbumsV2", "AlbumToAssetsV1", "StacksV1", "PeopleV1", "AssetFacesV3", "AssetMetadataV1", "AssetOcrV1", "AssetEditsV1"];
const log = (...a) => console.log(...a);
const section = (t) => log(`\n=== ${t}`);

async function step(label) {
  const s = await syncStream(token, TYPES);
  await ackAll(token, s.lines);
  log(`[sync after ${label}]`, JSON.stringify(countByType(s.lines)));
  return s.lines;
}

section("1. API key vs sync stream");
const key = await api("POST", "/api-keys", { token, body: { name: "spike-all", permissions: ["all"] } });
try {
  await api("POST", "/sync/stream", { apiKey: key.secret, body: { types: ["AssetsV2"] } });
  log("API key: sync/stream ACCEPTED");
} catch (e) { log("API key: sync/stream rejected ->", e.status, JSON.stringify(e.data)); }
const narrow = await api("POST", "/api-keys", { token, body: { name: "spike-view", permissions: ["asset.view"] } });
const r1 = await api("GET", `/assets/${ids["sample-01.jpg"]}/thumbnail`, { apiKey: narrow.secret, raw: true });
const r2 = await api("GET", `/assets/${ids["sample-01.jpg"]}`, { apiKey: narrow.secret, raw: true });
log("asset.view-only key: thumbnail", r1.status, "| asset detail", r2.status);

section("2. Full sync with a login session");
const full = await syncStream(token, TYPES, { reset: true });
log(`lines ${full.lines.length}, ${full.bytes} bytes, ${full.ms.toFixed(0)} ms`);
log("by type", JSON.stringify(countByType(full.lines)));
log("AssetV2 sample", JSON.stringify(full.lines.find((l) => l.type === "AssetV2")?.data));
log("AssetExifV1 sample", JSON.stringify(full.lines.find((l) => l.type === "AssetExifV1" && l.data.make)?.data));
log("acked types", await ackAll(token, full.lines));
await step("ack (should be empty apart from markers)");

section("3. Image sizes");
const sizeOf = (file) => {
  const o = execFileSync("sips", ["-g", "pixelWidth", "-g", "pixelHeight", "-g", "format", file]).toString();
  const g = (k) => (o.match(new RegExp(`${k}: (\\S+)`)) || [])[1];
  return `${g("pixelWidth")}x${g("pixelHeight")} ${g("format")}`;
};
const sizeNames = process.argv.slice(2).length ? process.argv.slice(2) : ["sample-01.jpg", "luna-evening.dng", "iphone-style.heic"];
for (const name of sizeNames) {
  for (const size of ["thumbnail", "preview", "fullsize"]) {
    const res = await api("GET", `/assets/${ids[name]}/thumbnail?size=${size}`, { token, raw: true });
    const buf = Buffer.from(await res.arrayBuffer());
    const f = path.join(OUT, `${name}.${size}`);
    fs.writeFileSync(f, buf);
    log(`${name} ${size}: ${res.status} ${res.headers.get("content-type")} ${buf.length}B ${res.ok ? sizeOf(f) : ""} cache=${res.headers.get("cache-control")}`);
  }
  const o = await api("GET", `/assets/${ids[name]}/original`, { token, raw: true });
  const ob = Buffer.from(await o.arrayBuffer());
  log(`${name} original: ${o.status} ${o.headers.get("content-type")} ${ob.length}B`);
}

section("4. Rating / favorite / description");
const a1 = ids["sample-01.jpg"];
await api("PUT", "/assets", { token, body: { ids: [a1], rating: 4, description: "spike description" } });
let lines = await step("rating+description");
log("  ", JSON.stringify(lines.filter((l) => l.type === "AssetExifV1").map((l) => ({ rating: l.data.rating, description: l.data.description }))));
await api("PUT", "/assets", { token, body: { ids: [a1], isFavorite: true } });
await step("favorite");

section("5. Tags");
const before = await api("GET", `/assets/${ids["sample-02.jpg"]}`, { token });
const tags = await api("PUT", "/tags", { token, body: { tags: ["天气/晴", "地点/海边"] } });
log("upserted tags", JSON.stringify(tags.map((t) => ({ value: t.value, hasParent: Boolean(t.parentId) }))));
await step("tag create");
await new Promise((r) => setTimeout(r, 1100));
await api("PUT", "/tags/assets", { token, body: { assetIds: [ids["sample-02.jpg"]], tagIds: [tags[0].id] } });
const after = await api("GET", `/assets/${ids["sample-02.jpg"]}`, { token });
log("asset updatedAt changed by tagging:", before.updatedAt !== after.updatedAt);
log("asset tags", JSON.stringify(after.tags?.map((t) => t.value)));
await step("tag asset");
log("GET /tags", JSON.stringify((await api("GET", "/tags", { token })).map((t) => t.value)));

section("6. Albums");
const album = await api("POST", "/albums", { token, body: { albumName: "Spike album", assetIds: [ids["sample-03.jpg"], ids["sample-04.jpg"]] } });
await step("album create");
await api("PUT", `/albums/${album.id}/assets`, { token, body: { ids: [ids["sample-05.jpg"]] } });
await step("album add");
await api("DELETE", `/albums/${album.id}/assets`, { token, body: { ids: [ids["sample-05.jpg"]] } });
await step("album remove");

section("7. Key-value metadata");
await api("PUT", `/assets/${ids["sample-06.jpg"]}/metadata`, { token, body: { items: [{ key: "afterframe", value: { palette: ["#aabbcc"], caption: "spike" } }] } });
lines = await step("metadata upsert");
log("  ", JSON.stringify(lines.filter((l) => l.type === "AssetMetadataV1").map((l) => l.data)));

section("8. Stack RAW + JPG");
const stack = await api("POST", "/stacks", { token, body: { assetIds: [ids["sample-07.jpg"], ids["luna-evening.dng"]] } });
log("stack primary", stack.primaryAssetId === ids["sample-07.jpg"] ? "= first id" : "other");
await step("stack create");

section("9. People and faces");
const person = await api("POST", "/people", { token, body: { name: "Spike person" } });
await step("person create");
const detail = await api("GET", `/assets/${ids["sample-08.jpg"]}`, { token });
await api("POST", "/faces", { token, body: { assetId: detail.id, personId: person.id, x: 10, y: 10, width: 100, height: 100, imageWidth: detail.width, imageHeight: detail.height } });
lines = await step("face create");
log("  ", JSON.stringify(lines.filter((l) => l.type.startsWith("AssetFace")).map((l) => l.data)));
await api("PUT", `/people/${person.id}`, { token, body: { name: "Renamed person" } });
await step("person rename");

section("10. Trash and restore");
await api("DELETE", "/assets", { token, body: { ids: [ids["sample-09.jpg"]] } });
lines = await step("trash");
log("  ", JSON.stringify(lines.filter((l) => l.type.startsWith("Asset")).map((l) => ({ type: l.type, deletedAt: l.data.deletedAt }))));
await api("POST", "/trash/restore/assets", { token, body: { ids: [ids["sample-09.jpg"]] } });
await step("restore");

section("11. Upload a derived file and stack it");
const derived = path.join(OUT, "derived.jpg");
fs.copyFileSync(path.join(OUT, "sample-01.jpg.preview"), derived);
const up = await upload(derived, { token, checksum: sha1File(derived) });
await api("POST", "/stacks", { token, body: { assetIds: [ids["sample-01.jpg"], up.id] } });
await step("derived upload + stack");
