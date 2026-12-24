import { describe, expect, it } from "vitest";
import { versionRows } from "./versionRows";

const original = { sid: "s1", via: null, inUse: false, path: "/p/shot.jpg", assetId: "a1", state: "ready", canUse: true, previewPath: "/c/a1.jpg" };
const made = (sid, over) => ({ sid, via: "repaint", inUse: false, path: `/p/${sid}.png`, assetId: sid, state: "ready", canUse: true, at: "2026-12-23T08:00:00.000Z", ...over });
const repaint = (id, over) => ({ asset_id: id, job_id: `job ${id}`, output_path: `/p/${id}.png`, preview_path: `/c/${id}.jpg`, prompt: `prompt ${id}`, finished_at: "2026-12-23 08:00:00", ...over });
const keys = (rows) => rows.map((row) => row.key);

describe("the photo's versions", () => {
  // As photoSources.sourceRowsOf gives the edit's, and the library its own: each the newest first.
  // The library's times are UTC and don't say so.
  it("lists the original, then the edit's and the library's together, the newest first, each once", () => {
    const flattened = made("s2", { via: "flatten", at: "2026-12-23T08:30:00.000Z" });
    const later = made("s4", { via: "flatten", at: "2026-12-23T09:30:00.000Z" });
    const used = made("s3", { inUse: true, at: "2026-12-23T09:00:01.500Z" });
    const rows = versionRows([original, later, used, flattened], [
      repaint("unused", { finished_at: "2026-12-23 09:20:00" }), repaint("s3", { finished_at: "2026-12-23 09:00:00" }), repaint("oldest"),
      repaint("no job", { job_id: undefined, finished_at: undefined }),
    ], []);
    expect(keys(rows)).toEqual(["a1", "s4", "unused", "s3", "s2", "oldest", "no job"]);
    expect(rows.map((row) => row.sid)).toEqual(["s1", "s4", undefined, "s3", "s2", undefined, undefined]);
    expect(rows.filter((row) => row.inUse).map((row) => row.sid)).toEqual(["s3"]);
  });

  it("keeps its order as one that only the library had is used", () => {
    const flattened = made("s2", { via: "flatten", at: "2026-12-23T08:00:00.700Z" });
    const repaints = [repaint("r2"), repaint("r1", { finished_at: undefined })]; // of the second the version is of
    const before = versionRows([original, flattened], repaints, []);
    expect(keys(before)).toEqual(["a1", "r2", "s2", "r1"]);
    for (const row of [before[1], before[3]]) {
      // Of one second the edit has the one it got last first.
      const [newer, older] = row.assetId === "r2" ? [made("s3", row), flattened] : [flattened, made("s3", row)];
      expect(keys(versionRows([original, newer, older], repaints, []))).toEqual(["a1", "r2", "s2", "r1"]);
    }
  });

  it("takes one for the edit's by the asset, whatever its file is called now, with the library's picture and settings", () => {
    const [, row] = versionRows([original, made("s2", { assetId: "r1", path: "/p/renamed.png" })], [repaint("r1")], []);
    expect(row).toMatchObject({ sid: "s2", path: "/p/renamed.png", previewPath: "/c/r1.jpg", made: { prompt: "prompt r1" } });
  });

  it("gives what is needed to use one that only the library has", () => {
    const [row] = versionRows([], [repaint("r1")], []);
    expect(row).toMatchObject({ job: "job r1", assetId: "r1", path: "/p/r1.png", at: "2026-12-23T08:00:00.000Z", via: "repaint", state: "ready", canUse: true, inUse: false });
  });

  it("lists a repaint that is itself the photo being edited as the original only", () => {
    const rows = versionRows([{ ...original, assetId: "r1" }], [repaint("r2"), repaint("r1")], []);
    expect(keys(rows)).toEqual(["r1", "r2"]);
  });

  it("has one of the library's that could not be read as missing", () => {
    const rows = versionRows([original], [repaint("r2"), repaint("r1")], ["r1"]);
    expect(rows.map(({ key, state, canUse }) => [key, state, canUse])).toEqual([["a1", "ready", true], ["r2", "ready", true], ["r1", "missing", false]]);
  });

  describe("of the repaints the library keeps with the photo", () => {
    const of = (parent, id) => repaint(id, { parent_asset_id: parent });
    const versions = [original, made("s2", { via: "flatten", assetId: "f1" })];
    const listed = (repaints, edits = versions) => keys(versionRows(edits, repaints, []).filter(({ sid }) => !sid));

    it("has those made of it, of a picture of the edit, and of one that is listed", () => {
      // The newest first: each is of the one after it, the first repaint of the photo.
      expect(listed([of("r2", "r3"), of("r1", "r2"), of("a1", "r1")])).toEqual(["r3", "r2", "r1"]);
      // Files that came by an import are in the order of that.
      expect(listed([of("a1", "r1"), of("r1", "r2"), of("r2", "r3")])).toEqual(["r1", "r2", "r3"]);
      expect(listed([of("f1", "of the new version")])).toEqual(["of the new version"]);
      expect(listed([of("s3", "again")], [...versions, made("s3")])).toEqual(["again"]);
    });

    it("has none of a copy that was saved of it, nor what was made of that one again", () => {
      const repaints = [of("c1", "of the copy"), of("a1", "r1")];
      expect(listed([of("of the copy", "again"), ...repaints])).toEqual(["r1"]);
      expect(listed(repaints, [{ ...original, assetId: "c1" }])).toEqual(["of the copy"]); // the copy opened by itself
    });

    it("has what nobody can tell the origin of", () => {
      expect(listed([of(null, "older"), of("older", "again")].toReversed())).toEqual(["again", "older"]);
      const repaints = [of("c1", "of the copy"), of("a1", "r1")];
      expect(listed(repaints, [{ ...original, assetId: null }])).toEqual(["of the copy", "r1"]);
    });
  });
});
