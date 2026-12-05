// What a tag change leaves in the sync stream (tags themselves are not in it).
import fs from "node:fs";
import { api, login, syncStream, ackAll, waitQueuesIdle, IDS } from "./lib.mjs";

const ids = JSON.parse(fs.readFileSync(IDS, "utf8"));
const name = Object.fromEntries(Object.entries(ids).map(([k, v]) => [v, k]));
const token = await login();
const TYPES = ["AssetsV2", "AssetExifsV1", "AssetMetadataV1"];
const JOBS = ["metadataExtraction", "sidecar"];
const drain = async (label) => {
  const s = await syncStream(token, TYPES);
  await ackAll(token, s.lines);
  const seen = s.lines.filter((l) => l.data?.id || l.data?.assetId).map((l) => `${l.type}:${name[l.data.id || l.data.assetId] ?? "other"}`);
  console.log(label, seen.length > 12 ? `${seen.length} lines (new session: full sync)` : JSON.stringify(seen));
};

await waitQueuesIdle(token, [...JOBS, "thumbnailGeneration"]);
await drain("baseline");
const [tag] = await api("PUT", "/tags", { token, body: { tags: ["主体/猫"] } });
const target = ids["sample-10.jpg"];
await api("PUT", "/tags/assets", { token, body: { assetIds: [target], tagIds: [tag.id] } });
await drain("right after tagging");
await waitQueuesIdle(token, JOBS);
await drain("after sidecar/metadata jobs");
await api("DELETE", `/tags/${tag.id}/assets`, { token, body: { ids: [target] } });
await waitQueuesIdle(token, JOBS);
await drain("after untag + jobs");
await api("PUT", "/tags/assets", { token, body: { assetIds: [ids["sample-11.jpg"]], tagIds: [tag.id] } });
await waitQueuesIdle(token, JOBS);
await api("DELETE", `/tags/${tag.id}`, { token });
await waitQueuesIdle(token, JOBS);
await drain("after deleting the tag itself (was on sample-11)");
