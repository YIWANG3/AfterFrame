import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ has: vi.fn(), fileVersion: vi.fn(), rawEditSource: vi.fn() }));
vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../testing/effectHost")).hooks, useEffectEvent: (run) => run }));
vi.mock("../api", () => ({ default: api }));

import { effectHost } from "../testing/effectHost";
import useRawEditSource, { previewOnlyNotice, useNeutralRawRender } from "./useRawEditSource";

describe("editing a RAW from its preview", () => {
  const raw = { width: 1024, height: 576 };
  const failed = { path: "/catalog/previews-hd/luna.jpg", full: false, renderer: null, error: "LibRaw can't decode it" };

  it("is told, with both sizes, when the full-size render failed", () => {
    expect(previewOnlyNotice({ ...failed, width: 256, height: 144 }, raw)).toEqual({
      key: "overlay.rawPreviewOnly",
      values: { width: 256, height: 144, rawWidth: 1024, rawHeight: 576 },
    });
  });

  it("is told without sizes when either one is unknown", () => {
    const unknown = { key: "overlay.rawPreviewOnlyUnknownSize", values: {} };
    expect(previewOnlyNotice(failed, raw)).toEqual(unknown);
    expect(previewOnlyNotice({ ...failed, width: 256, height: 144 }, { width: 0, height: 0 })).toEqual(unknown);
  });

  it("isn't told when the editor has what it asked for", () => {
    // The HD preview is the RAW's full size, or a full-size render was made.
    expect(previewOnlyNotice({ path: failed.path, full: false }, raw)).toBeNull();
    expect(previewOnlyNotice({ path: "/cache/luna.jpg", full: true, renderer: "libraw" }, raw)).toBeNull();
    // Nothing to edit, or no answer.
    expect(previewOnlyNotice({ ...failed, path: null }, raw)).toBeNull();
    expect(previewOnlyNotice(null, raw)).toBeNull();
  });
});

describe("the picture a RAW is edited from", () => {
  const RAW = { asset_type: "raw", image_path: "/photos/a.dng", image_metadata: { width: 6000, height: 4000 } };
  const settled = () => new Promise((resolve) => { setTimeout(resolve); });
  let asked;
  beforeEach(() => {
    asked = [];
    api.has.mockReset().mockReturnValue(true);
    api.fileVersion.mockReset().mockImplementation(async (file) => {
      asked.push(["version", file]);
      return "v1";
    });
    api.rawEditSource.mockReset().mockImplementation(async ({ path, neutral }) => {
      asked.push(["picture", path]);
      return { path: neutral ? "/renders/a.jpg" : "/previews-hd/a.jpg", full: !!neutral, renderer: neutral ? "libraw" : null };
    });
  });
  const mount = () => effectHost(() => useRawEditSource({ item: RAW, hdPath: "/previews-hd/a.jpg", enabled: true }), {});
  const mountNeutral = () => effectHost(() => useNeutralRawRender({ item: RAW, enabled: true }), {});

  it("says which picture it is, and which version of the RAW it was asked of", async () => {
    for (const [open, picture] of [
      [mount, { path: "/previews-hd/a.jpg", full: false, version: "v1" }],
      [mountNeutral, { path: "/renders/a.jpg", renderer: "libraw", version: "v1" }],
    ]) {
      const host = open();
      expect(host.result).toBe(undefined);
      await settled();
      expect(host.render()).toEqual(picture);
      expect(asked.splice(0)).toEqual([["version", "/photos/a.dng"], ["picture", "/photos/a.dng"]]);
    }
  });

  it("is asked for again in another opening of the same RAW, which may be another file by now", async () => {
    for (const [hook, props] of [[useRawEditSource, { hdPath: "/previews-hd/a.jpg" }], [useNeutralRawRender, {}]]) {
      api.fileVersion.mockResolvedValue("v1");
      const host = effectHost(hook, { item: RAW, enabled: true, opening: "one|a", ...props });
      await settled();
      expect(host.result.version).toBe("v1");
      api.fileVersion.mockResolvedValue("v2");
      expect(host.render({ opening: "two|a" })).toBe(undefined);
      await settled();
      expect(host.result.version).toBe("v2");
    }
  });

  // A saved edit that is opened twice is two openings of one name. What the render was the first
  // time (none, or the other of two) would be taken for what it is on until the new answer.
  it("of a RAW's own render is not the last opening's for a moment when the same is opened again", async () => {
    api.rawEditSource.mockResolvedValueOnce(null);
    const host = effectHost(useNeutralRawRender, { item: RAW, enabled: true, opening: "one|a" });
    await settled();
    expect(host.render()).toBe(null);
    expect(host.render({ enabled: false })).toBe(null);
    expect(host.render({ enabled: true })).toBe(undefined);
    await settled();
    expect(host.render()).toMatchObject({ path: "/renders/a.jpg" });
  });

  it("is there all the same where the version cannot be asked, and null where there is none", async () => {
    api.fileVersion.mockRejectedValueOnce(new Error("offline"));
    const host = mount();
    await settled();
    expect(host.render()).toEqual({ path: "/previews-hd/a.jpg", full: false, version: null });
    api.rawEditSource.mockResolvedValueOnce(null);
    const none = mount();
    await settled();
    expect(none.render()).toBe(null);
  });
});
