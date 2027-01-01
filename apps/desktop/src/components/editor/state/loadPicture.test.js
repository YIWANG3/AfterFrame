import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ has: vi.fn(), fileVersion: vi.fn(), renditionInfo: vi.fn() }));
vi.mock("../../../api", () => ({ default: api }));

import { NotWanted, askRendition, loadPicture, renditionOf } from "./loadPicture";

const A = "/photos/a.jpg";
const info = (renditionKey, orientation = 1) => ({ renditionKey, orientation, W0: 1200, H0: 800, decodedPath: "/somewhere" });

beforeEach(() => api.has.mockReset().mockReturnValue(true));
afterEach(() => vi.unstubAllGlobals());

describe("renditionOf", () => {
  it("gives the upright size: the stored one, turned as the tag says", () => {
    for (const orientation of [1, 2, 3, 4]) {
      expect(renditionOf(info("k", orientation), A)).toEqual({ renditionKey: "k", s1: { w: 1200, h: 800 } });
    }
    for (const orientation of [5, 6, 7, 8]) {
      expect(renditionOf(info("k", orientation), A)).toEqual({ renditionKey: "k", s1: { w: 800, h: 1200 } });
    }
  });

  it("stands on the path when there is no answer, and does not make up a size", async () => {
    const onPath = { renditionKey: `path:${A}`, s1: null };
    expect(renditionOf(null, A)).toEqual(onPath);
    expect(renditionOf({ orientation: 6 }, A)).toEqual(onPath);
    expect(renditionOf({ renditionKey: "k", orientation: 1 }, A)).toEqual({ renditionKey: "k", s1: null });
    api.renditionInfo.mockRejectedValue(new Error("gone"));
    expect(await askRendition(A)).toEqual(onPath);
    api.has.mockReturnValue(false);
    expect(await askRendition(A)).toEqual(onPath);
  });
});

describe("a file that was written over since", () => {
  const copyOf = (path) => (path === A ? { path: "/held/a.jpg", version: "7" } : null);

  it("is read, and described, from the copy of it as it was", async () => {
    const urls = [];
    vi.stubGlobal("Image", class {
      set src(url) { urls.push(url); }
      async decode() {}
    });
    await loadPicture(A, { isWanted: () => true, copyOf }).catch(() => {});
    expect(urls[0]).toContain(encodeURI("/held/a.jpg"));
    expect(api.fileVersion).not.toHaveBeenCalled();
    api.renditionInfo.mockReset().mockResolvedValue(info("k"));
    expect(await askRendition(A, { copyOf })).toMatchObject({ renditionKey: "k" });
    await askRendition("/photos/b.jpg", { copyOf });
    expect(api.renditionInfo.mock.calls).toEqual([[{ path: "/held/a.jpg" }], [{ path: "/photos/b.jpg" }]]);
  });
});

describe("a picture that can't be read", () => {
  beforeEach(() => {
    vi.stubGlobal("Image", class { async decode() { throw new Error("no picture"); } });
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404 })));
  });
  const failure = (options) => loadPicture(A, { isWanted: () => true, ...options }).catch((error) => error);

  it("says whether there is a file at all", async () => {
    api.fileVersion.mockResolvedValue("1");
    expect(await failure()).toMatchObject({ message: "HTTP 404", isGone: false });
    api.fileVersion.mockResolvedValue(null);
    expect(await failure()).toMatchObject({ isGone: true });
    // Nobody can tell: it is not said to be gone.
    api.fileVersion.mockRejectedValue(new Error("busy"));
    expect((await failure()).isGone).toBe(false);
    api.has.mockReturnValue(false);
    expect((await failure()).isGone).toBe(false);
  });

  it("is not tried any further once nobody wants it", async () => {
    api.fileVersion.mockResolvedValue("1");
    expect(await failure({ isWanted: () => false })).toBeInstanceOf(NotWanted);
    expect(fetch).not.toHaveBeenCalled();
  });
});
