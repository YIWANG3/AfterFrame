// Which picture of the photo itself there is, while it is on the stage and while one that was
// made of it is, on the editor's own store of pictures. What makes a RAW's pictures answers when
// the test says.

import { beforeEach, describe, expect, it, vi } from "vitest";

const makes = vi.hoisted(() => ({ hd: undefined, full: undefined, neutral: undefined, asked: new Set() }));
const files = vi.hoisted(() => ({ loadPicture: vi.fn(), askRendition: vi.fn() }));
vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/effectHost")).hooks }));
vi.mock("./loadPicture", async (original) => ({ ...(await original()), ...files }));
vi.mock("../render/canvasHelpers", () => ({ releaseCanvasImage: () => {} }));
vi.mock("../../../hooks/useOnDemandHdPreviews", () => ({
  needsOnDemandHd: (item) => item?.asset_type === "raw" && !item.preview_hd_path,
  useOnDemandHdPreview: ({ enabled }) => answered("hd", enabled),
}));
vi.mock("../../../hooks/useRawEditSource", () => ({
  default: ({ item, enabled }) => answered("full", enabled && item?.asset_type === "raw"),
  useNeutralRawRender: ({ enabled }) => answered("neutral", enabled),
}));
vi.mock("../../../../features/lut/renderer/index.js", () => import("../../../../features/lut/renderer/useLutSource"));

import { effectHost } from "../../../testing/effectHost";
import { createPhotoPictures } from "./photoPictures";
import { useOriginalPicture } from "./useOriginalPicture";

function answered(what, enabled) {
  if (!enabled) return null;
  makes.asked.add(what);
  return makes[what];
}

const JPG = { asset_id: "j", asset_type: "image", image_path: "/a.jpg" };
const RAW = { asset_id: "r", asset_type: "raw", image_path: "/a.cr3", preview_hd_path: "/hd.jpg", image_preview_path: "/small.jpg" };
const FULL = { path: "/full.jpg", full: true, version: "raw 1" };
const EMBEDDED = { path: "/hd.jpg", full: false, version: "raw 1" };
const NEUTRAL = { path: "/neutral.jpg", renderer: "image-io", version: "raw 1" };

const settled = () => new Promise((resolve) => { setTimeout(resolve); });

let pictures;
let dress;
beforeEach(() => {
  Object.assign(makes, { hd: undefined, full: undefined, neutral: undefined, asked: new Set() });
  files.askRendition.mockReset().mockResolvedValue({ renditionKey: "k", s1: null });
  files.loadPicture.mockReset().mockImplementation(async (path) => ({ path, image: {}, preview: { path }, size: { w: 3, h: 2 }, version: `v of ${path}`, downsampled: false }));
  pictures = createPhotoPictures({ describes: true, onLetGo: () => {} });
  dress = vi.fn(async () => {});
});

const STAY = {};
const mount = (props) => effectHost(useOriginalPicture, {
  open: true, stay: STAY, opening: "one", source: JPG, onOriginal: true, neutral: false, lut: { active: false, available: true }, pictures, dress, ...props,
});
// It is on the stage: held, and rendered so.
async function shown(host) {
  await pictures.hold(host.result.path);
  host.render();
}

describe("the photo itself", () => {
  it("is its own file, and is of the version of it that was read", async () => {
    const host = mount();
    expect(host.result).toMatchObject({ path: "/a.jpg", waiting: false, rendition: "original", version: null, comparePath: "/a.jpg" });
    await shown(host);
    expect(host.result.version).toBe("v of /a.jpg");
  });

  it("of a RAW is waited for until it is known which of its pictures that is", async () => {
    const host = mount({ source: { ...RAW, preview_hd_path: null } });
    expect(host.result).toMatchObject({ path: null, waiting: true });
    makes.hd = "/hd.jpg";
    expect(host.render()).toMatchObject({ path: null, waiting: true });
    makes.full = FULL;
    expect(host.render()).toMatchObject({ path: "/full.jpg", waiting: false, rendition: "raw-render", version: "raw 1" });
    makes.full = EMBEDDED;
    expect(host.render()).toMatchObject({ path: "/hd.jpg", rendition: "raw-hd", version: "raw 1" });
    makes.full = null; // it could not be made
    expect(host.render()).toMatchObject({ path: "/hd.jpg", rendition: "raw-hd", version: null });
    makes.hd = null;
    expect(host.render()).toMatchObject({ path: "/small.jpg", waiting: false });
  });

  it("of a RAW is the LUT's render once the tool was open on it, and waits for that where it was saved on it", () => {
    makes.full = EMBEDDED;
    const host = mount({ source: RAW });
    host.render({ lut: { active: true, available: true } });
    expect(host.result).toMatchObject({ path: "/hd.jpg", lutSource: { rendering: true } });
    makes.neutral = NEUTRAL;
    expect(host.render()).toMatchObject({ path: "/neutral.jpg", rendition: "raw-neutral", version: "raw 1" });
    makes.neutral = undefined;
    const again = mount({ source: RAW, neutral: true });
    expect(again.result).toMatchObject({ path: null, waiting: true });
    makes.neutral = NEUTRAL;
    expect(again.render()).toMatchObject({ path: "/neutral.jpg" });
  });

  it("without any picture is not waited for", () => {
    makes.full = null;
    expect(mount({ source: { asset_type: "raw", image_path: "/a.cr3", preview_hd_path: null, raw_preview_path: null } }).result.waiting).toBe(true);
    makes.hd = null;
    expect(mount({ source: { asset_type: "raw", image_path: "/a.cr3" } }).result).toMatchObject({ path: null, waiting: false });
  });
});

describe("while a picture made of it is on the stage", () => {
  // An edit that was opened on a repaint: its original may be a RAW of 100 MP, or gone.
  it("is not asked for where it never was, and is once it is gone back to", async () => {
    const host = mount({ source: { ...RAW, preview_hd_path: null }, onOriginal: false, neutral: true });
    expect([[...makes.asked], host.result.path, host.result.comparePath]).toEqual([[], null, "/small.jpg"]);
    let path = null;
    void host.result.prepare({ graded: false, isWanted: () => true }).then((is) => { ({ path } = is); });
    expect([...makes.asked]).toEqual(["hd"]);
    makes.hd = "/hd.jpg";
    makes.full = EMBEDDED;
    host.render();
    await vi.waitFor(() => expect(path).toBe("/hd.jpg"));
    await pictures.hold(path);
    makes.neutral = null; // the LUT's render is asked for by who wants it
    expect(host.render({ onOriginal: true })).toMatchObject({ path: "/hd.jpg", waiting: false });
  });

  it("is prepared as the LUT's render under a LUT, and is that one in the frame it is back in", async () => {
    makes.full = undefined; // still being decided: nothing to wait for
    const host = mount({ source: RAW, onOriginal: false });
    let picture = null;
    void host.result.prepare({ graded: true, isWanted: () => true }).then((is) => { picture = is; });
    makes.neutral = NEUTRAL;
    host.render();
    await settled();
    expect(picture).toEqual({ path: "/neutral.jpg", rendition: "raw-neutral", version: "raw 1" });
    await pictures.hold(picture.path);
    expect(host.render({ onOriginal: true })).toMatchObject({ path: "/neutral.jpg", rendition: "raw-neutral", waiting: false });
  });

  it("is the camera's picture under a LUT too where there is no render to be had", async () => {
    makes.full = EMBEDDED;
    makes.neutral = null;
    const host = mount({ source: RAW, onOriginal: false });
    expect(await host.result.prepare({ graded: true, isWanted: () => true })).toEqual({ path: "/hd.jpg", rendition: "raw-hd", version: "raw 1" });
  });

  it("is given up where nobody wants it any more", async () => {
    const host = mount({ source: { ...RAW, preview_hd_path: null }, onOriginal: false });
    expect(await host.result.prepare({ graded: false, isWanted: () => false })).toBe(null);
  });

  describe("a RAW that was shown on the camera's picture", () => {
    let host;
    beforeEach(async () => {
      makes.full = EMBEDDED;
      host = mount({ source: RAW });
      await shown(host);
      host.render({ onOriginal: false });
    });
    const back = () => host.render({ onOriginal: true, lut: { active: true, available: true } });

    it("stays on it: that is what its steps are on, and what is held", async () => {
      expect(host.result).toMatchObject({ path: "/hd.jpg", rendition: "raw-hd", files: ["/hd.jpg", "/hd.jpg"] });
      expect(await host.result.prepare({ graded: false, isWanted: () => true })).toMatchObject({ path: "/hd.jpg" });
      expect(back()).toMatchObject({ path: "/hd.jpg", rendition: "raw-hd" });
    });

    // An undo to it, the LUT tool open.
    it("is back on it at once, and on the LUT's render only once that is read and dressed", async () => {
      let dressed;
      dress.mockReturnValue(new Promise((resolve) => { dressed = resolve; }));
      expect(back()).toMatchObject({ path: "/hd.jpg", rendition: "raw-hd" });
      makes.neutral = NEUTRAL;
      host.render();
      await settled();
      expect(dress.mock.calls).toEqual([[pictures.heldOf("/neutral.jpg")]]);
      expect(host.result).toMatchObject({ path: "/hd.jpg", rendition: "raw-hd", files: ["/hd.jpg", "/neutral.jpg"] });
      dressed();
      await settled();
      expect(host.result).toMatchObject({ path: "/neutral.jpg", rendition: "raw-neutral" });
      host.render({ onOriginal: false }); // and that is the one it is on from now on
      expect(host.result).toMatchObject({ path: "/neutral.jpg", rendition: "raw-neutral" });
    });

    // What is not needed as of the last render is let go of after the step, before the next.
    it("is on the LUT's render in the frame it is back in where that was prepared, and held until then", async () => {
      void host.result.prepare({ graded: true, isWanted: () => true });
      makes.neutral = NEUTRAL;
      host.render();
      await settled();
      const picture = await pictures.hold("/neutral.jpg");
      pictures.trim({ needed: host.result.files, known: [] });
      expect(host.render({ onOriginal: true })).toMatchObject({ path: "/neutral.jpg", rendition: "raw-neutral" });
      expect(pictures.heldOf("/neutral.jpg")).toBe(picture);
      expect(dress).not.toHaveBeenCalled(); // whoever prepared it did that
    });

    // A RAW whose own JPEG is small is edited from a render, and a LUT grades it on the same one:
    // one file for both. What is stored of the edit tells them apart (docs/edit-document.md, 3.2).
    it("is the LUT's render in a file that is another rendition's too", async () => {
      const render = { path: "/render.jpg", version: "raw 1" };
      makes.full = { ...render, full: true };
      const one = mount({ source: RAW });
      await shown(one);
      expect(one.result).toMatchObject({ path: "/render.jpg", rendition: "raw-render" });
      one.render({ onOriginal: false });
      void one.result.prepare({ graded: true, isWanted: () => true });
      makes.neutral = { ...render, renderer: "libraw" };
      one.render();
      await settled();
      one.render({ onOriginal: true });
      await settled();
      expect(one.result).toMatchObject({ path: "/render.jpg", rendition: "raw-neutral", waiting: false });
      one.render({ onOriginal: false });
      expect(one.result).toMatchObject({ rendition: "raw-neutral" });
    });

    it("stays on it where the render can't be read", async () => {
      files.loadPicture.mockRejectedValue(new Error("no picture"));
      back();
      makes.neutral = NEUTRAL;
      host.render();
      await settled();
      expect(host.result).toMatchObject({ path: "/hd.jpg", rendition: "raw-hd" });
    });

    it("is not kept for the next photo, nor for the same one opened again", () => {
      makes.full = FULL;
      host.render({ stay: {}, opening: "two", onOriginal: true });
      expect(host.result.path).toBe("/full.jpg");
    });
  });
});
