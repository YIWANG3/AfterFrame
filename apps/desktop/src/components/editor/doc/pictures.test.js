import { describe, expect, it } from "vitest";
import { stableHash } from "../../../../shared/editDocument.mjs";
import { createBlobStore } from "./blobStore";
import { handwritingOf, inkFields, pictureFromLegacy, pictureFromTemplate, pictureRef, pictureToLegacy } from "./pictures";

const SHA = stableHash("cat");
const kept = (name, ext = "png") => {
  const sha1 = stableHash(name);
  return { kind: "asset", sha1, ext, path: `/library/edit-assets/${sha1.slice(0, 2)}/${sha1}.${ext}` };
};
const blobs = createBlobStore();
const ofPath = (stickerPath) => pictureFromLegacy({ stickerPath }, blobs).source;

describe("what a sticker's path is", () => {
  it("a picture a recipe kept is an asset, though its name is a library sticker's", () => {
    for (const ext of ["png", "jpg", "webp"]) expect(ofPath(kept("cat", ext).path)).toEqual(kept("cat", ext));
    const onWindows = `C:\\library\\edit-assets\\${SHA.slice(0, 2)}\\${SHA}.png`;
    expect(ofPath(onWindows)).toEqual({ kind: "asset", sha1: SHA, ext: "png", path: onWindows });
    expect(pictureFromTemplate({ stickerPath: kept("cat").path }).source).toEqual(kept("cat"));
  });

  it("the library's is the library's, and any other a file", () => {
    for (const path of [`/stickers/${SHA}.png`, `C:\\stickers\\${SHA}.png`]) expect(ofPath(path)).toEqual({ kind: "library", id: SHA, path });
    for (const path of ["/pictures/cat.png", `/stickers/${SHA}.jpg`, undefined]) expect(ofPath(path)).toEqual({ kind: "file", path });
  });
});

// The handwriting of a document that was opened: the page it was made as and its ink kept.
const written = (page) => ({
  source: page, pixels: kept("ink"), matte: { kind: "luminance", noiseCut: 18, gain: 1.1, alphaFloor: 8 }, tint: { fill: { mode: "solid", color: "#203080" } },
  generation: { kind: "handwriting", rawPath: page.path, text: "by hand", prompt: "" },
});
const PICTURES = {
  "an asset": { source: kept("cat") },
  "a library sticker": { source: { kind: "library", id: SHA, path: `/stickers/${SHA}.png` } },
  "pixels of this session": { source: { kind: "blob", sha1: blobs.put("data:cat") } },
  "handwriting": written(kept("page")),
  "handwriting of this session": written({ kind: "file", path: "/jobs/page.png" }),
  "my logo": { source: { kind: "personal-logo", key: "me" }, pixels: { kind: "blob", sha1: blobs.put("data:me") }, tint: { color: "#ffffff" } },
  "my logo with the picture kept of it": { source: { kind: "personal-logo", key: "me", asset: kept("me"), tintable: true }, pixels: kept("me in white"), tint: { color: "#ffffff" } },
  "my logo of one colour": { source: { kind: "personal-logo", key: "me", asset: kept("me"), tintable: false }, pixels: kept("me") },
  "a camera's logo": { source: { kind: "brand-logo", logoRef: { variant: "wordmark" }, bind: "driver" }, pixels: kept("canon") },
};

describe("what refers to a picture", () => {
  it("is a path of its own kind, and pixels a key of the store's", () => {
    expect(pictureRef(`/stickers/${SHA}.png`, blobs)).toEqual({ kind: "library", id: SHA, path: `/stickers/${SHA}.png` });
    expect(pictureRef(kept("cat").path, blobs)).toEqual(kept("cat"));
    expect(pictureRef("/pictures/cat.png", blobs)).toEqual({ kind: "file", path: "/pictures/cat.png" });
    const store = createBlobStore();
    const ref = pictureRef("data:new", store);
    expect([ref.kind, store.get(ref.sha1), store.size()]).toEqual(["blob", "data:new", 1]);
    expect(pictureRef("data:new", store)).toEqual(ref);
  });
});

describe("handwriting's ink", () => {
  const FILL = { mode: "solid", color: "#203080" };
  // What the modal hands over.
  const HOW = { rawPath: "/jobs/page.png", text: "by hand", prompt: "in ink", styleId: null, refImagePath: "/look.jpg", provider: "gemini", model: "m", fill: FILL };
  const natural = { w: 600, h: 180 };

  it("is of the page it was generated as, drawn of its own pixels in its fill, and says how it was made", () => {
    const { fill: _fill, refImagePath, ...made } = HOW;
    expect(inkFields({ dataUrl: "data:ink", natural, handwriting: HOW }, blobs)).toEqual({
      source: { kind: "file", path: "/jobs/page.png" },
      pixels: { kind: "blob", sha1: blobs.put("data:ink") },
      matte: { kind: "luminance", noiseCut: 18, gain: 1.1, alphaFloor: 8 },
      tint: { fill: FILL },
      generation: { kind: "handwriting", ...made, refImage: refImagePath },
      natural,
    });
  });

  it("drawn anew in another fill, is the same but for that, its pixels and its size", () => {
    const was = inkFields({ dataUrl: "data:ink", natural, handwriting: HOW }, blobs);
    expect(handwritingOf(was)).toEqual(HOW);
    const red = { mode: "solid", color: "#ff0000" };
    const is = inkFields({ dataUrl: "data:red", natural: { w: 598, h: 180 }, handwriting: { ...handwritingOf(was), fill: red } }, blobs);
    expect(is).toEqual({ ...was, tint: { fill: red }, pixels: { kind: "blob", sha1: blobs.put("data:red") }, natural: { w: 598, h: 180 } });
    expect(inkFields({ dataUrl: "data:ink", natural, handwriting: { ...handwritingOf(is), fill: FILL } }, blobs)).toEqual(was);
  });

  it("without a fill has no tint, and without a picture to look like says none", () => {
    const { fill: _fill, refImagePath: _look, ...bare } = HOW;
    const ink = inkFields({ dataUrl: "data:ink", natural, handwriting: bare }, blobs);
    expect(ink).not.toHaveProperty("tint");
    expect(ink.generation).toEqual({ kind: "handwriting", ...bare });
    expect(handwritingOf(ink)).toEqual(bare);
  });
});

describe("a picture as a v1 sticker, and back", () => {
  // What is loaded of a picture is looked up by the reference to it (frameResources), so one
  // that came back with another member would be one that is not there.
  it.each(Object.entries(PICTURES))("is the same reference: %s", (_name, picture) => {
    expect(pictureFromLegacy(pictureToLegacy(picture, blobs), blobs)).toEqual(picture);
  });
});
