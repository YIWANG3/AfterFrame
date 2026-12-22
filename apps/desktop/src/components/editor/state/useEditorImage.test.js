import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ has: vi.fn(), fileVersion: vi.fn() }));
vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/effectHost")).hooks }));
vi.mock("../../../api", () => ({ default: api }));
vi.mock("../render/canvasHelpers", () => ({ buildPreviewSource: (image) => image, releaseCanvasImage: () => {} }));

import { effectHost } from "../../../testing/effectHost";
import { testHooksInPlace } from "../../../testing/testHooksInPlace";
import { overwriting } from "../../../utils/replacedFiles";
import { useEditorImage } from "./useEditorImage";

const hooks = testHooksInPlace();

const settled = () => new Promise((resolve) => { setTimeout(resolve); });

let loaded;
beforeEach(() => {
  loaded = [];
  vi.stubGlobal("Image", class {
    set src(url) { loaded.push(url); }
    async decode() {}
  });
  api.has.mockReset().mockReturnValue(true);
  api.fileVersion.mockReset().mockImplementation(async (path) => `${path}|1`);
});
afterEach(() => vi.unstubAllGlobals());

describe.each([["", false], [" in StrictMode", true]])("the picture the editor loads%s", (_, strict) => {
  const mount = (sourcePath) => effectHost(useEditorImage, { open: true, sourcePath }, { strict });

  it("is of a version of the file that was asked for first, and is loaded by it", async () => {
    const host = mount("/photos/a.jpg");
    await settled();
    expect(host.result).toMatchObject({ loadState: "ready", sourceVersion: "/photos/a.jpg|1" });
    expect(loaded).toEqual([`media:///photos/a.jpg?r=${encodeURIComponent("/photos/a.jpg|1")}`]);
    // Written since, and opened again: Chromium has the old one under the old URL.
    api.fileVersion.mockResolvedValue("/photos/a.jpg|2");
    host.render({ open: false });
    host.render({ open: true });
    await settled();
    expect(host.result.sourceVersion).toBe("/photos/a.jpg|2");
    expect(new Set(loaded).size).toBe(2);
  });

  // Another version of the same photo, shown over the one that is open (an agent's
  // show_in_app): the photo can have been written over since.
  it("is loaded anew for another opening of the same file, and the one before is not given for it", async () => {
    let seen = []; // the picture and the state of every render
    const host = effectHost((props) => {
      const picture = useEditorImage(props);
      seen.push([picture.sourceImage, picture.loadState]);
      return picture;
    }, { open: true, opening: "one|s", sourcePath: "/photos/s.jpg" }, { strict });
    await settled();
    const { sourceImage: before } = host.result;
    expect(before).toBeTruthy();
    seen = [];
    api.fileVersion.mockResolvedValue("/photos/s.jpg|2");
    host.render({ opening: "two|s" });
    expect(seen.filter(([picture, state]) => picture || state !== "loading")).toEqual([]);
    await settled();
    expect(host.result).toMatchObject({ loadState: "ready", sourceVersion: "/photos/s.jpg|2" });
    expect(loaded.at(-1)).toBe(`media:///photos/s.jpg?r=${encodeURIComponent("/photos/s.jpg|2")}`);
    expect(seen.map(([picture]) => picture)).not.toContain(before);
    // Closed, and opened again on the same: nothing of the last time either.
    host.render({ open: false });
    seen = [];
    host.render({ open: true });
    expect(seen.filter(([picture, state]) => picture || state !== "loading")).toEqual([]);
  });

  it("of a photo that is being overwritten is the one after that", async () => {
    let finish;
    overwriting("/photos/b.jpg", new Promise((resolve) => { finish = resolve; }));
    const host = mount("/photos/b.jpg");
    await settled();
    expect(api.fileVersion).not.toHaveBeenCalled();
    expect(loaded).toEqual([]);
    expect(host.result.loadState).toBe("loading");
    finish();
    await settled();
    expect(host.result.loadState).toBe("ready");
    expect(loaded).toHaveLength(1);
  });

  it("is loaded all the same where a version can't be told", async () => {
    api.fileVersion.mockRejectedValue(new Error("busy"));
    const host = mount("/photos/c.jpg");
    await settled();
    expect(host.result).toMatchObject({ loadState: "ready", sourceVersion: null });
    expect(loaded).toEqual(["media:///photos/c.jpg"]);
    api.has.mockReturnValue(false); // the web
    const web = mount("blob:a");
    await settled();
    expect(web.result.loadState).toBe("ready");
    expect(loaded.at(-1)).toBe("blob:a");
  });

  it("of a photo left while its version was asked for is not loaded", async () => {
    let answer;
    api.fileVersion.mockImplementation((path) => (path === "/photos/d.jpg" ? new Promise((resolve) => { answer = resolve; }) : Promise.resolve("e")));
    const host = mount("/photos/d.jpg");
    await settled();
    host.render({ sourcePath: "/photos/e.jpg" });
    answer("d");
    await settled();
    expect(loaded).toEqual(["media:///photos/e.jpg?r=e"]);
    expect(host.result.sourceVersion).toBe("e");
  });
});

// The e2e backdoor: a photo taken for one the full decode fails on, made smaller.
describe("failNextDecode", () => {
  it("has the next photo loaded as the decode fails, at most 2200 px long, once", async () => {
    const decoded = [];
    vi.stubGlobal("Image", class {
      set src(url) { loaded.push(url); }
      async decode() { decoded.push(loaded.at(-1)); }
    });
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, blob: async () => "blob" })));
    vi.stubGlobal("createImageBitmap", vi.fn(async (_blob, size) => ({ width: size?.resizeWidth ?? 3000, height: size?.resizeHeight ?? 2000, close() {} })));
    vi.stubGlobal("document", { createElement: () => ({ getContext: () => ({ drawImage() {} }) }) });
    hooks().failNextDecode();
    const failed = effectHost(useEditorImage, { open: true, sourcePath: "/photos/big.jpg" });
    await settled();
    expect(failed.result.loadState).toBe("ready");
    expect(failed.result.sourceImage).toMatchObject({ width: 2200, height: 1467, downsampled: true });
    expect(decoded).toEqual([]);
    const next = effectHost(useEditorImage, { open: true, sourcePath: "/photos/next.jpg" });
    await settled();
    expect(decoded).toHaveLength(1);
    expect(next.result.sourceImage.downsampled).toBeUndefined();
  });
});
