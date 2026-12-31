// A whole document drawn for an agent (layerDocument.js) and a frame put in place of another
// (reframe.js), by the bridge's own messages: edit_asset's `recipe` and apply_frame's on a file
// saved with its edit. What may be handed in is electron/mcp/givenRecipe.test.js's; what is
// asked for when, editAgain.test.js's; the pictures that come out, e2e 219's.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createGroup, createImageLayer, createTextLayer, findNode } from "../../shared/editDocument.mjs";
import { storedDoc } from "../../shared/editRecipe.mjs";
import { registry } from "../components/editor/doc/testing/todaysFrame";
import { EditedPicture, gradePicturesWith } from "../components/editor/render/editedPicture";
import { buildLogoRegistry, cameraNamer, logoHeightFactor, withBrandLogos } from "../components/editor/render/frameLogos";
import { recorder } from "../components/editor/render/testing/recordingContext";
import { TEXT_LOOK } from "../components/editor/textState";

const PRINT = vi.hoisted(() => ({ size: 3, mtimeMs: 1, quick: "0".repeat(40) }));
const io = vi.hoisted(() => ({ handler: null, reply: null, calls: [], depth: null, can: {}, lut: null, loads: [], logos: [] }));
vi.mock("../api", () => ({
  default: {
    onAgentRender: (handler) => { io.handler = handler; return () => {}; },
    sendAgentRenderResult: (_id, result) => { io.reply = result; },
    has: (name) => ["processAndSave", "fileVersion", "prepareEditRecipe", "computeDepth"].includes(name),
    can: (name) => io.can[name] !== false,
    capabilities: null,
    computeDepth: async (request) => { io.calls.push(["computeDepth", request]); return io.depth(request); },
    prepareEditRecipe: async (request) => {
      const sources = Object.fromEntries(Object.entries(request.sources).map(([sid, { version: _version, pixelPath: _pixelPath, ...source }]) => [sid, { ...source, fingerprint: PRINT }]));
      return { doc: storedDoc(request.doc, { sources }), reason: null };
    },
    fileVersion: async () => "v1",
    processAndSave: async (args) => {
      io.calls.push(["processAndSave", args]);
      return { path: args.savePath, width: 600, height: 400, fingerprint: PRINT };
    },
    saveImage: async (...args) => { io.calls.push(["saveImage", ...args]); return { path: args[0], fingerprint: PRINT }; },
    listFrameTemplates: async () => [],
    quickRegister: async (path, origin, { editRecipe }) => {
      io.calls.push(["quickRegister", path, origin, editRecipe]);
      return { asset_id: "new", image_path: path, edit_recipe: { stored: true } };
    },
  },
}));
vi.mock("../components/editor/render/brandLogos", async (original) => ({
  ...(await original()), loadLogoRegistry: async () => null,
  prepareLogoNeed: async ({ key, variant }) => {
    io.logos.push(key);
    if (io.noLogos) throw new Error("unread");
    return { src: `data:${key}`, naturalWidth: Math.round(variant.aspect * 400), naturalHeight: 400 };
  },
}));
vi.mock("../components/editor/render/encodeCanvas", () => ({ encodeCanvas: async () => new Uint8Array([1]) }));
vi.mock("../../features/lut/renderer/lut/lutPool", () => ({
  fullSizeParallelism: () => 1,
  gradeCanvas: async (source, id, strength, options) => {
    io.calls.push(["gradeCanvas", id, strength, !!options?.save]);
    if (io.lut) throw io.lut;
    const canvas = document.createElement("canvas");
    Object.assign(canvas, { width: source.width, height: source.height });
    return canvas;
  },
}));

const PICTURE = { width: 1200, height: 800 };
class Picture {
  naturalWidth = PICTURE.width;
  naturalHeight = PICTURE.height;
  width = PICTURE.width;
  height = PICTURE.height;
  complete = true;
  decode = async () => {};
  set src(value) {
    this.url = decodeURIComponent(value);
    io.loads.push(this.url);
    queueMicrotask(() => (this.url.includes("gone") ? this.onerror?.() : this.onload?.()));
  }
  get src() { return this.url; }
}

const { gradeCanvas } = await import("../../features/lut/renderer/lut/lutPool");
const { registerRenderBridge } = await import("./renderBridge");
const { TEXT_DEFAULTS, readyToSave } = await import("./layerDocument");
registerRenderBridge();

beforeEach(() => {
  vi.stubGlobal("Image", Picture);
  vi.stubGlobal("document", recorder().document);
  vi.spyOn(console, "error").mockImplementation(() => {});
  Object.assign(io, {
    calls: [], reply: null, can: {}, lut: null, loads: [], noLogos: false,
    depth: async () => ({ outputPath: "/cache/depth.png", srcW: 1200, srcH: 800, renditionKey: "r", modelKey: "m" }),
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const PHOTO = { pixelPath: "/photos/a.jpg", originPath: "/photos/a.jpg", assetId: "7", source: "original", version: "v1" };
const calls = (name) => io.calls.filter(([call]) => call === name).map(([, ...args]) => args);
async function ask(kind, payload) {
  io.calls = [];
  await io.handler({ requestId: 1, kind, payload: { savePath: `/out/${kind}.jpg`, ...PHOTO, ...payload } });
  return io.reply;
}
// The recipe stored with the last file.
const stored = () => calls("quickRegister").at(-1)[2];
const at = (doc, id) => findNode(doc, id).node;
const copy = (value) => JSON.parse(JSON.stringify(value));

const CAPTION = { type: "text", text: "AFTERFRAME", x: 0.35, y: 0.5, size: 0.05 };
const EDIT = { geometry: { crop: { x: 0.1, y: 0.1, w: 0.6, h: 0.6 }, quarter_turns: 1, free_angle: 3 }, canvas: { pad: { bottom: 0.2 } }, layers: [CAPTION, { ...CAPTION, text: "margin", y: 0.95 }] };

// The document of an edit_asset, as it was stored with the file.
async function edited(recipe = EDIT) {
  await ask("edit", recipe);
  return copy(stored().doc);
}
// And one with a frame on.
async function framed(templateId = "bar-id", options) {
  await ask("frame", { templateId, options });
  return copy(stored().doc);
}

describe("a document handed back", () => {
  it("is drawn as the edit it was read of, to the call, and stored as the same", async () => {
    const drawn = [];
    const record = () => { const { document, log } = recorder(); drawn.push(log); vi.stubGlobal("document", document); };
    record();
    const doc = await edited();
    const first = { ...io.reply };
    record();
    const again = await ask("edit", { document: doc });
    expect(again).toMatchObject({ width: first.width, height: first.height, route: "canvas", recipe: { stored: true } });
    expect(stored().doc).toEqual(doc);
    // The canvas the file is of: the last the photo is drawn on, whatever came before it.
    const words = (log) => log.filter(([, call]) => ["fillText", "strokeText", "font", "rotate"].includes(call)).map(([, ...call]) => call);
    expect(words(drawn[1])).toEqual(words(drawn[0]));
    expect(words(drawn[0]).filter(([call, text]) => call === "fillText" && text).length).toBeGreaterThan(0);
  });

  it("goes the main process's way where the edit is a cut alone", async () => {
    const doc = await edited({ geometry: { crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } } });
    const [[first]] = calls("processAndSave");
    expect((await ask("edit", { document: doc })).route).toBe("sharp");
    expect(calls("processAndSave")[0][0]).toEqual(first);
  });

  it("is a version of the photo it is drawn on, made from the file it was read of", async () => {
    const doc = await edited();
    Object.assign(doc.sources.s1, { assetId: "8", path: "/photos/b.jpg" }); // the main process's
    await ask("edit", { ...PHOTO, originPath: "/photos/b.jpg", pixelPath: "/photos/b.jpg", document: doc, derivedFrom: "out" });
    expect(calls("quickRegister")[0].slice(0, 2)).toEqual(["/out/edit.jpg", "/photos/b.jpg"]);
    expect(stored().doc.sources.s1).toMatchObject({ assetId: "8", path: "/photos/b.jpg" });
    expect(stored().provenance).toMatchObject({ via: "agent", derivedFrom: "out" });
  });

  it("on a picture made of the photo is drawn of that, and is a version of the photo with its data", async () => {
    const doc = await edited();
    const { s1 } = doc.sources;
    const OLD = { ...PRINT, size: 99 };
    doc.sources = {
      s1: { ...s1, rendition: "raw-hd", fingerprint: OLD },
      s2: { ...s1, assetId: "20", path: "/photos/a_repaint.png", fingerprint: OLD },
      s3: { ...s1, assetId: "30", path: "/photos/a_repaint 2.png", fingerprint: OLD, s1Aspect: 0.8 },
    };
    const photo = at(doc, "photo");
    photo.source = { kind: "source", sid: "s2" };
    photo.sourceVersions = ["s2", "s3"].map((sid) => ({ source: { kind: "source", sid }, via: "repaint", at: "2026-12-23T08:00:00Z", job: null }));
    // A frame's words are of the photo's camera.
    const answer = await ask("frame", {
      ...PHOTO, pixelPath: "/photos/a_repaint.png", originPath: "/photos/a.dng", document: doc, templateId: "bar-id",
      exifItem: { image_metadata: { camera_make: "Canon", camera_model: "Canon EOS R5m2" } }, derivedFrom: "out",
    });
    expect(answer).toMatchObject({ width: expect.any(Number), recipe: { stored: true } });
    expect(io.loads).toContainEqual(expect.stringContaining("/photos/a_repaint.png"));
    expect(io.loads.filter((url) => url.includes("a.dng"))).toEqual([]);
    expect(calls("quickRegister")[0].slice(0, 2)).toEqual(["/out/frame.jpg", "/photos/a.dng"]);
    expect(calls("saveImage")[0]).toContainEqual(expect.objectContaining({ exifPath: "/photos/a.dng" }));
    // Only the one it is drawn of is another by now: the others are as they were stored.
    expect(stored().doc.sources).toEqual({ ...doc.sources, s2: { ...doc.sources.s2, rendition: "original", fingerprint: PRINT } });
    expect(at(stored().doc, "photo")).toMatchObject({ source: photo.source, sourceVersions: photo.sourceVersions });

    // The original's file is not there: its data is in the file the recipe was read of.
    await ask("edit", { ...PHOTO, pixelPath: "/photos/a_repaint.png", originPath: "/photos/a.dng", metadataPath: "/photos/a_edit.jpg", document: doc });
    expect(calls("saveImage")[0]).toContainEqual(expect.objectContaining({ exifPath: "/photos/a_edit.jpg" }));
    expect(calls("quickRegister")[0][1]).toBe("/photos/a.dng");

    // It is of the shape of the picture it is drawn of, whatever the photo's own is.
    doc.sources.s1.s1Aspect = 0.75;
    expect((await ask("edit", { ...PHOTO, document: doc })).error).toBe(undefined);
    photo.source = { kind: "source", sid: "s3" };
    expect((await ask("edit", { ...PHOTO, document: doc })).error).toMatch(/^The recipe is of a photo 0\.800 wide/);
  });

  it("on a photo of another shape is an error with both, and one a hair apart is held to it", async () => {
    const doc = await edited();
    const other = copy(doc);
    other.sources.s1.s1Aspect = 0.75;
    expect((await ask("edit", { document: other })).error).toBe("The recipe is of a photo 0.750 wide to its height, and this one is 1.500 (1200 × 800). Nothing was saved.");
    expect(io.calls).toEqual([]);
    const near = copy(doc);
    near.sources.s1.s1Aspect = 1.503;
    expect((await ask("edit", { document: near })).error).toBe(undefined);
    expect(stored().doc.sources.s1.s1Aspect).toBe(1.5);
  });

  it("of a RAW's neutral render says so", async () => {
    const doc = await edited();
    await ask("edit", { document: doc, source: "full-render", neutral: true, originPath: "/photos/a.dng" });
    expect(stored().doc.sources.s1.rendition).toBe("raw-neutral");
  });
});

describe("what a document is drawn with", () => {
  it("a text says no font, size or colour: a new one's of the editor, and no more is filled in", async () => {
    const { fontFamily, fontSize, align, fillColor, strokeColor, bgColor } = TEXT_LOOK;
    expect(TEXT_DEFAULTS).toEqual({ fontFamily, fontSize, align, fillColor, strokeColor, bgColor });
    const doc = await edited({ geometry: {}, layers: [CAPTION] });
    at(doc, "photo").children = [
      createTextLayer({ id: "bare", text: "new", anchor: { u: 0.5, v: 0.5 } }),
      createTextLayer({ id: "own", text: "own", anchor: { u: 0.5, v: 0.6 }, fontFamily: "Inter", fontSize: 30 }),
    ];
    await ask("edit", { document: doc });
    expect(at(stored().doc, "bare")).toMatchObject(TEXT_DEFAULTS);
    expect(at(stored().doc, "bare")).not.toHaveProperty("fontWeight");
    expect(at(stored().doc, "own")).toMatchObject({ fontFamily: "Inter", fontSize: 30, align: "center" });
  });

  it("a picture that can't be loaded is an error, and nothing is written", async () => {
    const doc = await edited({ geometry: {}, layers: [CAPTION] });
    at(doc, "photo").children.push(createImageLayer({ id: "star", anchor: { u: 0.5, v: 0.5 }, scale: 0.2, source: { kind: "file", path: "/gone.png" } }));
    expect((await ask("edit", { document: doc })).error).toBe("could not load image: /gone.png");
    expect(io.calls).toEqual([]);
  });

  it("each picture is read from its file, once, and drawn of what that held: on the photo and on the artboard", async () => {
    const doc = await edited({ geometry: {}, layers: [CAPTION] });
    const source = { kind: "file", path: "/star.png" };
    at(doc, "photo").children.push(createImageLayer({ id: "star", anchor: { u: 0.5, v: 0.5 }, scale: 0.2, source }));
    doc.artboards[0].children.push(createImageLayer({ id: "beside", place: { h: { edge: "center", d: 0.5 }, v: { edge: "center", d: 0.5 }, of: "parent" }, width: 0.2, source }));
    for (const _time of [1, 2]) {
      io.loads = [];
      expect((await ask("edit", { document: doc })).error).toBe(undefined);
      // By its path alone it would be what Chromium has in memory of it (renderBridge loadImage).
      const [url, ...more] = io.loads.filter((loaded) => loaded.includes("/star.png"));
      expect([url, more]).toEqual([expect.stringMatching(/star\.png.*[?&]/), []]);
    }
  });

  it("what is not to be seen on the file is told by its layer, in the answer to who gave the document", async () => {
    const doc = await edited({ geometry: {}, layers: [CAPTION] });
    const beside = (id, more) => createTextLayer({ ...TEXT_DEFAULTS, id, text: "me", place: { h: { edge: "center", d: 0.5 }, v: { edge: "center", d: 0.5 }, of: "parent" }, ...more });
    expect(await ask("edit", { document: doc })).not.toHaveProperty("unseen");
    at(doc, "photo").children.push(
      createTextLayer({ id: "far", text: "far", anchor: { u: 9, v: 9 } }), createTextLayer({ id: "blank", text: " ", anchor: { u: 0.5, v: 0.5 } }),
      createTextLayer({ id: "hidden", text: "", anchor: { u: 0.5, v: 0.5 }, visible: false }),
      createTextLayer({ id: "bound", text: "", anchor: { u: 0.5, v: 0.5 }, bind: { content: "{lens_model}", from: "driver" } }),
    );
    doc.artboards[0].children.push(beside("in"), beside("out", { place: { h: { edge: "left", d: -4 }, v: { edge: "top", d: 0 }, of: "parent" } }));
    const reply = await ask("edit", { document: doc, exifItem: { image_metadata: { lens_model: "RF 50mm" } } });
    expect(reply.unseen).toEqual([{ id: "far", why: "outside" }, { id: "blank", why: "empty" }, { id: "out", why: "outside" }]);
    expect((await ask("edit", { document: doc, exifItem: {} })).unseen).toContainEqual({ id: "bound", why: "empty" });
  });

  it("a picture there is nothing of when it is drawn is counted in the answer", async () => {
    const mark = { place: { h: { edge: "center", d: 0.5 }, v: { edge: "center", d: 0.5 }, of: "parent" }, height: 0.1, natural: { w: 2, h: 1 }, source: { kind: "personal-logo", key: "deleted" } };
    const doc = await framed("bar-id");
    expect(await ask("edit", { document: doc })).not.toHaveProperty("missing");
    doc.artboards[0].children.push(createImageLayer({ id: "mark", ...mark }));
    expect(await ask("edit", { document: doc })).toMatchObject({ missing: 1, recipe: { stored: true } });
    expect(await ask("frame", { templateId: "border-stack", document: doc })).toMatchObject({ missing: 1, recipe: { stored: true } });
  });

  it("a colour that is none, and a camera there is no picture of, are errors before the photo is read", async () => {
    const doc = await edited({ geometry: {}, layers: [CAPTION] });
    at(doc, "photo").children[0].fillColor = "reddish";
    io.loads = [];
    expect((await ask("edit", { document: doc })).error).toBe('The recipe\'s artboards[0].children[0].children[0].fillColor is "reddish", and a colour is #rrggbb. Nothing was saved.');
    expect([io.loads, io.calls]).toEqual([[], []]);
  });

  it("a LUT grades the file at its strength, and one that fails is an error", async () => {
    const doc = await edited({ geometry: {}, layers: [CAPTION] });
    at(doc, "photo").adjustments = [{ id: "lut", kind: "lut", v: 1, enabled: true, mask: null, strength: 0.7, lut: { id: "k", name: "K", hash: null, input: "display" } }];
    expect((await ask("edit", { document: doc })).error).toBe(undefined);
    // The preview the frame's colours are of, whole; then the file.
    expect(calls("gradeCanvas")).toEqual([["k", 1, false], ["k", 0.7, true]]);
    io.lut = new Error("unreadable");
    expect((await ask("edit", { document: doc })).error).toBe("unreadable");
    expect(calls("saveImage")).toEqual([]);
  });

  it("a picture's own LUT, crop and corners are drawn of the picture that was loaded, and say which version of them they are", async () => {
    // As the LUT tool has it (useLutTool).
    gradePicturesWith((canvas, id, { full }) => gradeCanvas(canvas, id, 1, { save: full }));
    const drawn = [];
    vi.spyOn(EditedPicture.prototype, "draw").mockImplementation(function draw() { drawn.push(this.picture.src); });
    const doc = await edited({ geometry: {}, layers: [CAPTION] });
    const source = { kind: "file", path: "/star.png" };
    const lut = { id: "lut", kind: "lut", v: 1, enabled: true, mask: null, strength: 0.7, lut: { id: "k", name: "K", hash: null, input: "display" } };
    const crop = { ...at(doc, "photo").geometry, crop: { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 } };
    at(doc, "photo").children.push(
      createImageLayer({ id: "graded", anchor: { u: 0.5, v: 0.5 }, scale: 0.2, source, adjustments: [lut] }),
      createImageLayer({ id: "cut", anchor: { u: 0.2, v: 0.5 }, scale: 0.2, source, geometry: crop }),
      createImageLayer({ id: "plain", anchor: { u: 0.8, v: 0.5 }, scale: 0.2, source }),
    );
    io.loads = [];
    expect((await ask("edit", { document: doc })).error).toBe(undefined);
    expect(calls("gradeCanvas").map(([id, strength]) => [id, strength])).toEqual([["k", 1]]); // in full: its strength is drawn
    const [url, ...more] = io.loads.filter((loaded) => loaded.includes("/star.png"));
    expect([url, more, new Set(drawn)]).toEqual([expect.stringMatching(/star\.png.*[?&]/), [], new Set([url])]);
    expect(["graded", "cut", "plain"].map((id) => at(stored().doc, id).process)).toEqual([2, 2, 1]);
    // Read back it is the same document: nothing more is written in it.
    const again = copy(stored().doc);
    expect((await ask("edit", { document: again })).error).toBe(undefined);
    expect(stored().doc).toEqual(again);
    io.lut = new Error("unreadable");
    expect((await ask("edit", { document: doc })).error).toBe("unreadable");
    expect(calls("saveImage")).toEqual([]);
  });

  describe("a layer behind the subject", () => {
    const behind = async () => {
      const doc = await edited({ geometry: {}, layers: [CAPTION] });
      const photo = at(doc, "photo");
      photo.masks = [{ id: "depth", kind: "depth", v: 1, feather: 0.08, model: null }];
      photo.children[0].occlusion = { mask: "depth", invert: false, z: 0.4 };
      return doc;
    };

    it("has the photo's depth worked out, and says of which picture", async () => {
      expect((await ask("edit", { document: await behind() })).error).toBe(undefined);
      expect(calls("computeDepth")).toEqual([[{ sourcePath: PHOTO.pixelPath }]]);
      expect(stored().render.maskKeys).toEqual({ s1: { renditionKey: "r", modelKey: "m" } });
    });

    it("is an error where that can't be, and is not drawn in front instead", async () => {
      const doc = await behind();
      const why = "A layer is behind the photo's subject, and how deep the photo is cannot be worked out";
      io.depth = async () => { throw new Error("no model"); };
      expect((await ask("edit", { document: doc })).error).toBe(`${why}: no model`);
      io.depth = async () => ({ outputPath: null });
      expect((await ask("edit", { document: doc })).error).toBe(`${why}. Nothing was saved.`);
      // Of another photo: the file was written over meanwhile.
      io.depth = async () => ({ outputPath: "/cache/depth.png", srcW: 800, srcH: 1200 });
      expect((await ask("edit", { document: doc })).error).toBe(`${why}. Nothing was saved.`);
      io.can = { depth: false };
      expect((await ask("edit", { document: doc })).error).toBe(`${why} on this computer. Nothing was saved.`);
      expect(calls("saveImage")).toEqual([]);
    });

    it("is drawn in front where the file it is of was", async () => {
      io.can = { depth: false };
      expect((await ask("edit", { document: await behind(), needsDepth: false })).error).toBe(undefined);
      expect(calls("computeDepth")).toEqual([]);
      expect(stored().render.maskKeys).toBe(null);
    });

    it("needs none where it is hidden", async () => {
      const doc = await behind();
      at(doc, "photo").children[0].visible = false;
      expect((await ask("edit", { document: doc })).error).toBe(undefined);
      expect(calls("computeDepth")).toEqual([]);
    });
  });
});

// Laid out, and all it is drawn with fetched: what comes before the file.
describe("a document with groups in it", () => {
  const OUTSIDE = { h: { edge: "left", d: -4 }, v: { edge: "top", d: 0 }, of: "parent" };
  const ready = (doc, payload) => readyToSave(doc, { ...PHOTO, savePath: "/out/edit.jpg", ...payload }, { picture: new Picture(), loadImage: async (path) => Object.assign(new Picture(), { src: path }) });
  // The groups on the photo, and those beside it.
  async function grouped(onPhoto, onBoard = []) {
    const doc = await edited({ geometry: {}, layers: [CAPTION] });
    io.calls = [];
    at(doc, "photo").children.push(...onPhoto);
    doc.artboards[0].children.push(...onBoard);
    return doc;
  }
  const group = (id, children, patch) => createGroup({ id, children, ...patch });
  const words = (id, patch) => createTextLayer({ id, text: id, anchor: { u: 0.5, v: 0.5 }, ...patch });
  const beside = (id, patch) => createTextLayer({ id, text: id, place: { h: { edge: "left", d: 0.1 }, v: { edge: "top", d: 0.1 }, of: "parent" }, ...patch });

  it("a text in one says no font, size or colour: a new one's, as one in none", async () => {
    const { doc } = await ready(await grouped([group("g", [group("h", [words("deep")])])], [group("b", [beside("side")])]));
    for (const id of ["deep", "side"]) expect(at(doc, id)).toMatchObject(TEXT_DEFAULTS);
  });

  it("what is not to be seen is told of what is in one, and of nothing that one hides", async () => {
    const lost = (prefix) => [words(`${prefix} far`, { anchor: { u: 9, v: 9 } }), words(`${prefix} blank`, { text: " " })];
    const { unseen } = await ready(await grouped(
      [group("g", [...lost("shown"), words("bound", { text: "", bind: { content: "{lens_model}", from: "driver" } })]), group("hidden", [group("in it", lost("hidden"))], { visible: false })],
      [group("b", [beside("in"), beside("out", { place: OUTSIDE })]), group("c", [beside("gone", { place: OUTSIDE })], { visible: false })],
    ), { exifItem: { image_metadata: { lens_model: "RF 50mm" } } });
    expect(unseen).toEqual([{ id: "shown far", why: "outside" }, { id: "shown blank", why: "empty" }, { id: "out", why: "outside" }]);
  });

  it("one behind the subject in one has the photo's depth worked out, or is an error; one that is hidden with it has not", async () => {
    const behind = async (patch) => {
      const doc = await grouped([group("g", [group("h", [words("deep", { occlusion: { mask: "depth", invert: false, z: 0.4 } })])], patch)]);
      at(doc, "photo").masks = [{ id: "depth", kind: "depth", v: 1, feather: 0.08, model: null }];
      return doc;
    };
    await ready(await behind());
    expect(calls("computeDepth")).toEqual([[{ sourcePath: PHOTO.pixelPath }]]);
    await ready(await behind({ visible: false }));
    expect(calls("computeDepth")).toEqual([]);
    io.can = { depth: false };
    await expect(ready(await behind())).rejects.toThrow(/^A layer is behind the photo's subject, and how deep/);
    await ready(await behind(), { needsDepth: false });
  });
});

// Beside the photo the layout finds the camera's logo; on it one is the picture it was put there with.
describe("a camera's logo on the photo, in a recipe of one photo drawn on another", () => {
  const camera = (make, model) => ({ image_metadata: { camera_make: make, camera_model: model } });
  const [CANON, SONY, UNKNOWN, NONE] = [camera("Canon", "Canon EOS R5"), camera("SONY", "ILCE-7CM2"), camera("Acme Optics", "Acme One"), camera()];
  const NO_REGISTRY = buildLogoRegistry({ logos: [] });
  const LOGOS = { base: registry, registry, svgs: {}, brandLogos: {}, cameraNames: {}, namer: cameraNamer(registry), personal: [] };
  // What is stored of it is Canon's, here three wide to its two.
  const logo = (id, more) => createImageLayer({
    id, anchor: { u: 0.2, v: 0.9 }, rotation: 10, scale: 0.3, natural: { w: 1200, h: 800 }, tint: { color: "#b0b0b0" },
    source: { kind: "brand-logo", logoRef: { variant: "wordmark" }, bind: "driver" }, pixels: { kind: "asset", sha1: "c".repeat(40), ext: "png", path: "/canon.png" }, ...more,
  });
  async function drawn(nodes, payload, logos = LOGOS, change = (doc) => doc) {
    const doc = await edited({ geometry: {}, layers: [CAPTION] });
    at(doc, "photo").children = nodes;
    io.logos = [];
    return readyToSave(change(doc), { ...PHOTO, savePath: "/out/edit.jpg", ...payload }, { picture: new Picture(), loadImage: async (path) => Object.assign(new Picture(), { src: path }), logos });
  }

  it("is this one's camera's, of the same weight, with its middle where it was and in its colour, in a group too", async () => {
    const { doc, unseen } = await drawn([logo("one"), createGroup({ id: "g", children: [logo("two", { scale: 0.15 })] })], { exifItem: SONY, madeOnExif: CANON });
    expect(io.logos).toEqual(["sony:wordmark:#b0b0b0"]);
    for (const [id, scale] of [["one", 0.3], ["two", 0.15]]) {
      const { pixels, natural, scale: width, ...own } = at(doc, id);
      const { pixels: _pixels, natural: _natural, scale: _scale, ...given } = logo(id);
      expect(own).toEqual(given);
      expect(pixels.kind).toBe("blob");
      const aspect = natural.w / natural.h;
      expect(aspect).toBeGreaterThan(4);
      // Its height goes as that of one beside the photo does (doc/layout.js).
      expect(width / aspect / logoHeightFactor(aspect)).toBeCloseTo(scale / 1.5 / logoHeightFactor(1.5), 12);
    }
    expect(unseen).toEqual([]);
  });

  it("is called by this one's camera where it was called by the other, not where the user named it", async () => {
    const { doc } = await drawn([logo("one", { name: "Canon" }), logo("mine", { name: "Corner" }), logo("none")], { exifItem: SONY, madeOnExif: CANON });
    expect(["one", "mine", "none"].map((id) => at(doc, id).name)).toEqual(["Sony", "Corner", null]);
  });

  it("is called by the brand where it is the brand's, whichever logo the user has for one model of it", async () => {
    const personal = [["logo_r5", "My R5"], ["logo_a7c", "My A7C"]].map(([id, name]) => ({ id, name, aspect: 2, path: `/${id}.png` }));
    const own = withBrandLogos(registry, { "canon#canon eos r5": "logo_r5", "sony#ilce-7cm2": "logo_a7c" }, personal);
    const brands = logo("brand", { name: "Canon", source: { kind: "brand-logo", logoRef: { variant: "wordmark", scope: "brand" }, bind: "driver" } });
    const { doc } = await drawn([brands, logo("model", { name: "My R5" })], { exifItem: SONY, madeOnExif: CANON }, { ...LOGOS, registry: own, personal });
    expect(["brand", "model"].map((id) => at(doc, id).name)).toEqual(["Sony", "My A7C"]);
  });

  it("stays as it is where the camera is the same, the photo says none, or it is the photo it was made on", async () => {
    const nodes = [logo("one"), createGroup({ id: "g", children: [logo("two")] })];
    for (const payload of [{ exifItem: CANON, madeOnExif: CANON }, { exifItem: NONE, madeOnExif: CANON }, { exifItem: SONY }]) {
      expect(at((await drawn(nodes, payload)).doc, "photo").children).toEqual(nodes);
    }
  });

  it("is this one's camera's too where nobody knows any more which photo it was made on", async () => {
    // By its shape it could be Canon's as it is.
    PICTURE.width = Math.round(PICTURE.height * registry.byId.get("canon").variants.find(({ id }) => id === "wordmark").aspect);
    try {
      for (const [exifItem, key] of [[CANON, "canon"], [SONY, "sony"]]) {
        expect(at((await drawn([logo("one")], { exifItem, madeOnExif: {} })).doc, "one").pixels.kind).toBe("blob");
        expect(io.logos).toEqual([`${key}:wordmark:#b0b0b0`]);
      }
    } finally {
      PICTURE.width = 1200;
    }
  });

  it("is not seen where this camera has none, and that is told as of one beside the photo", async () => {
    const { doc, unseen } = await drawn([logo("one"), logo("hidden", { visible: false })], { exifItem: UNKNOWN, madeOnExif: CANON });
    expect(at(doc, "one").visible).toBe(false);
    expect(unseen).toEqual([{ id: "one", why: "noLogo" }]);
  });

  // What it was put there with is the other camera's.
  it.each([["it", LOGOS], ["the list of them", { ...LOGOS, base: NO_REGISTRY, registry: NO_REGISTRY, isUnread: true }]])("nor where this one's cannot be read, nor %s, beside the photo either, which the save counts", async (_what, logos) => {
    io.noLogos = true;
    const place = { of: "parent", h: { edge: "left", d: 0.1 }, v: { edge: "bottom", d: 0.1 } };
    const own = [logo("one"), logo("hidden", { visible: false })];
    const beside = ["beside", "none"].map((id) => createImageLayer({ ...logo(id), anchor: undefined, scale: undefined, pixels: undefined, place, height: 0.1, ...(id === "none" && { visible: false }) }));
    const onBoard = (doc) => { doc.artboards[0].children.push(...beside); return doc; };
    const { doc, unseen, save } = await drawn(own, { exifItem: SONY, madeOnExif: CANON }, logos, onBoard);
    expect(at(doc, "one").visible).toBe(false);
    expect(unseen).toEqual([]);
    const saved = await save();
    expect(saved.missingLogos).toBe(2);
    expect(saved).not.toHaveProperty("missing");
    // Another model of the make may have a logo of its own.
    const another = camera("SONY", "ILCE-1");
    expect(at((await drawn([logo("one")], { exifItem: SONY, madeOnExif: another }, logos)).doc, "one").visible).toBe(!logos.isUnread);
    // The same camera's on the photo is as it is stored.
    const same = await drawn(own, { exifItem: CANON, madeOnExif: CANON }, logos, onBoard);
    expect(at(same.doc, "one").visible).toBe(true);
    expect((await same.save()).missingLogos).toBe(1);
  });
});

describe("another frame in place of the one a file has", () => {
  const instances = (doc) => doc.artboards[0].children.filter(({ type }) => type === "instance");

  it("is the frame a photo is given, whatever the one before", async () => {
    const plain = await framed("border-stack");
    const from = await framed("bar-id", { ratio: "1:1", background: "#123456" });
    const reply = await ask("frame", { templateId: "border-stack", document: from });
    expect(reply).toMatchObject({ template_id: "border-stack", recipe: { stored: true } });
    // The ratio and the colour of the one before are not the new one's.
    expect(stored().doc).toEqual(plain);
    expect(instances(stored().doc).map(({ component }) => component)).toEqual(["builtin:border-stack@1"]);
  });

  it("takes the options that are given", async () => {
    const from = await framed("bar-id");
    await ask("frame", { templateId: "border-stack", document: from, options: { ratio: "1:1" } });
    expect(stored().doc.artboards[0].size.aspect).not.toBe(null);
  });

  it("keeps the edit's own layers and what was placed beside the photo", async () => {
    const from = await framed("bar-id");
    at(from, "photo").children.push(createTextLayer({ ...TEXT_DEFAULTS, id: "mine", text: "TOKYO", anchor: { u: 0.5, v: 0.5 } }));
    from.artboards[0].children.push(createTextLayer({ ...TEXT_DEFAULTS, id: "sign", text: "me", place: { h: { edge: "left", d: 0 }, v: { edge: "bottom", d: 0 }, of: "parent" } }));
    await ask("frame", { templateId: "border-stack", document: from });
    expect(at(stored().doc, "mine").text).toBe("TOKYO");
    expect(at(stored().doc, "sign").text).toBe("me");
  });

  it("the same template goes on without what the user took out of it, or that would be there twice", async () => {
    const from = await framed("bar-id");
    instances(from)[0].detached = ["model"];
    await ask("frame", { templateId: "bar-id", document: from });
    expect(instances(stored().doc)[0].detached).toEqual(["model"]);
    await ask("frame", { templateId: "border-stack", document: from });
    expect(instances(stored().doc)[0]).not.toHaveProperty("detached");
  });

  it("that can't be drawn is an answer and no error, and nothing is written; one that isn't saved is an error", async () => {
    const from = await framed("bar-id");
    at(from, "photo").children.push(createImageLayer({ id: "star", anchor: { u: 0.5, v: 0.5 }, scale: 0.2, source: { kind: "file", path: "/gone.png" } }));
    expect(await ask("frame", { templateId: "border-stack", document: from })).toEqual({ cannot: "could not load image: /gone.png" });
    expect(io.calls).toEqual([]);
    expect((await ask("frame", { templateId: "no-such", document: from })).error).toMatch(/^unknown frame template/);
  });
});

describe("whether a file's frame can be replaced", () => {
  const answerOf = (doc, patch) => ({
    assetId: "out", doc, readOnly: null, missing: [], lut: null,
    recipe: { kind: "afterframe.edit-recipe", v: 1, doc, file: { format: "jpeg", quality: 92, width: 1, height: 1, slice: null, fingerprint: PRINT }, render: { route: "canvas", app: "0", maskKeys: null }, provenance: { via: "agent" }, assets: [] },
    source: { assetId: "7", state: "present", changed: false }, output: { version: "1", changed: false }, ...patch,
  });
  const asked = async (doc, patch) => (await ask("reframe", { answer: answerOf(doc, patch) })).refusal;
  const refusal = async (doc, patch) => (await asked(doc, patch))?.reason ?? null;

  it("is where it has a template's, or no margins at all", async () => {
    expect(await refusal(await framed())).toBe(null);
    expect(await refusal(await edited({ geometry: { quarter_turns: 1 }, layers: [CAPTION] }))).toBe(null);
  });

  it("is not where the margins, or what is in them, are the user's own", async () => {
    expect(await refusal(await edited())).toBe("ownMargins");
    // Empty ones, too.
    expect(await refusal(await edited({ canvas: { pad: { bottom: 0.2 } } }))).toBe("ownMargins");
    const placed = await edited({ geometry: {}, layers: [CAPTION] });
    placed.artboards[0].size.aspect = "1:1";
    expect(await refusal(placed)).toBe("ownMargins");
    placed.artboards[0].size.aspect = null;
    placed.artboards[0].children.push(createTextLayer({ ...TEXT_DEFAULTS, id: "sign", text: "me", place: { h: { edge: "left", d: 0 }, v: { edge: "bottom", d: 0 }, of: "parent" } }));
    expect(await refusal(placed)).toBe("ownMargins");
    // Nor where all of that is in a group.
    placed.artboards[0].children.push(createGroup({ id: "g", children: placed.artboards[0].children.splice(1) }));
    expect(await refusal(placed)).toBe("ownMargins");
  });

  it("is not where the editor wouldn't open the original, or not draw all of it", async () => {
    const doc = await framed();
    expect(await refusal(doc, { source: null })).toBe("notInLibrary");
    expect(await refusal(doc, { source: { state: "missing", changed: null } })).toBe("missing");
    expect(await refusal(doc, { source: { state: "present", changed: true } })).toBe("sourceChanged");
    expect(await refusal(doc, { output: { version: "2", changed: true } })).toBe("outputChanged");
    expect(await refusal(doc, { readOnly: { reason: "newer-recipe", at: "v" } })).toBe("newer");
    expect(await refusal(doc, { missing: [{}] })).toBe("pictures");
    expect(await refusal(doc, { lut: { state: "missing" } })).toBe("lut");
    expect(await refusal(doc, { lut: { state: "changed" } })).toBe("lut");
    expect(await refusal(doc, { lut: { state: "same" } })).toBe(null);
  });

  it("goes by the picture the edit is on, and says which that is", async () => {
    const doc = await framed();
    doc.sources.s2 = { ...doc.sources.s1, assetId: "20", path: "/photos/a_repaint.png" };
    const photo = at(doc, "photo");
    photo.source = { kind: "source", sid: "s2" };
    photo.sourceVersions = [{ source: photo.source, via: "repaint", at: "2026-12-23T08:00:00Z", job: null }];
    const source = { state: "missing", changed: null };
    const sources = (state, changed = null) => ({ source, sources: { s1: source, s2: { state, changed } } });
    expect(await asked(doc, sources("present", false))).toBe(null);
    expect(await asked(doc, sources("missing"))).toEqual({ reason: "missing", via: "repaint" });
    expect(await asked(doc, sources("present", true))).toEqual({ reason: "sourceChanged", via: "repaint" });
    expect(await asked(doc, { source: null })).toEqual({ reason: "notInLibrary", via: null });
  });
});
