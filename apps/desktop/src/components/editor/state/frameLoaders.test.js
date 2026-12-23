import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mine = vi.hoisted(() => ({ logos: [] }));
vi.mock("../../../api", () => ({ default: { listPersonalLogos: async () => ({ logos: mine.logos }) } }));

import { createBlobStore } from "../doc/blobStore";
import { invalidatePersonalLogos } from "../render/personalLogos";
import { createStickerPictures } from "../render/stickerPictures";
import { frameLoaders } from "./frameLoaders";

// A picture that has loaded as soon as it has a src, but for one that is not there; and a
// canvas whose file says what was drawn on it, and in which colour.
class Picture {
  naturalWidth = 300;
  naturalHeight = 100;
  complete = true;
  set src(src) {
    this.url = src;
    queueMicrotask(() => (src.includes("gone") ? this.onerror?.() : this.onload?.()));
  }
  get src() { return this.url; }
  decode = async () => {};
}
function createElement() {
  const on = [];
  const ctx = { drawImage: ({ src }) => on.push(src), fillRect: () => on.push(ctx.fillStyle) };
  return { getContext: () => ctx, toDataURL: () => `data:${on.join(" in ")}` };
}

beforeEach(() => {
  vi.stubGlobal("Image", Picture);
  vi.stubGlobal("document", { createElement });
  mine.logos = [{ id: "mine", path: "/logos/mine.png", tintable: true }];
  invalidatePersonalLogos();
});
afterEach(() => vi.unstubAllGlobals());

const load = frameLoaders({ logos: async () => ({ svgs: {} }) });
const logo = (id, more) => load.logos({ source: "personal", id, color: "#ffffff", ...more });
const asset = (path) => ({ kind: "asset", sha1: "0".repeat(40), ext: "png", path });

describe("one of the user's logos", () => {
  it("is theirs while they have it, whatever a recipe kept of it", async () => {
    expect((await logo("mine", { asset: asset("/kept/mine.png"), tintable: true })).src).toBe("data:media:///logos/mine.png in #ffffff");
  });

  it("is what a recipe kept of it once they have it no more, in its colour where it can be tinted", async () => {
    expect((await logo("theirs", { asset: asset("/kept/theirs.png"), tintable: true })).src).toBe("data:media:///kept/theirs.png in #ffffff");
    expect((await logo("theirs", { asset: asset("/kept/theirs.png"), tintable: false })).src).toBe("data:media:///kept/theirs.png");
  });

  it("is none where nothing was kept of it, or that is gone too", async () => {
    expect(await logo("theirs")).toBeNull();
    expect(await logo("theirs", { asset: asset("/kept/gone.png"), tintable: true })).toBeNull();
  });
});

describe("a sticker", () => {
  it("that a recipe kept is loaded from where it is", async () => {
    expect((await load.stickers(asset("/library/edit-assets/00/cat.png"))).src).toBe("media:///library/edit-assets/00/cat.png");
    expect(await load.stickers(asset(undefined))).toBeNull();
  });

  it("of the edit is the picture its layer is drawn from, a file's or the edit's own pixels", async () => {
    const pictures = createStickerPictures();
    const blobs = createBlobStore();
    const own = { kind: "blob", sha1: blobs.put("data:image/png;base64,AAAA") };
    const { stickers } = frameLoaders({ logos: async () => ({}), blobs: () => blobs, pictures });
    const drawn = new Picture();
    pictures.set("data:image/png;base64,AAAA", drawn);
    expect(await stickers(own)).toBe(drawn);
    expect(await stickers(asset("/kept/cat.png"))).toBe(pictures.get("/kept/cat.png"));
    expect(pictures.size).toBe(2);
    expect(await stickers({ kind: "blob", sha1: "b0" })).toBeNull();
  });
});
