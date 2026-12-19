// Time a full sync, an incremental one, and plain paging for comparison.
import { api, login, syncStream, ackAll, countByType, waitQueuesIdle } from "./lib.mjs";

const token = await login();
const ms = await waitQueuesIdle(token, ["metadataExtraction", "sidecar"], 900000);
console.log("metadata queues idle after", (ms / 1000).toFixed(0), "s more");
const TYPES = ["AuthUsersV2", "AssetsV2", "AssetExifsV1", "AlbumsV2", "AlbumToAssetsV1", "StacksV1", "PeopleV1", "AssetFacesV3", "AssetMetadataV1", "AssetOcrV1"];
for (let run = 1; run <= 2; run++) {
  const m0 = process.memoryUsage().rss;
  const s = await syncStream(token, TYPES, { reset: true });
  console.log(`full sync #${run}: ${s.lines.length} lines, ${(s.bytes / 1e6).toFixed(1)} MB, ${(s.ms / 1000).toFixed(2)} s, rss +${((process.memoryUsage().rss - m0) / 1e6).toFixed(0)} MB`, JSON.stringify(countByType(s.lines)));
  if (run === 2) {
    const t = performance.now();
    await ackAll(token, s.lines);
    const inc = await syncStream(token, TYPES);
    console.log(`ack + incremental: ${inc.lines.length} lines, ${(performance.now() - t).toFixed(0)} ms`);
  }
}
const t1 = performance.now();
let n = 0;
let page = 1;
while (page) {
  const r = await api("POST", "/search/metadata", { token, body: { size: 1000, page, withExif: true } });
  n += r.assets.items.length;
  page = r.assets.nextPage ? Number(r.assets.nextPage) : 0;
}
console.log(`search/metadata paging (no sync): ${n} assets in ${((performance.now() - t1) / 1000).toFixed(2)} s`);
