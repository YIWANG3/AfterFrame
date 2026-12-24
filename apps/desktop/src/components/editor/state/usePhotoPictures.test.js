import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ has: vi.fn(), fileVersion: vi.fn(), renditionInfo: vi.fn() }));
vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/effectHost")).hooks }));
vi.mock("../../../api", () => ({ default: api }));
vi.mock("../render/canvasHelpers", async (original) => ({
  ...(await original()),
  buildPreviewSource: (image) => ({ of: image }), releaseCanvasImage: () => {}, buildTransformedCanvas: () => ({}),
  getSourceDimensions: ({ naturalWidth, naturalHeight }) => ({ width: naturalWidth, height: naturalHeight }),
}));

import { effectHost } from "../../../testing/effectHost";
import { testHooksInPlace } from "../../../testing/testHooksInPlace";
import { overwriting } from "../../../utils/replacedFiles";
import { usePhotoPictures, useShownPicture } from "./usePhotoPictures";

const hooks = testHooksInPlace();

const A = "/photos/a.jpg";
const B = "/photos/b.jpg";
const settled = () => new Promise((resolve) => { setTimeout(resolve); });
const info = (renditionKey) => ({ renditionKey, orientation: 1, W0: 3000, H0: 2000 });
// The URL a version of a file is loaded by.
const urlOf = (path, version) => `media://${path}?r=${encodeURIComponent(version)}`;

let loaded;
beforeEach(() => {
  loaded = [];
  vi.stubGlobal("Image", class {
    naturalWidth = 3000;

    naturalHeight = 2000;

    set src(url) { loaded.push(url); }

    async decode() {}
  });
  api.has.mockReset().mockReturnValue(true);
  api.fileVersion.mockReset().mockImplementation(async (path) => `${path}|1`);
  api.renditionInfo.mockReset().mockImplementation(async ({ path }) => info(`key of ${path}`));
});
afterEach(() => vi.unstubAllGlobals());

// As the editor has the two: `seen`, [path, picture, state, rendition] of every render.
function mount(props, { strict = false } = {}) {
  const seen = [];
  const host = effectHost(({ open, stay, path, ...rest }) => {
    const pictures = usePhotoPictures({ stay, describes: true, onLetGo: () => {} });
    const shown = useShownPicture({ pictures, open, path, ...rest });
    seen.push([path, shown.sourceImage, shown.loadState, shown.rendition?.renditionKey ?? null]);
    return { pictures, version: pictures.heldOf(path)?.version, ...shown };
  }, {
    open: true, stay: {}, path: A, waiting: false, needed: [], known: () => [],
    decodeErrorLabel: "Not a picture", missingSourceLabel: "Nothing there", ...props,
  }, { strict });
  return Object.assign(host, { seen });
}

describe.each([["", false], [" in StrictMode", true]])("the picture on the stage%s", (_, strict) => {
  it("is of a version of the file that was asked for first, and is loaded by it", async () => {
    const host = mount({}, { strict });
    await settled();
    expect(host.result).toMatchObject({ loadState: "ready", version: `${A}|1` });
    expect(host.result.previewSource).toEqual({ of: host.result.sourceImage });
    expect(host.result.sourceImageRef.current).toBe(host.result.sourceImage);
    expect(new Set(loaded)).toEqual(new Set([urlOf(A, `${A}|1`)]));
  });

  // The photo can have been written over since: closed and opened again, or another version
  // of it shown over the one that is open (an agent's show_in_app).
  it("is loaded anew for another opening of the same file, and nothing of the one before is given for it", async () => {
    const host = mount({}, { strict });
    await settled();
    const { sourceImage: before } = host.result;
    expect(before).toBeTruthy();
    api.fileVersion.mockResolvedValue("2");
    api.renditionInfo.mockResolvedValue(info("after"));
    for (const [stay, open] of [[{}, true], [{}, false], [{}, true]]) {
      host.seen.length = 0;
      host.render({ stay, open });
      expect(host.seen.map(([, ...rest]) => rest)).toEqual(host.seen.map(() => [null, "loading", null]));
      await settled();
      expect(host.seen.map(([, picture]) => picture)).not.toContain(before);
    }
    expect(host.result).toMatchObject({ loadState: "ready", version: "2", rendition: { renditionKey: "after" } });
    expect(loaded.at(-1)).toBe(urlOf(A, "2"));
  });

  it("of a photo that is being overwritten is the one after that", async () => {
    let finish;
    overwriting(B, new Promise((resolve) => { finish = resolve; }));
    const host = mount({ path: B }, { strict });
    await settled();
    expect(api.fileVersion).not.toHaveBeenCalled();
    expect(loaded).toEqual([]);
    expect(host.result.loadState).toBe("loading");
    finish();
    await settled();
    expect(host.result.loadState).toBe("ready");
    expect(new Set(loaded).size).toBe(1);
  });

  it("is loaded all the same where a version can't be told", async () => {
    api.fileVersion.mockRejectedValue(new Error("busy"));
    const host = mount({}, { strict });
    await settled();
    expect(host.result).toMatchObject({ loadState: "ready", version: null });
    expect(loaded.at(-1)).toBe(`media://${A}`);
    api.has.mockReturnValue(false); // the web
    const web = mount({ path: "blob:a" }, { strict });
    await settled();
    expect(web.result).toMatchObject({ loadState: "ready", rendition: { renditionKey: "path:blob:a", s1: null } });
    expect(loaded.at(-1)).toBe("blob:a");
  });

  it("is not loaded where the photo was closed while its version was asked for", async () => {
    let answer;
    api.fileVersion.mockImplementation((path) => (path === A ? new Promise((resolve) => { answer = resolve; }) : Promise.resolve("b")));
    const host = mount({}, { strict });
    await settled();
    host.render({ stay: {}, path: B });
    answer("a");
    await settled();
    expect(new Set(loaded)).toEqual(new Set([urlOf(B, "b")]));
    expect(host.result.version).toBe("b");
  });

  it("is of another file in no render, and the one before is there in the render it is gone back to", async () => {
    const host = mount({ known: () => [A, B] }, { strict });
    await settled();
    const { sourceImage: ofA, rendition } = host.result;
    host.render({ path: B });
    await settled();
    const { sourceImage: ofB } = host.result;
    expect(ofB).toBeTruthy();
    expect(ofB).not.toBe(ofA);
    for (const [path, picture, state, key] of host.seen) {
      expect(picture).toBe(state === "ready" ? (path === A ? ofA : ofB) : null);
      expect([null, `key of ${path}`]).toContain(key);
    }
    host.seen.length = 0;
    host.render({ path: A });
    expect(host.seen).toEqual([[A, ofA, "ready", `key of ${A}`]]);
    expect(host.result.rendition).toBe(rendition); // the same object: its depth goes by it
  });

  it("is loading while its file is made, and missing where none is", () => {
    const host = mount({ path: null, waiting: true }, { strict });
    expect(host.result.loadState).toBe("loading");
    host.render({ waiting: false });
    expect(host.result).toMatchObject({ loadState: "error", loadError: "Nothing there" });
    expect(api.fileVersion).not.toHaveBeenCalled();
  });

  it("changes nothing once the editor is gone", async () => {
    const host = mount({}, { strict });
    host.unmount();
    const { renders } = host;
    await settled();
    expect(host.renders).toBe(renders);
  });
});

describe("a picture that can't be read", () => {
  beforeEach(() => {
    vi.stubGlobal("Image", class { async decode() { throw new Error("no picture"); } });
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404 })));
  });

  it("is said on the stage, and goes from there with an undo", async () => {
    const host = mount({ known: () => [A, B] });
    await settled();
    expect(host.result).toMatchObject({ loadState: "error", loadError: "HTTP 404", sourceImage: null });
    const asked = api.fileVersion.mock.calls.length;
    host.render({}); // and is not tried over and over
    await settled();
    expect(api.fileVersion).toHaveBeenCalledTimes(asked);
    host.render({ path: B });
    expect(host.result.loadState).toBe("loading");
  });
});

// The e2e backdoor: a photo taken for one the full decode fails on, made smaller.
describe("failNextDecode", () => {
  it("has the next photo loaded as the decode fails, at most 2200 px long, once", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, blob: async () => "blob" })));
    vi.stubGlobal("createImageBitmap", vi.fn(async (_blob, size) => ({ width: size?.resizeWidth ?? 3000, height: size?.resizeHeight ?? 2000, close() {} })));
    vi.stubGlobal("document", { createElement: () => ({ getContext: () => ({ drawImage() {} }) }) });
    hooks().failNextDecode();
    const failed = mount({});
    await settled();
    expect(failed.result.loadState).toBe("ready");
    expect(failed.result.sourceImage).toMatchObject({ width: 2200, height: 1467, downsampled: true });
    expect(failed.result.previewSource).toBe(failed.result.sourceImage);
    expect(fetch).toHaveBeenCalledOnce();
    const next = mount({ path: B });
    await settled();
    expect(fetch).toHaveBeenCalledOnce();
    expect(next.result.sourceImage.downsampled).toBeUndefined();
  });
});
