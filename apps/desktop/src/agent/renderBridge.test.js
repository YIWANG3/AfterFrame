// edit_asset's and apply_frame's handlers (renderBridge handleEdit and handleFrame,
// editRecipe.js and applyFrame.js), up to the main process: the file the pixels are read
// from and the one the result is a version of are two (a RAW's rendition and the RAW, R2's
// C7), on the main process's save and on a canvas's; the quality asked for reaches the
// encoder; a file the catalog has no record of is an error; a frame whose fonts, logos or
// camera have not come in 10 s is an error, and nothing is written (C8). What they draw is
// saveDocument.parity.test.js's and frameDocument.test.js's; the files, e2e 28-mcp-render's
// and 158-save-document's.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recorder } from "../components/editor/render/testing/recordingContext";

const io = vi.hoisted(() => ({ handler: null, reply: null, calls: [], register: null, fonts: null }));
vi.mock("../api", () => ({
  default: {
    onAgentRender: (handler) => { io.handler = handler; return () => {}; },
    sendAgentRenderResult: (_id, result) => { io.reply = result; },
    has: (name) => name === "processAndSave" || name === "fileVersion",
    fileVersion: async () => "v1",
    processAndSave: async (args) => {
      io.calls.push(["processAndSave", args]);
      return { path: args.savePath, width: 600, height: 400 };
    },
    saveImage: async (...args) => { io.calls.push(["saveImage", ...args]); },
    listFrameTemplates: async () => [{ id: "user:1", name: "Mine", kind: "layers", layers: [] }],
    quickRegister: async (...args) => {
      io.calls.push(["quickRegister", ...args]);
      return io.register(...args);
    },
  },
}));
// No logos (the registry is the main process's), and the fonts as the test has them.
vi.mock("../components/editor/render/brandLogos", async (original) => ({ ...(await original()), loadLogoRegistry: async () => null }));
vi.mock("../components/editor/render/drawLayers", async (original) => {
  const real = await original();
  return { ...real, loadLayerFonts: (...args) => (io.fonts ? io.fonts(...args) : real.loadLayerFonts(...args)) };
});
vi.mock("../components/editor/render/encodeCanvas", () => ({
  encodeCanvas: async (_canvas, mime, quality) => {
    io.calls.push(["encodeCanvas", mime, quality]);
    return new Uint8Array([1, 2, 3]);
  },
}));

const PICTURE = { width: 1200, height: 800 };

// An <img> that loads at once.
class Picture {
  naturalWidth = PICTURE.width;
  naturalHeight = PICTURE.height;
  width = PICTURE.width;
  height = PICTURE.height;
  complete = true;
  decode = async () => {};
  set src(value) { this.url = value; queueMicrotask(() => this.onload()); }
  get src() { return this.url; }
}

const { registerRenderBridge } = await import("./renderBridge");
registerRenderBridge();

beforeEach(() => {
  vi.stubGlobal("Image", Picture);
  vi.stubGlobal("document", recorder().document);
  vi.spyOn(console, "error").mockImplementation(() => {});
  io.calls = [];
  io.reply = null;
  io.fonts = null;
  io.register = async (savePath) => ({ asset_id: "new", image_path: savePath });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// A RAW's edit: read from its full render, a version of the RAW.
const RAW = { pixelPath: "/cache/raw-edit-cache/abc.jpg", originPath: "/photos/IMG_1.dng", assetId: "7" };
const CAPTION = { type: "text", text: "AFTERFRAME", x: 0.35, y: 0.5, size: 0.05 };

async function edit(payload) {
  await io.handler({ requestId: 1, kind: "edit", payload: { savePath: "/out/IMG_1_edit.jpg", ...payload } });
  return io.reply;
}
const calls = (name) => io.calls.filter(([call]) => call === name).map(([, ...args]) => args);

describe("edit_asset's handler", () => {
  it("on a canvas: reads the rendition, writes the RAW's EXIF, registers a version of the RAW, at the quality asked", async () => {
    const reply = await edit({ ...RAW, layers: [CAPTION], quality: 40 });
    expect(reply).toMatchObject({ saved_path: "/out/IMG_1_edit.jpg", layers: 1, asset: { asset_id: "new" }, width: 1200, height: 800, route: "canvas" });
    expect(calls("processAndSave")).toEqual([]);
    expect(calls("encodeCanvas")).toEqual([["image/jpeg", 0.4]]);
    expect(calls("saveImage")).toEqual([["/out/IMG_1_edit.jpg", new Uint8Array([1, 2, 3]), RAW.originPath, { quality: 40 }]]);
    expect(calls("quickRegister")).toEqual([["/out/IMG_1_edit.jpg", RAW.originPath]]);
  });

  it("on the main process's save: cut from the rendition, with the RAW's EXIF, a version of the RAW", async () => {
    const reply = await edit({ ...RAW, geometry: { crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } }, quality: 40 });
    expect(reply).toMatchObject({ route: "sharp", width: 600, height: 400, asset: { asset_id: "new" } });
    const [[args]] = calls("processAndSave");
    expect(args).toMatchObject({ sourcePath: RAW.pixelPath, savePath: "/out/IMG_1_edit.jpg", quality: 40, metadataPath: RAW.originPath });
    expect(args.crop).toEqual({ x: 0.25, y: 0.25, width: 0.5, height: 0.5 });
    expect(calls("encodeCanvas")).toEqual([]);
    expect(calls("quickRegister")).toEqual([["/out/IMG_1_edit.jpg", RAW.originPath]]);
  });

  it("of a photo that is its own pixels: no other file's EXIF, 92 where no quality is asked, none for a PNG", async () => {
    const photo = { pixelPath: "/photos/a.jpg", originPath: "/photos/a.jpg", assetId: "8" };
    await edit({ ...photo, geometry: { quarter_turns: 1 } });
    const [[args]] = calls("processAndSave");
    expect(args).toMatchObject({ sourcePath: "/photos/a.jpg", quality: 92 });
    expect(args).not.toHaveProperty("metadataPath");

    io.calls = [];
    await edit({ ...photo, savePath: "/out/a_edit.png", layers: [CAPTION] });
    expect(calls("encodeCanvas")).toEqual([["image/png", undefined]]);
    expect(calls("saveImage")[0].slice(2)).toEqual(["/photos/a.jpg", { quality: 92 }]);
  });

  it("is an error where the file is written but not in the catalog", async () => {
    io.register = async () => { throw new Error("sidecar down"); };
    expect((await edit({ ...RAW, layers: [CAPTION] })).error).toBe("/out/IMG_1_edit.jpg was written but is not in the catalog: sidecar down");
    io.register = async () => null;
    expect((await edit({ ...RAW, geometry: { quarter_turns: 2 } })).error).toBe("/out/IMG_1_edit.jpg was written but is not in the catalog");
  });

  it("refuses half a quarter turn and a layer that is no layer, before anything is written", async () => {
    expect((await edit({ ...RAW, geometry: { quarter_turns: 1.5 } })).error).toBe("quarter_turns must be a whole number: 1.5");
    expect((await edit({ ...RAW, layers: [{ type: "video" }] })).error).toMatch(/^unsupported layer type: video/);
    expect(io.calls).toEqual([]);
  });
});

// A RAW framed: its EXIF as the catalog has it.
const EXIF_ITEM = { image_metadata: { camera_model: "Canon EOS R5", camera_make: "Canon", focal_length: 50, aperture: 2.8, iso: 100 } };

function frame(payload) {
  const done = io.handler({ requestId: 2, kind: "frame", payload: { savePath: "/out/IMG_1_frame.jpg", templateId: "bar-id", exifItem: EXIF_ITEM, ...payload } });
  return done.then(() => io.reply);
}

describe("apply_frame's handler", () => {
  it("on a canvas: reads the rendition, writes the RAW's EXIF, registers a version of the RAW, at the quality asked", async () => {
    const reply = await frame({ ...RAW, quality: 40 });
    expect(reply).toMatchObject({ saved_path: "/out/IMG_1_frame.jpg", template_id: "bar-id", asset: { asset_id: "new" } });
    // The photo and the template's margin under it.
    expect(reply.width).toBe(1200);
    expect(reply.height).toBeGreaterThan(800);
    expect(calls("processAndSave")).toEqual([]);
    expect(calls("encodeCanvas")).toEqual([["image/jpeg", 0.4]]);
    expect(calls("saveImage")).toEqual([["/out/IMG_1_frame.jpg", new Uint8Array([1, 2, 3]), RAW.originPath, { quality: 40 }]]);
    expect(calls("quickRegister")).toEqual([["/out/IMG_1_frame.jpg", RAW.originPath]]);
  });

  it("is 92 where no quality is asked, and a JPEG", async () => {
    await frame({ pixelPath: "/photos/a.jpg", originPath: "/photos/a.jpg" });
    expect(calls("encodeCanvas")).toEqual([["image/jpeg", 0.92]]);
    expect(calls("saveImage")[0].slice(2)).toEqual(["/photos/a.jpg", { quality: 92 }]);
  });

  it("writes nothing where what it is drawn with has not come in 10 s, and says what", async () => {
    vi.useFakeTimers();
    io.fonts = () => new Promise(() => {});
    let reply = null;
    frame({ ...RAW }).then((given) => { reply = given; });
    await vi.advanceTimersByTimeAsync(9_000);
    expect(reply).toBe(null);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(reply?.error).toMatch(/^The frame was not ready after 10 s: font .+ had not loaded\. Nothing was saved\.$/);
    expect(io.calls).toEqual([]);
  });

  it("refuses an unknown template, options for one the user saved and an option it cannot take, writing nothing", async () => {
    expect((await frame({ ...RAW, templateId: "no-such" })).error).toMatch(/^unknown frame template 'no-such' — valid: .*bar-id.*user:1/);
    expect((await frame({ ...RAW, templateId: "user:1", options: { background: "blur" } })).error).toMatch(/^'user:1' is a template the user saved/);
    expect((await frame({ ...RAW, options: { ratio: "tall" } })).error).toMatch(/^ratio must be W:H/);
    expect(io.calls).toEqual([]);
  });
});
