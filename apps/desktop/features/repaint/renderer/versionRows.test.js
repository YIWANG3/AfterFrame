import { describe, expect, it } from "vitest";
import { versionRows } from "./versionRows";

const original = { sid: "s1", name: "Original", via: null, inUse: false, path: "/p/shot.jpg", assetId: "a1", state: "ready", canUse: true, previewPath: "/c/a1.jpg" };
const made = (sid, over) => ({ sid, name: `Repaint ${sid}`, via: "repaint", inUse: false, path: `/p/${sid}.png`, assetId: sid, state: "ready", canUse: true, ...over });
const repaint = (id, over) => ({ asset_id: id, job_id: `job ${id}`, output_path: `/p/${id}.png`, preview_path: `/c/${id}.jpg`, prompt: `prompt ${id}`, ...over });
const names = (rows) => rows.map((row) => row.name);

describe("the photo's versions", () => {
  it("lists the original, then what only the edit has, then the library's repaints, each once", () => {
    const flattened = made("s2", { name: "New version 1", via: "flatten" });
    const later = made("s4", { name: "New version 2", via: "flatten" });
    const rows = versionRows([original, flattened, made("s3", { inUse: true }), later], [repaint("newest"), repaint("s3"), repaint("oldest")]);
    expect(names(rows)).toEqual(["Original", "New version 2", "New version 1", "newest.png", "Repaint s3", "oldest.png"]);
    expect(rows.map((row) => row.sid)).toEqual(["s1", "s4", "s2", undefined, "s3", undefined]);
    expect(rows.filter((row) => row.inUse).map((row) => row.sid)).toEqual(["s3"]);
    expect(new Set(rows.map((row) => row.key)).size).toBe(6);
  });

  it("takes one for the edit's by the asset, whatever its file is called now, with the library's picture and settings", () => {
    const [, row] = versionRows([original, made("s2", { assetId: "r1", path: "/p/renamed.png" })], [repaint("r1")]);
    expect(row).toMatchObject({ sid: "s2", name: "Repaint s2", path: "/p/renamed.png", previewPath: "/c/r1.jpg", made: { prompt: "prompt r1" } });
  });

  it("gives what is needed to use one that only the library has", () => {
    const [row] = versionRows([], [repaint("r1")]);
    expect(row).toMatchObject({ job: "job r1", assetId: "r1", path: "/p/r1.png", via: "repaint", state: "ready", canUse: true, inUse: false });
  });

  it("lists a repaint that is itself the photo being edited as the original only", () => {
    const rows = versionRows([{ ...original, assetId: "r1" }], [repaint("r2"), repaint("r1")]);
    expect(names(rows)).toEqual(["Original", "r2.png"]);
  });
});
