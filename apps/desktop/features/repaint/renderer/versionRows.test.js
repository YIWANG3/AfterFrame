import { describe, expect, it } from "vitest";
import { versionRows } from "./versionRows";

const original = { sid: "s1", name: "Original", via: null, inUse: false, path: "/p/shot.jpg", assetId: "a1", state: "ready", canUse: true, previewPath: "/c/a1.jpg" };
const made = (sid, over) => ({ sid, name: `Repaint ${sid}`, via: "repaint", inUse: false, path: `/p/${sid}.png`, assetId: sid, state: "ready", canUse: true, at: "2026-12-23T08:00:00.000Z", ...over });
const repaint = (id, over) => ({ asset_id: id, job_id: `job ${id}`, output_path: `/p/${id}.png`, preview_path: `/c/${id}.jpg`, prompt: `prompt ${id}`, finished_at: "2026-12-23 08:00:00", ...over });
const names = (rows) => rows.map((row) => row.name);

describe("the photo's versions", () => {
  // As photoSources.sourceRowsOf gives the edit's, and the library its own: each the newest first.
  // The library's times are UTC and don't say so.
  it("lists the original, then the edit's and the library's together, the newest first, each once", () => {
    const flattened = made("s2", { name: "New version 1", via: "flatten", at: "2026-12-23T08:30:00.000Z" });
    const later = made("s4", { name: "New version 2", via: "flatten", at: "2026-12-23T09:30:00.000Z" });
    const used = made("s3", { inUse: true, at: "2026-12-23T09:00:01.500Z" });
    const rows = versionRows([original, later, used, flattened], [
      repaint("unused", { finished_at: "2026-12-23 09:20:00" }), repaint("s3", { finished_at: "2026-12-23 09:00:00" }), repaint("oldest"),
      repaint("no job", { job_id: undefined, finished_at: undefined }),
    ]);
    expect(names(rows)).toEqual(["Original", "New version 2", "unused.png", "Repaint s3", "New version 1", "oldest.png", "no job.png"]);
    expect(rows.map((row) => row.sid)).toEqual(["s1", "s4", undefined, "s3", "s2", undefined, undefined]);
    expect(rows.filter((row) => row.inUse).map((row) => row.sid)).toEqual(["s3"]);
    expect(new Set(rows.map((row) => row.key)).size).toBe(7);
  });

  it("keeps its order as one that only the library had is used", () => {
    const flattened = made("s2", { name: "New version 1", via: "flatten", at: "2026-12-23T08:00:00.700Z" });
    const repaints = [repaint("r2"), repaint("r1", { finished_at: undefined })]; // of the second the version is of
    const before = versionRows([original, flattened], repaints);
    expect(before.map(({ key }) => key)).toEqual(["a1", "r2", "s2", "r1"]);
    for (const row of [before[1], before[3]]) {
      // Of one second the edit has the one it got last first.
      const [newer, older] = row.assetId === "r2" ? [made("s3", row), flattened] : [flattened, made("s3", row)];
      expect(versionRows([original, newer, older], repaints).map(({ key }) => key)).toEqual(["a1", "r2", "s2", "r1"]);
    }
  });

  it("takes one for the edit's by the asset, whatever its file is called now, with the library's picture and settings", () => {
    const [, row] = versionRows([original, made("s2", { assetId: "r1", path: "/p/renamed.png" })], [repaint("r1")]);
    expect(row).toMatchObject({ sid: "s2", name: "Repaint s2", path: "/p/renamed.png", previewPath: "/c/r1.jpg", made: { prompt: "prompt r1" } });
  });

  it("gives what is needed to use one that only the library has", () => {
    const [row] = versionRows([], [repaint("r1")]);
    expect(row).toMatchObject({ job: "job r1", assetId: "r1", path: "/p/r1.png", at: "2026-12-23T08:00:00.000Z", via: "repaint", state: "ready", canUse: true, inUse: false });
  });

  it("lists a repaint that is itself the photo being edited as the original only", () => {
    const rows = versionRows([{ ...original, assetId: "r1" }], [repaint("r2"), repaint("r1")]);
    expect(names(rows)).toEqual(["Original", "r2.png"]);
  });
});
