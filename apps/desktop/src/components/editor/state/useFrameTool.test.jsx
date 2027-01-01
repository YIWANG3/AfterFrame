// What the templates' thumbnails are drawn on: the photo as it is seen, and when. And
// what is saved as a template. How each is drawn is frameThumbnails.test.js's.

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const files = vi.hoisted(() => ({ saved: [], stickers: [], asked: 0, inUse: false }));
const stored = vi.hoisted(() => ({ profile: {} }));
vi.mock("../../../api", () => {
  // Each read is another object, as one over IPC is.
  return { default: {
    getAssetDetailById: async () => null,
    getWatermarkProfile: async () => structuredClone(stored.profile),
    listFrameTemplates: async () => structuredClone(files.saved.at(-1) ?? []),
    saveFrameTemplates: async (next) => {
      files.saved.push(next);
      return next;
    },
    has: (method) => method === "stickerList",
    stickerList: async () => {
      files.asked += 1;
      if (files.inUse) throw new Error("EBUSY");
      return files.stickers;
    },
  } };
});
// The name the logos give the photo's camera (frameLogos.labelExif), if any.
const labels = vi.hoisted(() => ({ camera: null }));
let announce; // the cameras' logos are others now
const marks = vi.hoisted(() => ({ registry: { byId: new Map(), match: {} }, svgs: {}, prepare: async () => null }));
vi.mock("../render/brandLogos", () => ({
  loadLogoRegistry: async () => ({ base: { byId: new Map(), match: {} }, registry: marks.registry, svgs: marks.svgs }),
  labelledExif: (exif, logos) => (logos && labels.camera ? { ...exif, camera_label: labels.camera } : exif),
  prepareLogoNeed: (need) => marks.prepare(need),
  setBrandLogo: async () => {},
  subscribeBrandLogos: (listener) => {
    announce = listener;
    return () => {};
  },
}));
vi.mock("../mockups", async (original) => ({ ...(await original()), mockupMatchFor: () => "own" }));
vi.mock("../render/inMemoryCopy", () => ({ inMemoryCopy: async (canvas) => canvas }));
// What is drawn, and of which photo and document.
const drawn = vi.hoisted(() => ({ thumbs: [], sets: [] }));
vi.mock("./frameThumbnails", () => ({
  drawThumbnails: async (given) => {
    drawn.thumbs.push(given.small);
    drawn.sets.push(given);
    return { thumbs: new Map(given.templates.map(({ id }) => [id, `thumb ${drawn.sets.length}`])) };
  },
}));

import { createGroup, createImageLayer } from "../../../../shared/editDocument.mjs";
import { testHooksInPlace } from "../../../testing/testHooksInPlace";
import { withColors } from "../doc/frameColors";
import { resolveArtboard } from "../doc/layout";
import { mapAttached, patchFeather } from "../doc/commands";
import { addPlaced, fillOfBg, setMockup } from "../doc/frameCommands";
import { gathered } from "../doc/nodeTree";
import { setPictureLut } from "../doc/pictureEdits";
import { builtin, framed, openBoard, ownSticker, ownText } from "../doc/testing/boardEdit";
import { EXIF, envOf, measure } from "../doc/testing/todaysFrame";
import { userTemplateFromArtboard } from "../doc/userTemplate";
import { FRAME_TEMPLATES } from "../frameTemplates";
import { GENERIC_MOCKUPS, MOCKUPS } from "../mockups";
import { editedSrc, gradePicturesWith, lutsReplaced } from "../render/editedPicture";
import { loadSticker } from "../render/stickerPictures";
import { recorder } from "../render/testing/recordingContext";
import { useFrameResources } from "./useFrameResources";
import { useFrameTool } from "./useFrameTool";

const CROP = { x: 0.1, y: 0.2, width: 0.5, height: 0.6 };
const SIZE = { width: 1100, height: 880 }; // of it, of 2200×1467
const item = { asset_id: "a" };

const hooks = testHooksInPlace();

// Just enough of a document for a component that draws nothing, with canvases that
// log what they are told.
let r;
function stubDocument() {
  r = recorder();
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = { ...on, nodeType: 9, createElement: r.document.createElement };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document };
}

let root;
let tool; // what the hook returned last
let props;
let plains; // every draw() of the plain layer: { canvas }
function Host(hookProps) {
  const resources = useFrameResources({ active: hookProps.active, item: hookProps.item });
  tool = useFrameTool({ ...hookProps, resources });
  return null;
}
const show = ({ plain, ...patch } = {}) => {
  props = { ...props, ...patch, plain: { ...props.plain, ...plain } };
  return act(async () => root.render(<Host {...props} />));
};
const later = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  drawn.thumbs.length = 0;
  drawn.sets.length = 0;
  stored.profile = {};
  files.saved.length = 0;
  files.asked = 0;
  files.inUse = false;
  labels.camera = null;
  Object.assign(marks, { registry: { byId: new Map(), match: {} }, svgs: {}, prepare: async () => null });
  plains = [];
  root = createRoot(stubDocument());
  props = {
    active: true, item, transformedPreview: r.picture("base", 2200, 1467), doc: openBoard().doc,
    plain: {
      ready: true, key: "as it is",
      draw: () => {
        const canvas = r.picture(`plain ${plains.length}`, SIZE.width, SIZE.height);
        plains.push({ canvas });
        return canvas;
      },
    },
  };
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the thumbnails", () => {
  it("are of the photo as it is seen, smaller, scaled down smoothly: one copy for them all", async () => {
    await show();
    await later(300);
    expect(tool.thumbs.size).toBe(FRAME_TEMPLATES.length);
    expect([drawn.sets.length, hooks().thumbs().frame]).toEqual([1, 1]);
    expect(drawn.sets[0]).toMatchObject({ doc: props.doc, templates: FRAME_TEMPLATES, photoKey: "as it is" });
    expect(plains).toHaveLength(1);
    const small = drawn.thumbs[0];
    expect([small.width, small.height]).toEqual([260, 208]);
    expect(new Set(drawn.thumbs).size).toBe(1);
    const name = r.nameOf(small);
    const told = r.log.filter(([on]) => on === `${name}.ctx`).map(([, ...what]) => what);
    expect(told).toEqual([["imageSmoothingQuality", "high"], ["drawImage", "plain 0", 0, 0, 260, 208]]);
    expect(plains[0].canvas.width).toBe(0); // let go of
  });

  it("are laid out with the stickers they are drawn from: the edit's, and a user template's, loaded once", async () => {
    vi.stubGlobal("Image", class { complete = true; naturalWidth = 8; });
    const cat = { complete: true, naturalWidth: 300 };
    await show({ stickerImageCache: new Map([["/stickers/cat.png", cat]]) });
    await later(300);
    const [{ resources, pictures }] = drawn.sets;
    const [ofEdit, ofTemplate] = ["cat", "dog"].map((name) => ({ kind: "file", path: `/stickers/${name}.png` }));
    for (const source of [ofEdit, ofTemplate]) resources.get("stickers", source);
    await later(0);
    expect(resources.get("stickers", ofEdit)).toBe(cat);
    expect(pictures.get("/stickers/cat.png")).toBe(cat);
    expect(resources.get("stickers", ofTemplate).src).toBe("media:///stickers/dog.png");
    expect(resources.get("stickers", ofTemplate)).toBe(pictures.get("/stickers/dog.png"));
    expect(props.stickerImageCache.size).toBe(1); // the edit's has no more for it
  });

  it("let go of a photo's stickers with it: one cut out of it can be tens of megabytes", async () => {
    vi.stubGlobal("Image", class { complete = true; naturalWidth = 8; });
    const cut = { kind: "file", path: "/stickers/cat.png" };
    await show({ stickerImageCache: new Map([["data:cut", {}], ["/stickers/cat.png", { complete: true, naturalWidth: 300 }]]) });
    await later(300);
    const [{ resources, pictures }] = drawn.sets;
    resources.get("stickers", cut);
    await later(0);
    expect(resources.get("stickers", cut)).not.toBeNull();
    await show({ item: { asset_id: "b" }, stickerImageCache: new Map([["data:other", {}]]), plain: { key: "another photo" } });
    await later(300);
    expect(drawn.sets).toHaveLength(2);
    expect(drawn.sets[1]).toMatchObject({ resources, pictures }); // the logos' and cameras' stay
    expect([...pictures.keys()]).toEqual(["data:other"]);
    expect(resources.get("stickers", cut)).toBeNull();
  });

  it("are made again once the LUT's file of a picture on the photo is replaced, and keep none of it as it was before", async () => {
    vi.stubGlobal("Image", class { complete = true; naturalWidth = 900; naturalHeight = 300; });
    let version = 1;
    gradePicturesWith(async () => ({}), { versionOf: () => version });
    try {
      const at = (strength) => openBoard().attach(ownSticker()).run((doc) => setPictureLut(doc, "cat", { id: "a", name: "A", strength })).doc;
      const cached = (strength) => {
        const src = editedSrc("/cat.png", { geometry: null, lut: { id: "a", strength }, radius: 0 });
        return new Map([[src, loadSticker(src)]]);
      };
      await show({ doc: at(0.5), stickerImageCache: cached(0.5) });
      await later(300);
      await act(async () => lutsReplaced()); // of another's
      await later(300);
      expect(drawn.sets).toHaveLength(1);
      version = 2;
      await act(async () => lutsReplaced());
      await later(300);
      expect(drawn.sets).toHaveLength(2);
      const next = cached(0.6);
      await show({ doc: at(0.6), stickerImageCache: next });
      await later(300);
      expect(drawn.sets).toHaveLength(3);
      expect([...drawn.sets[2].pictures]).toEqual([...next]);
    } finally {
      gradePicturesWith(null);
    }
  });

  it("are not made before the photo is under the LUT chosen", async () => {
    await show({ plain: { ready: false } });
    await later(1000);
    expect([plains.length, tool.thumbs.size]).toEqual([0, 0]);
    await show({ plain: { ready: true, key: "under the LUT" } });
    await later(300);
    expect([plains.length, tool.thumbs.size]).toEqual([1, FRAME_TEMPLATES.length]);
  });

  it("are given up for another LUT's as soon as that is chosen, and stay until those are there", async () => {
    await show();
    await later(300);
    const before = tool.thumbs;
    await show({ plain: { key: "another crop" } });
    await later(150);
    await show({ plain: { ready: false } });
    await later(1000);
    expect(plains.length).toBe(1);
    expect(tool.thumbs).toBe(before);
    await show({ plain: { ready: true, key: "another LUT" } });
    await later(300);
    expect(plains.length).toBe(2);
    expect(tool.thumbs).not.toBe(before);
  });

  it("are made again for another look of the photo, once it has been still, and for nothing else", async () => {
    await show();
    await later(300);
    await show({ normalizedCrop: { ...CROP } });
    await show({ active: false });
    await show({ active: true });
    await later(1000);
    expect(plains.length).toBe(1);
    for (const key of ["a step", "another", "the last"]) {
      await show({ plain: { key } });
      await later(100);
    }
    expect(plains.length).toBe(1);
    await later(200);
    expect(plains.length).toBe(2);
  });

  // R2's C9: a thumbnail is what clicking it puts on, the rest of the edit with it.
  it("are made again for what is on the photo, and not for a template put on, nor its ratio", async () => {
    const edit = openBoard();
    await show({ doc: edit.doc });
    await later(300);
    for (const id of ["bar-id", "camera-screen"]) {
      await show({ doc: edit.template(builtin(id)).doc });
      await later(300);
    }
    expect([plains.length, hooks().thumbs().frame]).toEqual([1, 1]);
    await show({ doc: edit.attach(ownText({ id: "words" })).doc });
    await later(100);
    await show({ doc: edit.run((d) => mapAttached(d, (node) => ({ ...node, text: "Other words" }))).doc });
    await later(100);
    expect(plains.length).toBe(1);
    await later(100);
    expect([plains.length, hooks().thumbs().frame]).toEqual([2, 2]);
    expect(drawn.sets[1].doc).toBe(edit.doc);
  });

  // R4's 乙 15: a layer behind the subject is hidden on a thumbnail where the photo's depth
  // is near, once its field is there; another field draws a photo with none the same.
  it.each([
    ["", (doc) => doc],
    [", in a group", (doc) => gathered(doc, ["behind"], createGroup({ id: "g" }))],
  ])("are made again for the photo's depth once it is there, where something is behind the subject%s, and not for nothing", async (_where, put) => {
    const edit = openBoard();
    await show({ doc: edit.doc });
    await later(300);
    const field = { canvas: { width: 64, height: 48 }, fw: 64, fh: 48 };
    await show({ depth: field });
    await later(300);
    expect([drawn.sets.length, drawn.sets[0].depth]).toEqual([1, null]);
    await show({ doc: edit.run((d) => patchFeather(d, 0.3)).attach(ownText({ id: "behind", zPosition: 0.5 })).run(put).doc, depth: null });
    await later(300);
    expect([drawn.sets.length, drawn.sets[1].depth]).toEqual([2, null]);
    await show({ depth: field });
    await later(300);
    expect([drawn.sets.length, drawn.sets[2].depth]).toEqual([3, field]);
    expect(plains.length).toBe(3);
  });

  it("are made again for the author, which is read again each time they are shown", async () => {
    await show();
    await later(300);
    await show({ active: false });
    stored.profile = { author: "Someone" };
    await show({ active: true });
    await later(300);
    expect([plains.length, hooks().thumbs().frame]).toEqual([2, 2]);
    expect(drawn.sets[1].profile).toEqual({ author: "Someone" });
  });
});

const SVGS = { "acme.svg": "<svg/>" };
it.each([
  ["the camera's: none", null, SVGS, null],
  ["the camera's without its SVG: what is to be there instead", null, {}, "instead"],
  ["one of the user's: that too", "mine", SVGS, "instead"],
])(
  "a logo that can't be had is, of %s", async (_what, personal, svgs, given) => {
    const variant = { id: "wordmark", kind: "wordmark", aspect: 4, personal, file: personal ? null : "acme.svg" };
    marks.svgs = svgs;
    marks.registry = { byId: new Map([["acme", { id: "acme", variants: personal ? [] : [variant], ...(personal ? { mine: variant } : null) }]]), match: { acme: "acme" } };
    marks.prepare = async ({ color }) => {
      if (color === "#ffffff") throw new Error("could not draw a logo");
      return `the logo in ${color}`;
    };
    await show({ item: { asset_id: "acme", image_metadata: { camera_make: "Acme", camera_model: "One" } } });
    const inColor = (color) => tool.brandLogoFor({ variant: "wordmark", color }, "instead");
    expect(await inColor("#141414")).toBe("the logo in #141414");
    expect(await inColor("#ffffff")).toBe(given);
    marks.registry = { byId: new Map(), match: {} };
    await act(async () => { announce(); });
    expect(await inColor("#141414")).toBe("instead");
  },
);

describe("Save as template", () => {
  // bar-id, its white bar made black: its words are drawn light.
  const onBlack = () => {
    const edit = framed("bar-id").fill(fillOfBg({ mode: "solid", color: "#000000" }));
    const env = envOf(EXIF["Canon R5"]);
    return { doc: edit.doc, layout: withColors(edit.doc, resolveArtboard(edit.doc, env), env) };
  };

  it("keeps the artboard as it is seen, and puts it first among the user's", async () => {
    await show();
    const { doc, layout } = onBlack();
    let made;
    await act(async () => { made = await tool.saveTemplate("Mine", { doc, layout, measure }); });
    const { template } = made;
    expect(template.id).toMatch(/^user:/);
    const { fromFiles, ...given } = userTemplateFromArtboard(doc, layout, { id: template.id, name: "Mine", measure, exif: {} });
    expect(fromFiles).toBe(0);
    expect(made).toEqual(given);
    // The model's line is drawn light, not in the template's dark ink, and so it is kept.
    const drawn = layout.resolved.frame.filter(({ type }) => type === "text").map(({ fillColor }) => fillColor);
    expect(drawn[0]).toBe("#f4f4f4");
    expect(template.layers.filter(({ type }) => type === "text").map(({ fillColor }) => fillColor)).toEqual(drawn);
    expect(files.saved).toEqual([[template]]);
    expect(tool.templates[0]).toEqual(template);
  });

  // An edit that was opened has its pictures in edit-assets.
  it("has the library's stickers and no other picture, and asks for them only where there is one", async () => {
    await show();
    const sha1 = "ab".repeat(20);
    const env = envOf(EXIF["Canon R5"]);
    const place = { h: { edge: "right", d: 0.1 }, v: { edge: "bottom", d: 0.05 }, of: "parent" };
    const cat = (source) => addPlaced(framed("bar-id").doc, createImageLayer({ id: "cat", source, natural: { w: 2, h: 1 }, height: 0.1, place }));
    const paths = async (doc) => {
      let made;
      await act(async () => { made = await tool.saveTemplate("Mine", { doc, layout: resolveArtboard(doc, env), measure }); });
      return [made.template.layers.map(({ stickerPath }) => stickerPath).filter(Boolean), made.skipped, files.asked];
    };
    const path = `/stickers/${sha1}.png`;
    const kept = { kind: "asset", sha1, ext: "png", path: `/library/edit-assets/ab/${sha1}.png` };
    files.stickers = [{ id: sha1, path }];
    expect(await paths(framed("bar-id").doc)).toEqual([[], 0, 0]);
    expect(await paths(cat({ kind: "library", id: sha1, path }))).toEqual([[path], 0, 1]);
    expect(await paths(cat(kept))).toEqual([[path], 0, 2]);
    expect(await paths(cat({ kind: "file", path: "/Users/me/Paris.jpg" }))).toEqual([[], 1, 3]);
    files.stickers = [];
    expect(await paths(cat(kept))).toEqual([[], 1, 4]);
  });

  it("needs no sticker library for pictures that are in no template, hidden or attached to the photo", async () => {
    await show();
    files.inUse = true;
    const env = envOf(EXIF["Canon R5"]);
    const place = { h: { edge: "right", d: 0.1 }, v: { edge: "bottom", d: 0.05 }, of: "parent" };
    const paris = { id: "paris", source: { kind: "file", path: "/Users/me/Paris.jpg" }, natural: { w: 2, h: 1 }, height: 0.1, place };
    const saved = async (doc) => {
      await act(async () => { await tool.saveTemplate("Mine", { doc, layout: resolveArtboard(doc, env), measure }); });
      return files.asked;
    };
    const shownOne = addPlaced(framed("bar-id").doc, createImageLayer(paris));
    expect(await saved(addPlaced(framed("bar-id").doc, { ...createImageLayer(paris), visible: false }))).toBe(0);
    expect(await saved(framed("bar-id").attach({ ...ownSticker(), src: paris.source.path }).doc)).toBe(0);
    expect(files.saved).toHaveLength(2);
    await expect(saved(shownOne)).rejects.toThrow("EBUSY");
    expect(files.saved).toHaveLength(2);
  });

  // The photo's EXIF names no camera there is a picture of; the name the logos give it does.
  it("saves the photo's own camera, by the name the logos give it, as the next photo's own", async () => {
    await show();
    await later(300);
    const camera = MOCKUPS.find(({ id }) => !Object.values(GENERIC_MOCKUPS).includes(id));
    const edit = framed("camera-screen").run((doc) => setMockup(doc, { id: camera.id }));
    const env = envOf(EXIF["Canon R5"]);
    const shown = { doc: edit.doc, layout: resolveArtboard(edit.doc, env), measure };
    const saved = async () => {
      let made;
      await act(async () => { made = await tool.saveTemplate("Mine", shown); });
      return made.template.canvas.mockup.id;
    };
    expect(await saved()).toBe(camera.id);
    labels.camera = camera.name;
    expect(await saved()).toBe("auto");
  });

  it("keeps both of two saved at once: the second waits, and is put to what the first left", async () => {
    await show();
    const shown = { ...onBlack(), measure };
    await act(async () => { await Promise.all([tool.saveTemplate("One", shown), tool.saveTemplate("Two", shown)]); });
    expect(files.saved.map((list) => list.map(({ name }) => name))).toEqual([["One"], ["Two", "One"]]);
  });

  it("is nothing without a picture", async () => {
    await show({ transformedPreview: null });
    let made;
    await act(async () => { made = await tool.saveTemplate("Mine", { ...onBlack(), measure }); });
    expect([made, files.saved]).toEqual([null, []]);
  });
});
