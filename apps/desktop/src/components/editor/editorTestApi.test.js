// What the test backdoor says is on screen: the photo through its window, with the
// sharp raster over it or without, or the artboard, in a frame; where the crop is; and
// the edit there is.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createGroup, deepFreeze, validateDoc } from "../../../shared/editDocument.mjs";
import { testHooks } from "../../testHooks";
import { createTestHooks } from "../../testing/createTestHooks";
import { testHooksInPlace } from "../../testing/testHooksInPlace";
import { affine, geometryFromLegacy, makeFrames } from "../../../shared/editGeometry.mjs";
import { boardOf, photoOf, setNodeFields } from "./doc/commands";
import { componentFromBuiltin, componentFromUserTemplate } from "./doc/components";
import { createEditHistory } from "./doc/editHistory";
import { resolveArtboard } from "./doc/layout";
import { frameOf, patchOverride, setHidden } from "./doc/frameCommands";
import { UNKNOWN_CAMERA, openBoard, ownText } from "./doc/testing/boardEdit";
import { EXIF, envOf, savedTemplate } from "./doc/testing/todaysFrame";
import { gathered } from "./doc/nodeTree";
import { artboardLayersOf, asWritten, createEditorTestApi, framedLike, nodesOf, withUnseen } from "./editorTestApi";
import { FRAME_TEMPLATES } from "./frameTemplates";
import { getBasePlacement, getStageBounds, layersInset } from "./imageMath";
import { depthPlacement } from "./render/depthProjection";
import { drawablesOf } from "./render/drawables";
import { drawLayersOnCanvas } from "./render/drawLayers";
import { exportPixelsOf, imageOf, planDocument } from "./render/renderPlan";
import { roiRectInS2n } from "./render/roiRaster";
import { recorder } from "./render/testing/recordingContext";
import { editOf, screenCrop } from "./state/cropGestures";
import { BASE_STATE } from "./state/editorStateModel";
import { createDefaultLayer } from "./textState";

// The methods over a bag of handles, or over what `latest` gives of it now.
const buildEditorTestApi = (bag, latest = () => bag, hooks = createTestHooks()) => createEditorTestApi(latest, hooks);

// A canvas on the page that says which of its pixels is read: [its name, x, y], and
// [its name, x, y, "own"] for one read off it directly.
let reads;
function canvasOf(name, width, height, style = {}) {
  return {
    name, width, height, isConnected: true,
    style: { display: "block", visibility: "visible", ...style },
    getBoundingClientRect: () => ({ width: 100, height: 100 }),
    getContext: () => ({
      getImageData: (x, y) => {
        reads.push([name, x, y, "own"]);
        return { data: [4, 5, 6, 255] };
      },
    }),
  };
}
beforeEach(() => {
  reads = [];
  vi.stubGlobal("getComputedStyle", ({ style }) => style);
  vi.stubGlobal("document", {
    createElement: () => ({
      getContext: () => ({
        drawImage: ({ name }, x, y, w, h) => {
          expect([w, h]).toEqual([1, 1]);
          reads.push([name, x, y]);
        },
        getImageData: () => ({ data: [1, 2, 3, 255] }),
      }),
    }),
  });
});
afterEach(() => vi.unstubAllGlobals());

const CROP = { x: 0.25, y: 0.5, width: 0.5, height: 0.25 };
const frames = (geometry = {}) => makeFrames(geometryFromLegacy({ normalizedCrop: CROP, ...geometry }), { s1: { w: 4000, h: 2000 } });
const BOX = { x: 800, y: 900, w: 2400, h: 700 };
const ref = (current = null) => ({ current });

// The stage's picture of the photo (PlanCanvas) without a frame: what is drawn on it, the
// sharp raster in its box of the photo by default, or the whole preview.
const RASTER_DRAWN = () => ({
  mode: "photo", key: "box", tier: "roi", lutId: null, width: 1200, height: 350,
  box: roiRectInS2n(frames(), BOX), settled: true, fallback: false,
});
const PREVIEW_DRAWN = {
  mode: "photo", key: "preview|1", tier: "preview", lutId: null, width: 2200, height: 1100,
  box: { x: 0, y: 0, w: 1, h: 1 }, settled: true, fallback: false,
};
const planCanvas = (drawn, name, style) => ref({
  canvas: canvasOf(name, drawn?.width ?? 300, drawn?.height ?? 150, style), mode: drawn?.mode ?? "photo", drawn: () => drawn,
});
// The editor with the photo through its window: the raster drawn, unless `drawn` says else.
const photo = ({ drawn = RASTER_DRAWN(), style, hooks, ...patch } = {}) => buildEditorTestApi({
  lutTool: {}, stickerTool: {}, frames: frames(), roi: { key: "box", box: BOX, scale: 0.5 },
  planCanvasRef: planCanvas(drawn, drawn?.tier === "preview" ? "preview" : "raster", style), ...patch,
}, undefined, hooks);
// The editor with the artboard.
const DRAWN = {
  key: "plain", tier: "preview", lutId: null, width: 1200, height: 1000,
  content: { x: 100.5, y: 50, width: 1000, height: 250 }, settled: true,
};
const artboard = (drawn = DRAWN, { style, ...patch } = {}) => photo({
  planCanvasRef: ref({ canvas: canvasOf("artboard", 1200, 1000, style), mode: "artboard", drawn: () => drawn && { mode: "artboard", ...drawn } }),
  ...patch,
});

describe("getArtboard", () => {
  it("is what is drawn on it", () => {
    expect(artboard().getArtboard()).toEqual(DRAWN);
  });

  it("is null without a frame, before it is drawn, and while it is not seen", () => {
    expect(photo().getArtboard()).toBe(null);
    expect(artboard(null).getArtboard()).toBe(null);
    expect(artboard(DRAWN, { style: { display: "none" } }).getArtboard()).toBe(null);
    expect(artboard(DRAWN, { style: { visibility: "hidden" } }).getArtboard()).toBe(null);
  });
});

describe("getRoi", () => {
  const MADE = { key: "box", box: BOX, scale: 0.5 };

  it("goes by what the photo's canvas is drawn from without a frame", () => {
    expect(photo().getRoi()).toEqual({ shown: true, gradedId: null, ...MADE });
    expect(photo({ drawn: { ...RASTER_DRAWN(), lutId: "lut" } }).getRoi()).toEqual({ shown: true, gradedId: "lut", ...MADE });
    const hidden = photo({ drawn: { ...RASTER_DRAWN(), lutId: "lut" }, style: { visibility: "hidden" } });
    expect(hidden.getRoi()).toEqual({ shown: false, gradedId: null, ...MADE });
    expect(photo({ drawn: { ...PREVIEW_DRAWN, lutId: "lut" } }).getRoi()).toEqual({ shown: false, gradedId: null, ...MADE });
    expect(photo({ roi: null, drawn: PREVIEW_DRAWN }).getRoi())
      .toEqual({ shown: false, gradedId: null, key: null, box: null, scale: null });
  });

  it("in a frame goes by what the artboard is drawn from", () => {
    expect(artboard().getRoi()).toEqual({ shown: false, gradedId: null, ...MADE });
    expect(artboard({ ...DRAWN, lutId: "lut" }).getRoi()).toEqual({ shown: false, gradedId: null, ...MADE });
    expect(artboard({ ...DRAWN, tier: "roi" }).getRoi()).toEqual({ shown: true, gradedId: null, ...MADE });
    expect(artboard({ ...DRAWN, tier: "roi", lutId: "lut" }).getRoi()).toEqual({ shown: true, gradedId: "lut", ...MADE });
  });

  it("in a frame is not shown before the artboard is drawn, nor while it is not seen", () => {
    expect(artboard(null).getRoi()).toMatchObject({ shown: false, gradedId: null });
    const unseen = artboard({ ...DRAWN, tier: "roi", lutId: "lut" }, { style: { display: "none" } });
    expect(unseen.getRoi()).toMatchObject({ shown: false, gradedId: null });
  });
});

describe("sampleVisiblePixel", () => {
  it("is the raster's pixel where the raster is drawn, and the preview's where the preview is", () => {
    expect(photo().sampleVisiblePixel(0.5, 0.5)).toEqual([1, 2, 3, 255]);
    const at = roiRectInS2n(frames(), BOX);
    const [u, v] = [0.5, 0.625]; // the crop's middle, on the photo
    expect(reads.pop()).toEqual(["raster", Math.floor(((u - at.x) / at.w) * 1200), Math.floor(((v - at.y) / at.h) * 350)]);
    photo({ drawn: PREVIEW_DRAWN }).sampleVisiblePixel(0.5, 0.5);
    expect(reads.pop()).toEqual(["preview", 1100, Math.floor(0.625 * 1100)]);
  });

  it("is nothing before the photo's canvas is drawn, nor while it is not seen (the split tool)", () => {
    expect(photo({ drawn: null }).sampleVisiblePixel()).toBe(null);
    expect(photo({ style: { visibility: "hidden" } }).sampleVisiblePixel()).toBe(null);
    expect(reads).toEqual([]);
  });

  it("in a frame is the artboard's, across the photo on it, however the photo is turned or straightened", () => {
    for (const geometry of [{}, { quarterTurns: 1 }, { flipX: true, freeAngle: 12 }]) {
      expect(artboard(DRAWN, { frames: frames(geometry) }).sampleVisiblePixel(0.25, 0.5)).toEqual([1, 2, 3, 255]);
      expect(reads.pop()).toEqual(["artboard", 350, 175]);
    }
    artboard().sampleVisiblePixel(0, 1);
    expect(reads.pop()).toEqual(["artboard", 100, 300]);
  });

  it("in a frame is nothing before it is drawn, nor while it is not seen", () => {
    expect(artboard(null).sampleVisiblePixel()).toBe(null);
    expect(artboard(DRAWN, { style: { visibility: "hidden" } }).sampleVisiblePixel()).toBe(null);
    expect(reads).toEqual([]);
  });

  it("is nothing in the tools that show the whole photo", () => {
    expect(photo({ frames: null }).sampleVisiblePixel()).toBe(null);
    expect(reads).toEqual([]);
  });
});

describe("sampleDisplayPixel", () => {
  it("is the preview's at a point of the whole photo, as it is turned", () => {
    expect(photo({ drawn: PREVIEW_DRAWN }).sampleDisplayPixel(0.25, 0.5)).toEqual([4, 5, 6, 255]);
    expect(reads.pop()).toEqual(["preview", Math.round(0.25 * 2199), Math.round(0.5 * 1099), "own"]);
  });

  it("is the raster's where it covers the point, and nothing where it does not", () => {
    const at = roiRectInS2n(frames(), BOX);
    photo().sampleDisplayPixel(at.x + at.w / 4, at.y + (at.h * 3) / 4);
    expect(reads.pop()).toEqual(["raster", Math.round(0.25 * 1199), Math.round(0.75 * 349), "own"]);
    expect(photo().sampleDisplayPixel(at.x / 2, at.y)).toBe(null);
    expect(reads).toEqual([]);
  });

  it("is nothing in a frame, where the artboard is drawn, nor before the photo is", () => {
    expect(artboard().sampleDisplayPixel()).toBe(null);
    expect(photo({ drawn: null }).sampleDisplayPixel()).toBe(null);
  });
});

describe("the crop", () => {
  const SIZE = { width: 1440, height: 860 };
  const STATE = { ...BASE_STATE, freeAngle: 3, crop: { cx: 0.4, cy: 0.55, w: 0.3, h: 0.5 } };
  const opened = (patch = {}) => {
    const handles = {
      lutTool: {}, stickerTool: {}, itemKey: 7, editBegun: true,
      editorState: STATE, editorStateRef: ref(STATE), layers: [], layersRef: ref([]), displayLayers: [], selectedIds: [],
      cropView: { zoom: 1 }, cropViewRef: ref({ zoom: 1 }), baseSnapshotRef: ref(BASE_STATE), historyRef: ref([{}, {}]), historyIndexRef: ref(1),
      previewSource: { width: 2200, height: 1467 }, viewportSize: SIZE, ...patch,
    };
    handles.setCropView = (next) => { handles.cropViewRef.current = next; };
    return buildEditorTestApi(handles, () => handles);
  };
  const on = (state, zoom, preview) => screenCrop(editOf(state, { zoom }), preview, getBasePlacement(SIZE, preview));

  it("is of the state as it is now, not of the one last rendered", () => {
    const handles = { editorStateRef: ref(STATE), cropViewRef: ref({ zoom: 1 }) };
    const api = opened(handles);
    const { freeAngle, ...px } = on(STATE, 1, { width: 2200, height: 1467 });
    expect(api.getState()).toMatchObject({ ...px, freeAngle, crop: STATE.crop, hasCrop: true });
    const turned = { ...STATE, quarterTurns: 3, freeAngle: 0 };
    handles.editorStateRef.current = turned;
    api.setView({ zoom: 2.5 });
    const now = api.getState();
    expect(now).toMatchObject({ ...on(turned, 2.5, { width: 1467, height: 2200 }), crop: turned.crop, hasCrop: true, imageZoom: 2.5 });
    expect([now.historyIndex, now.historyLength]).toEqual([1, 2]);
  });

  it("has the stage, and where it begins: right of the layers panel while it is open", () => {
    expect(opened().getState().stageBounds).toEqual({ ...getStageBounds(SIZE), left: 0 });
    const setLayersPanel = vi.fn();
    const left = layersInset(true);
    const api = opened({ viewportSize: { ...SIZE, left }, layersPanel: { open: true, shown: true }, setLayersPanel });
    expect(api.getState().stageBounds).toEqual({ ...getStageBounds({ ...SIZE, left }), left });
    expect(api.getState().stageBounds.width).toBe(getStageBounds(SIZE).width - left);
    expect(api.getState().layersPanel).toEqual({ open: true, shown: true });
    api.setLayersPanel(false);
    expect(setLayersPanel).toHaveBeenCalledWith(false);
  });

  // R5's C5b: where the output is drawn on the stage, and the lattice it is drawn on: copies.
  it("has where the stage draws the output and its lattice, or none of them with it off", () => {
    expect(opened().getState()).toMatchObject({ stageRect: null, stageLattice: null });
    const stageRect = { x: 120.5, y: 40, width: 935.5, height: 691.5, W: 1871, H: 1383, exact: true };
    const stageLattice = { W: 1871, H: 1383, density: 2, exact: true, settled: true, width: 1871 };
    const state = opened({ stageRect, stageLattice }).getState();
    expect(state).toMatchObject({ stageRect, stageLattice });
    expect(state.stageLattice).not.toBe(stageLattice);
  });

  it("is nowhere before the photo is opened and the stage measured", () => {
    for (const patch of [{ previewSource: null }, { viewportSize: { width: 0, height: 0 } }, { baseSnapshotRef: ref() }]) {
      expect(opened(patch).getState()).toMatchObject({ cropRect: null, hasCrop: false, imageZoom: 1, crop: STATE.crop });
    }
  });

  it("the preview is there when it is decoded, and is edited once the photo's first step is made", () => {
    expect([opened().getPreviewReady(), opened().getEditReady()]).toEqual([true, true]);
    expect([opened({ previewSource: null }).getPreviewReady(), opened({ previewSource: null }).getEditReady()]).toEqual([false, false]);
    const unseeded = opened({ baseSnapshotRef: ref() });
    expect([unseeded.getPreviewReady(), unseeded.getEditReady()]).toEqual([true, false]);
    expect(opened({ editBegun: false }).getEditReady()).toBe(false);
  });

  it("waitForRender waits for the frame that is laid out, and for a render after it", async () => {
    const edit = { doc: {} };
    const bag = { edit, editRef: ref(edit), cropView: {}, cropViewRef: ref(null) };
    bag.cropViewRef.current = bag.cropView;
    let settle;
    const settles = [];
    bag.layoutEnv = { settle: () => new Promise((resolve) => { settles.push(resolve); settle = resolve; }) };
    let done = false;
    const api = buildEditorTestApi(null, () => bag);
    const waited = api.waitForRender().then(() => { done = true; });
    await new Promise((resolve) => { setTimeout(resolve, 30); });
    expect([settles.length, done]).toEqual([1, false]);
    const next = { doc: {} }; // what it was laid out with, rendered later
    bag.editRef.current = next;
    settle(true);
    await new Promise((resolve) => { setTimeout(resolve, 30); });
    expect(done).toBe(false);
    bag.edit = next;
    await waited;
  });

  it("waitForRender says so when the frame is not laid out in time", async () => {
    const edit = { doc: {} };
    const view = {};
    const bag = { edit, editRef: ref(edit), cropView: view, cropViewRef: ref(view), layoutEnv: { settle: async () => false } };
    const api = buildEditorTestApi(null, () => bag);
    await expect(api.waitForRender()).rejects.toThrow(/waitForRender: what the frame is laid out with/);
  });

  it.each(["cropView", "edit"])("waitForRender waits for it to be rendered: %s", async (what) => {
    const [view, edit] = [{ zoom: 2 }, { doc: {} }];
    const bag = { edit, editRef: ref(edit), cropView: view, cropViewRef: ref(view) };
    const now = bag[what];
    bag[what] = { ...now }; // the one before, of the same value
    let done = false;
    const api = buildEditorTestApi(null, () => bag);
    const waited = api.waitForRender().then(() => { done = true; });
    await new Promise((resolve) => { setTimeout(resolve, 30); });
    expect(done).toBe(false);
    bag[what] = now;
    await waited;
    expect(done).toBe(true);
  });
});

describe("the right card opened by a key", () => {
  // The editor in Crop, on a page that shows a panel a task after the card is switched to it, and
  // what is under its row a task later, or never. Properties' panel is the photo's with the photo selected, the artboard's with
  // anything else (panelOf).
  function editor({ capabilities = {}, shows = true, canSwitch = true, editBegun = true } = {}) {
    vi.stubGlobal("window", { mediaWorkspace: { capabilities } });
    const shown = { panel: "crop", childElementCount: 1 };
    vi.stubGlobal("document", { querySelector: (selector) => (selector === `[data-editor-panel="${shown.panel}"]` ? shown : null) });
    const edit = openBoard();
    const calls = [];
    const handles = {
      lutTool: {}, stickerTool: {}, panel: "crop", editBegun,
      editorStateRef: ref(BASE_STATE), cropViewRef: ref({ zoom: 1 }), baseSnapshotRef: ref(), viewportSize: { width: 0, height: 0 },
      layers: [], displayLayers: [], selectedIds: new Set(), historyIndexRef: ref(0), historyRef: ref([{}]), layersPanel: {},
      editRef: ref({ doc: edit.doc }),
    };
    const show = () => {
      const { mode, page } = handles.card;
      const ofSelection = handles.selectedIds.has(photoOf(edit.doc).id) ? "image" : "artboard";
      handles.panel = mode !== "properties" ? mode : page ?? ofSelection;
      const parts = page || mode === "split" ? 2 : 1;
      if (!shows) return;
      setTimeout(() => {
        Object.assign(shown, { panel: handles.panel, childElementCount: 1 });
        setTimeout(() => { shown.childElementCount = parts; }, 0);
      }, 0);
    };
    const way = (name, next) => (key) => {
      calls.push(key ? [name, key] : [name]);
      if (!canSwitch) return false;
      Object.assign(handles.card, next(key));
      show();
      return true;
    };
    handles.card = {
      mode: "crop", page: null, isEntered: false,
      openMode: way("openMode", (mode) => ({ mode, page: null, isEntered: true })),
      openPage: way("openPage", (page) => ({ mode: "properties", page, isEntered: false })),
      toProperties: way("toProperties", () => ({ mode: "properties", page: null, isEntered: false })),
    };
    handles.selectLayers = (ids) => {
      calls.push(["select", ...ids]);
      handles.selectedIds = new Set(ids);
      show();
    };
    return { api: buildEditorTestApi(handles, () => handles), handles, calls, photoId: photoOf(edit.doc).id };
  }

  it("goes the way the user's own buttons go, and is there once its panel is on the page", async () => {
    const { api, calls } = editor();
    expect(api.getState()).toMatchObject({ mode: "crop", page: null, panel: "crop", isEntered: false });
    await expect(api.openTool("split")).resolves.toEqual({ mode: "split", page: null, panel: "split" });
    expect(api.getState()).toMatchObject({ mode: "split", isEntered: true });
    for (const page of ["lut", "cutout", "repaint", "frames", "stickers"]) {
      await expect(api.openTool(page)).resolves.toEqual({ mode: "properties", page, panel: page });
      expect(api.getState()).toMatchObject({ mode: "properties", page, panel: page });
      // With what is under its row, which a page may load by itself.
      expect(document.querySelector(`[data-editor-panel="${page}"]`).childElementCount).toBe(2);
    }
    expect(calls).toEqual([["openMode", "split"], ...["lut", "cutout", "repaint", "frames", "stickers"].map((page) => ["openPage", page])]);
  });

  it("switches in the turn it is called in, where the edit has begun", async () => {
    const { api, calls } = editor();
    const opening = api.openTool("split");
    expect(calls).toEqual([["openMode", "split"]]);
    await opening;
  });

  it("opens Properties with what is selected as it is, with the photo, and with nothing", async () => {
    const { api, calls, photoId } = editor();
    await expect(api.openTool("image")).resolves.toEqual({ mode: "properties", page: null, panel: "image" });
    await expect(api.openTool("inspect")).resolves.toMatchObject({ panel: "image" });
    await expect(api.openTool("artboard")).resolves.toMatchObject({ panel: "artboard" });
    await expect(api.openTool("inspect")).resolves.toMatchObject({ panel: "artboard" });
    expect(calls).toEqual([["toProperties"], ["select", photoId], ["toProperties"], ["toProperties"], ["select"], ["toProperties"]]);
  });

  it("switches at once with setTool, which waits for nothing", () => {
    const { api, handles, calls, photoId } = editor({ shows: false });
    api.setTool("frames");
    expect(handles.card.page).toBe("frames");
    api.setTool("image");
    expect(calls).toEqual([["openPage", "frames"], ["toProperties"], ["select", photoId]]);
  });

  it("says what a key of a tool that is gone is now, and takes no label", async () => {
    const { api, calls } = editor();
    const gone = { text: "inspect, or insert-text", frame: "artboard or frames", sticker: "cutout or stickers", ai: "repaint" };
    for (const [key, now] of Object.entries(gone)) {
      expect(() => api.setTool(key)).toThrow(`setTool: there is no tool "${key}" any more: use ${now}`);
      await expect(api.openTool(key)).rejects.toThrow(`openTool: there is no tool "${key}" any more: use ${now}`);
    }
    for (const key of ["Crop", "tool-crop", "properties", "toString", undefined]) {
      expect(() => api.setTool(key)).toThrow(/setTool: there is nothing called .*\(crop, split, lut, cutout, repaint, frames, stickers, inspect, image, artboard\)/);
    }
    expect(calls).toEqual([]);
  });

  it("does not open a page this version lacks", async () => {
    const { api, calls } = editor({ capabilities: { lut: false, stickerExtract: false, aiRepaint: false } });
    await expect(api.openTool("lut")).rejects.toThrow("openTool: this version has no lut (it needs lut)");
    await expect(api.openTool("cutout")).rejects.toThrow("openTool: this version has no cutout (it needs stickerExtract)");
    expect(() => api.setTool("repaint")).toThrow("setTool: this version has no repaint (it needs aiRepaint)");
    expect(calls).toEqual([]);
    await expect(api.openTool("stickers")).resolves.toMatchObject({ page: "stickers" });
  });

  it("waits for the edit to begin, and says so where nothing can be switched", async () => {
    const waiting = editor({ editBegun: false });
    let isOpen = false;
    const opened = waiting.api.openTool("split").then(() => { isOpen = true; });
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect([isOpen, waiting.calls]).toEqual([false, []]);
    waiting.handles.editBegun = true;
    await opened;
    expect(waiting.calls).toEqual([["openMode", "split"]]);

    const dragged = editor({ canSwitch: false });
    await expect(dragged.api.openTool("image")).rejects.toThrow("openTool: image can't be opened now");
    expect(dragged.calls).toEqual([["toProperties"]]); // and nothing is selected
  });

  it("says what there was when its panel does not come", async () => {
    const { api } = editor({ shows: false });
    const now = vi.spyOn(performance, "now").mockReturnValueOnce(0).mockReturnValueOnce(0).mockReturnValue(6000);
    try {
      await expect(api.openTool("frames")).rejects.toThrow(
        "openTool: frames was not there after 5000 ms (the mode is properties, the page frames, the panel frames)",
      );
    } finally {
      now.mockRestore();
    }
  });
});

describe("the edit", () => {
  const FRAME_ENV = { ...envOf(EXIF["Canon R5"]), version: 1 };
  const FULL = { width: 6048, height: 4024 };
  const PREVIEW = { width: 2200, height: 1464 };
  const STATE = { ...BASE_STATE, quarterTurns: 1, freeAngle: 3, crop: { cx: 0.4, cy: 0.55, w: 0.3, h: 0.5 } };
  // The editor on a photo, with its handles on the edit.
  function opened(patch = {}) {
    let view = { zoom: 1 };
    const edits = createEditHistory({ get: () => view, set: (next) => { view = next; } });
    edits.setPhoto({ s1: { w: FULL.width, h: FULL.height }, source: { assetId: 7, path: "/a.jpg" } });
    edits.setBaseline(BASE_STATE);
    edits.record(BASE_STATE);
    const api = buildEditorTestApi({
      lutTool: {}, stickerTool: {},
      editRef: { get current() { return edits.live; } }, editorStateRef: { get current() { return edits.state; } },
      cropViewRef: { get current() { return view; } }, getDocumentProblems: () => edits.problems,
      sourceImageRef: ref({ naturalWidth: FULL.width, naturalHeight: FULL.height, width: 9, height: 9 }), previewSource: PREVIEW,
      card: { mode: "properties", page: null }, selectedIds: new Set(["a"]), viewportSize: { width: 1440, height: 860 }, artboardView: { scale: 2, x: 3, y: 4 }, ...patch,
    });
    return { edits, api };
  }

  it("has the layers panel's rows as they are now, every template's instance open, a copy of them", () => {
    let view = { zoom: 1 };
    const edits = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => FRAME_ENV });
    edits.setPhoto({ s1: { w: FULL.width, h: FULL.height }, source: { assetId: 7, path: "/a.jpg" } });
    edits.setBaseline(BASE_STATE);
    edits.record(BASE_STATE);
    edits.applyTemplate(componentFromBuiltin({ id: "bar-id" }), { exif: EXIF["Canon R5"] });
    edits.commitLayers([...edits.layers, createDefaultLayer({ id: "a", text: "a" })]);
    const api = buildEditorTestApi({
      lutTool: {}, stickerTool: {}, t: (key) => `<${key}>`,
      editRef: { get current() { return edits.live; } }, layoutRef: { get current() { return edits.layoutOf(edits.live.doc); } },
    });
    const rows = api.getLayerTree();
    const elements = edits.layoutOf(edits.live.doc).resolved.frame.map(({ id }) => id);
    expect(elements.length).toBeGreaterThan(1);
    expect(rows.map(({ id }) => id)).toEqual(["artboard", "frame", ...elements, "photo", "a"]);
    expect(rows.slice(-2).map(({ label }) => label)).toEqual(["<layers.photo>", "a"]);
    rows.length = 0;
    expect(api.getLayerTree()).toHaveLength(elements.length + 4);
  });

  it("is laid out as the layout has it: the artboard, its margins and bands, the photo, and every node's bounds", () => {
    let view = { zoom: 1 };
    const edits = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => FRAME_ENV });
    edits.setPhoto({ s1: { w: FULL.width, h: FULL.height }, source: { assetId: 7, path: "/a.jpg" } });
    edits.setBaseline(BASE_STATE);
    edits.record(BASE_STATE);
    edits.applyTemplate(componentFromBuiltin({ id: "bar-id" }), { exif: EXIF["Canon R5"] });
    const layoutRef = { get current() { return edits.layoutOf(edits.live.doc); } };
    const api = buildEditorTestApi({ lutTool: {}, stickerTool: {}, layoutRef });
    const layout = layoutRef.current;
    const got = api.getLayout();
    expect(got).toMatchObject({ size: layout.size, pad: layout.pad, bands: layout.bands, photo: layout.photo.box });
    expect(got.bands.bottom).toBeGreaterThan(0);
    const elements = layout.resolved.frame.map(({ id }) => id);
    expect(elements.length).toBeGreaterThan(1);
    for (const id of ["photo", "frame", ...elements]) expect(Object.keys(got.boxes[id] ?? {}), id).toEqual(["x", "y", "w", "h"]);
    expect(got.boxes.photo).toEqual(expect.objectContaining({ x: expect.closeTo(layout.photo.box.x, 9), w: expect.closeTo(layout.photo.box.w, 9) }));
    got.size.w = 0;
    expect(api.getLayout().size).toEqual(layout.size);
  });

  it("is the document as it is now, a copy of it", () => {
    const { edits, api } = opened();
    edits.record(STATE);
    edits.commitLayers([createDefaultLayer({ id: "a", text: "a" })]);
    const now = structuredClone(edits.live.doc);
    const doc = api.getDocument();
    expect(doc).toEqual(now);
    expect(validateDoc(doc)).toEqual([]);
    const [board] = doc.artboards;
    expect(board.children[0].children.map(({ id }) => id)).toEqual(["a"]);
    board.children.length = 0;
    expect(api.getDocument()).toEqual(now);
  });

  it("has what is wrong with its steps, a copy of it", () => {
    const { edits, api } = opened();
    expect(api.getDocumentProblems()).toEqual([]);
    edits.record({ ...BASE_STATE, freeAngle: 7 }); // the whole box, past the photo
    const problems = api.getDocumentProblems();
    expect(problems).toEqual([{ code: "crop-fits", path: expect.any(String) }]);
    problems.length = 0;
    expect(api.getDocumentProblems()).toHaveLength(1);
  });

  it("is looked at as the view says, which is of the moment", () => {
    const { edits, api } = opened();
    edits.apply(STATE, { zoom: 1.5 });
    expect(api.getView()).toEqual({
      mode: "properties", page: null, selection: ["a"], viewport: { w: 1440, h: 860 },
      cropView: { zoom: 1.5, center: { x: 0.4, y: 0.55 } }, artboardView: { scale: 2, x: 3, y: 4 },
    });
  });

  it("has its spaces in the px of the preview and of the full picture", () => {
    const { edits, api } = opened();
    edits.apply(STATE);
    const normalizedCrop = { x: 0.4 - 0.15, y: 0.55 - 0.25, width: 0.3, height: 0.5 };
    const of = (s1) => makeFrames(geometryFromLegacy({ ...STATE, normalizedCrop }), { s1 });
    for (const [rendition, { width, height }] of [["preview", PREVIEW], ["full", FULL]]) {
      const there = api.getFrames(rendition);
      expect(there.s1).toEqual({ w: width, h: height });
      const [got, expected] = [there, of({ w: width, h: height })].map((one) => one.P("S3n", "S1")([0.2, 0.9]));
      for (const i of [0, 1]) expect(got[i]).toBeCloseTo(expected[i], 6);
    }
    expect(opened({ previewSource: null }).api.getFrames("preview")).toBe(null);
    expect(opened({ sourceImageRef: ref() }).api.getFrames("full")).toBe(null);
  });

  // The edit of the latest render is the history's once it has rendered: here at once.
  function loading() {
    let view = { zoom: 1 };
    const edits = createEditHistory({ get: () => view, set: (next) => { view = next; } });
    edits.setPhoto({ s1: { w: FULL.width, h: FULL.height }, source: { assetId: 7, path: "/a.jpg" } });
    edits.setBaseline(BASE_STATE);
    edits.record(BASE_STATE);
    const bag = {
      lutTool: {}, stickerTool: {}, command: (make) => edits.command(make),
      editRef: { get current() { return edits.live; } }, get edit() { return edits.live; },
      cropViewRef: { get current() { return view; } }, get cropView() { return view; },
    };
    return { edits, api: buildEditorTestApi(bag, () => bag) };
  }

  it("is given whole by loadDocument, as one step, and written as it is given", async () => {
    const { edits, api } = loading();
    const doc = api.getDocument();
    const next = setNodeFields(doc, photoOf(doc).id, { opacity: 0.5 });
    const steps = edits.steps.length;
    await api.loadDocument(next);
    expect(edits.live.doc).toEqual(next);
    expect(edits.steps.length).toBe(steps + 1);
    next.artboards.length = 0;
    expect(edits.live.doc.artboards).toHaveLength(1);
  });

  it("is not given by loadDocument when it is unsound or of another photo", async () => {
    const { edits, api } = loading();
    const doc = api.getDocument();
    const before = edits.live.doc;
    await expect(api.loadDocument({ ...doc, artboards: [] })).rejects.toThrow(/loadDocument: .*artboard-count/);
    const [sid] = Object.keys(doc.sources);
    await expect(api.loadDocument({ ...doc, sources: { [sid]: { ...doc.sources[sid], s1Aspect: 2 } } })).rejects.toThrow(/another photo/);
    expect(edits.live.doc).toBe(before);
  });
});

describe("a template laid out on a document of the photo", () => {
  const CANON = { make: "Canon", camera_model: "Canon EOS R5" };
  const STATE = { ...BASE_STATE, quarterTurns: 1, freeAngle: 3, crop: { cx: 0.4, cy: 0.55, w: 0.3, h: 0.5 }, lut: { id: "lut", strength: 0.5 } };
  function live() {
    let view = { zoom: 1 };
    const edits = createEditHistory({ get: () => view, set: (next) => { view = next; } });
    edits.setPhoto({ s1: { w: 6000, h: 4000 }, source: { assetId: 7, path: "/a.jpg" } });
    edits.setBaseline(BASE_STATE);
    edits.record(STATE);
    edits.commitLayers([createDefaultLayer({ id: "a", text: "mine" })]);
    return edits.live.doc;
  }
  const template = (id) => componentFromBuiltin(FRAME_TEMPLATES.find((tpl) => tpl.id === id));

  it("is of the photo as it is cut, turned and graded, with nothing of the edit's own on it", () => {
    const doc = live();
    const framed = framedLike(doc, template("bar-id"), { exif: CANON });
    expect(validateDoc(framed)).toEqual([]);
    const [was, now] = [photoOf(doc), photoOf(framed)];
    expect(now.geometry).toEqual(was.geometry);
    expect(now.adjustments).toEqual(was.adjustments);
    expect(now.children).toEqual([]);
    expect(Object.values(framed.sources).map(({ s1Aspect, path }) => [s1Aspect, path])).toEqual([[1.5, "/a.jpg"]]);
    expect(boardOf(framed).children.map(({ type }) => type)).toEqual(["image", "instance"]);
    expect(framed.components[frameOf(framed).component].id).toBe("bar-id");
  });

  it("has the margins and the background the user set, where given", () => {
    const pad = { bottom: 0.3, left: 0.05 };
    const framed = framedLike(live(), template("bar-id"), { exif: CANON, canvas: { pad, bg: { mode: "blur" } } });
    expect(boardOf(framed).size.pad).toEqual({ top: 0, right: 0, bottom: 0.3, left: 0.05 });
    expect(boardOf(framed).fill).toMatchObject({ kind: "derived", mode: "blur" });
    // The same as the document has them.
    const { fill } = boardOf(framed);
    expect(framedLike(live(), template("bar-id"), { exif: CANON, board: { pad, fill } })).toEqual(framed);
    const plain = framedLike(live(), template("bar-id"), { exif: CANON });
    expect(boardOf(plain).fill).toMatchObject({ kind: "solid" });
  });

  it("has the sizes of what is read under its text", () => {
    const layout = { photo: { box: {} }, size: { w: 2, h: 1.25 } };
    const api = buildEditorTestApi({
      lutTool: {}, stickerTool: {},
      layoutEnv: { layout, version: 3, needed: true, tried: () => null },
      contentDims: { width: 1100, height: 700 },
    });
    // The cut's short edge is one R.
    expect(api.getLayoutEnv()).toEqual({ version: 3, needed: true, tried: true, sampled: { content: [1100, 700], board: [1400, 875] } });
    const nothing = buildEditorTestApi({ lutTool: {}, stickerTool: {}, layoutEnv: { layout: null, version: 0, needed: false, tried: null } });
    expect(nothing.getLayoutEnv()).toEqual({ version: 0, needed: false, tried: false, sampled: null });
  });

  // The editor of `doc`, whose layout env lays out what it is given to try on at once,
  // with `widths` more asked of the DOM.
  function trying(doc, { widths = 3, settled = true, exif = CANON, env: more } = {}) {
    const env = { measure: (text, { fontPx }) => text.length * fontPx * 0.5, exif: { s1: exif }, version: 4, ...more };
    let measured = 10;
    const settles = [];
    const bag = {
      lutTool: {}, stickerTool: {}, blobs: null,
      frameToolRef: ref({ templates: FRAME_TEMPLATES }),
      sourceImageRef: ref({ naturalWidth: 6000, naturalHeight: 4000 }),
      layoutEnv: {
        measured: () => measured, tried: null, layout: null,
        tryOn(make) {
          const laid = make && make(doc, exif);
          measured += make ? widths : 0;
          bag.layoutEnv = { ...bag.layoutEnv, tried: make, doc: laid, env, layout: make && resolveArtboard(laid, env) };
        },
        settle: async () => { settles.push(true); return settled; },
      },
    };
    return { api: buildEditorTestApi(bag, () => bag), bag, settles };
  }

  it("layoutOfTemplate lays the template out in place of the edit's document, and says how it came out", async () => {
    const { api, bag, settles } = trying(live());
    const out = await api.layoutOfTemplate("bar-id");
    expect(bag.layoutEnv.tried).toEqual(expect.any(Function));
    expect([out.settled, out.version, out.measured, settles.length]).toEqual([true, 4, 3, 1]);
    expect(new Set(out.layers.map((l) => l.presetId))).toEqual(new Set(["bar-id"]));
    expect(out.layers.find((l) => l.type === "text" && l.text === "Canon EOS R5")).toMatchObject({ fillColor: expect.any(String), picture: false });
    expect(out.canvas).toMatchObject({ bg: { mode: "solid", color: "#ffffff" }, mockup: null });
    expect(out.canvas.pad.bottom).toBeGreaterThan(0);
    // The nodes, and the document's own parts, as getState has them.
    expect(out.leaves.map(({ id, kind, template: of }) => [id, kind, of])).toEqual(out.layers.map(({ id }) => [id, "element", "bar-id"]));
    expect(out.leaves[0]).toMatchObject({ text: "Canon EOS R5", picture: null, box: { x: expect.any(Number) } });
    expect(out).toMatchObject({ board: { size: { pad: { bottom: expect.any(Number) } }, fill: { kind: "solid" } }, photo: { id: "photo" }, frame: { id: "frame" } });
    expect((await api.layoutOfTemplate("bar-id", { board: { pad: { bottom: 0.4 } } })).board.size.pad).toEqual({ top: 0, right: 0, bottom: 0.4, left: 0 });
    // Once more, without waiting.
    expect((await api.layoutOfTemplate("bar-id", { wait: false })).settled).toBe(null);
    expect(settles).toHaveLength(2);
    api.layOutTheEdit();
    expect(bag.layoutEnv.tried).toBe(null);
  });

  it("layoutOfTemplate gives each picture's colour where it is asked for", async () => {
    drawnRed();
    const { api } = trying(live(), { exif: EXIF["Canon R5"], env: envOf(EXIF["Canon R5"]) });
    const inks = ({ leaves }) => leaves.map((leaf) => ("ink" in leaf ? leaf.ink : leaf.type));
    expect(inks(await api.layoutOfTemplate("bar-id", { ink: true }))).toEqual(["text", "text", [200, 10, 20]]);
    expect(inks(await api.layoutOfTemplate("bar-id"))).toEqual(["text", "text", "image"]);
  });

  it("layoutOfTemplate says so when there is no such template, or it was not laid out with everything", async () => {
    await expect(trying(live()).api.layoutOfTemplate("no-such")).rejects.toThrow(/there is no template no-such/);
    expect((await trying(live(), { settled: false }).api.layoutOfTemplate("bar-dark")).settled).toBe(false);
  });

  // Of the frame's: what is on the artboard, and not what is attached to the photo.
  it("getFrameLayers is of the frame's layers alone, as layoutOfTemplate gives them", async () => {
    const attached = createDefaultLayer({ id: "on it", text: "on it", x: 0.5, y: 0.5 });
    const edit = openBoard().template(componentFromBuiltin({ id: "bar-id" })).add(ownText()).attach(attached);
    const api = buildEditorTestApi({
      lutTool: {}, stickerTool: {}, layersRef: ref([attached, ...edit.layers]), editRef: ref({ doc: edit.doc }),
    });
    expect((await api.getFrameLayers()).map(({ id, presetId, presetKey }) => [id, presetId, presetKey])).toEqual([
      ["frame/model", "bar-id", "model"], ["frame/lens", "bar-id", "lens"], ["frame/logo", "bar-id", "logo"], ["mine", null, null],
    ]);
  });
});

describe("what the specs read and write of the layers", () => {
  const text = (id) => createDefaultLayer({ id, text: id });
  // The editor with these layers, as getState and setTestLayers see them.
  function opened({ layers, itemKey = 7, edit = null }) {
    const handles = {
      lutTool: {}, stickerTool: {}, itemKey,
      editorStateRef: ref(BASE_STATE), cropViewRef: ref({ zoom: 1 }), baseSnapshotRef: ref(), viewportSize: { width: 0, height: 0 },
      layers, displayLayers: [], selectedIds: [], historyRef: ref([]), historyIndexRef: ref(-1),
      editRef: edit && { get current() { return { doc: edit.doc }; } }, layoutRef: edit && { get current() { return edit.board.layoutOf(edit.doc); } },
      commitLayers: (change) => { handles.layers = change(handles.layers); },
    };
    return { handles, api: buildEditorTestApi(handles, () => handles) };
  }
  const ids = ({ layers }) => layers.map(({ id }) => id);

  it("an array that is written is all there is, before any was read", () => {
    const { handles, api } = opened({ layers: [text("a"), text("b")] });
    api.setTestLayers([text("b"), text("c")]);
    expect(ids(handles)).toEqual(["b", "c"]);
  });

  it("missing from it is what was read and is not in it: what came since stays where it is", () => {
    const { handles, api } = opened({ layers: [text("a"), text("b"), text("c")] });
    expect(api.getState().layers.map(({ id }) => id)).toEqual(["a", "b", "c"]);
    // A logo whose picture came later, after "a", and one at the start.
    handles.layers = [text("first"), text("a"), text("logo"), text("b"), text("c")];
    api.setTestLayers([text("a"), text("c"), text("new")]);
    expect(ids(handles)).toEqual(["first", "a", "logo", "c", "new"]);
  });

  it("what was read of another photo is not what is missing on this one", () => {
    const { handles, api } = opened({ layers: [text("a")] });
    api.getState();
    handles.itemKey = 8;
    handles.layers = [text("a"), text("logo")];
    api.setTestLayers([text("a")]);
    expect(ids(handles)).toEqual(["a"]);
  });

  it("withUnseen keeps a run of them in their order, and writes the array where nothing came", () => {
    const now = ["x", "a", "y", "z"].map(text);
    expect(withUnseen(["a"].map(text), now, new Set(["a"])).map(({ id }) => id)).toEqual(["x", "a", "y", "z"]);
    const next = [text("a")];
    expect(withUnseen(next, [text("a"), text("b")], new Set(["a", "b"]))).toBe(next);
  });

  // The editor's layers say nothing of it (legacy.js has it of v1 layers).
  it("say whose each is, of where its node is: the template's, the user's own on the artboard, the photo's", () => {
    const attached = createDefaultLayer({ id: "on it", text: "on it", x: 0.5, y: 0.5 });
    const edit = openBoard().template(componentFromBuiltin({ id: "bar-id" })).add(ownText()).attach(attached);
    const { api } = opened({ layers: [attached, ...edit.layers], edit });
    expect(api.getState().layers.map(({ id, fromPreset, presetId, presetKey }) => [id, fromPreset, presetId, presetKey])).toEqual([
      ["on it", false, null, null], ["frame/model", true, "bar-id", "model"], ["frame/lens", true, "bar-id", "lens"],
      ["frame/logo", true, "bar-id", "logo"], ["mine", true, null, null],
    ]);
  });

  it("a new one of the frame's is put on the artboard, and nothing of whose it is is written", () => {
    const edit = openBoard().template(componentFromBuiltin({ id: "bar-id" }));
    const roles = (fromPreset) => ({ fromPreset, presetId: null, presetKey: null });
    const { layers, onBoard } = asWritten([{ ...text("a"), ...roles(false) }, { ...text("b"), ...roles(true) }], edit.doc);
    expect(onBoard).toEqual(["b"]);
    expect(layers([])).toEqual([text("a"), text("b")]);
  });

  it("elements of another template than there is change nothing: those there are stay", () => {
    const edit = openBoard().template(componentFromBuiltin({ id: "bar-id" }));
    const now = edit.layers;
    const of = (presetId) => [{ ...now[0], fromPreset: true, presetId, presetKey: "model", x: 0.3 }, { ...text("a"), fromPreset: false }];
    expect(asWritten(of("bar-full"), edit.doc).layers(now)).toEqual([...now, text("a")]);
    // Of this one they are written, and with none there is they are nothing.
    expect(asWritten(of("bar-id"), edit.doc).layers(now)).toEqual([{ ...now[0], x: 0.3 }, text("a")]);
    expect(asWritten(of("bar-id"), openBoard().doc).layers([])).toEqual([text("a")]);
  });

  it("are what is on the artboard, element by element and then the user's own, where each is on it", () => {
    const edit = openBoard().template(componentFromBuiltin({ id: "bar-id" })).add(ownText());
    edit.run((doc) => setHidden(doc, "lens", true));
    const { api } = opened({ layers: edit.layers, edit });
    const { artboardLayers, attachedLayers } = api.getState();
    expect(artboardLayers.map(({ id, kind, element }) => [id, kind, element])).toEqual([
      ["frame/model", "element", "model"], ["frame/logo", "element", "logo"], ["mine", "own", null],
    ]);
    const { size, photo } = edit.board.layoutOf(edit.doc);
    const under = (photo.box.y + photo.box.h) / size.h; // the photo's bottom
    for (const { box } of artboardLayers) {
      expect([box.x > 0, box.y > under, box.x + box.w < 1, box.y + box.h < 1]).toEqual([true, true, true, true]);
    }
    expect(attachedLayers).toEqual([]);
    edit.attach(createDefaultLayer({ id: "on it", text: "on it", x: 0.5, y: 0.5 }));
    expect(api.getState().attachedLayers).toEqual(["on it"]);
    // In a group, it is what is in it.
    edit.attach(createDefaultLayer({ id: "over it", text: "over it", x: 0.5, y: 0.5 }));
    edit.run((doc) => gathered(doc, ["over it"], createGroup({ id: "g" })));
    expect(api.getState().attachedLayers).toEqual(["on it", "over it"]);
  });

  it("are not a logo the camera has none of", () => {
    const edit = openBoard({ exif: UNKNOWN_CAMERA }).template(componentFromBuiltin({ id: "bar-id" }));
    expect(artboardLayersOf(edit.doc, edit.board.layoutOf(edit.doc)).map(({ id }) => id)).toEqual(["frame/model", "frame/lens"]);
  });

  // As the layers panel lists them: the elements of a template that is hidden too.
  it("are all there is on it, each saying whether it is drawn: what is not has no box", () => {
    const edit = openBoard().template(componentFromBuiltin({ id: "bar-id" })).add(ownText());
    const said = (doc) => artboardLayersOf(doc, edit.board.layoutOf(doc)).map(({ id, shown, box }) => [id, shown, box && "box"]);
    const ids = ["frame/model", "frame/lens", "frame/logo", "mine"];
    const all = artboardLayersOf(edit.doc, edit.board.layoutOf(edit.doc));
    expect(said(edit.doc)).toEqual(ids.map((id) => [id, true, "box"]));
    const cases = [
      [patchOverride(edit.doc, "lens", { visible: false }), ["frame/lens"]],
      [setNodeFields(edit.doc, "frame", { visible: false }), ["frame/model", "frame/lens", "frame/logo"]],
      [setNodeFields(edit.doc, "mine", { visible: false }), ["mine"]],
      [patchOverride(edit.doc, "lens", { locked: true }), []],
    ];
    for (const [doc, hidden] of cases) {
      expect(said(doc)).toEqual(ids.map((id) => (hidden.includes(id) ? [id, false, null] : [id, true, "box"])));
      // What is drawn is where it was.
      const shown = artboardLayersOf(doc, edit.board.layoutOf(doc)).filter((layer) => layer.shown);
      expect(shown).toEqual(all.filter(({ id }) => !hidden.includes(id)));
    }
    // A deleted element is none of them.
    expect(said(setHidden(edit.doc, "lens", true)).map(([id]) => id)).toEqual(["frame/model", "frame/logo", "mine"]);
  });

  it("are in a group too, each with the group it is in, and not drawn where that is hidden", () => {
    const edit = openBoard().template(componentFromBuiltin({ id: "bar-id" })).add(ownText(), ownText({ id: "other", x: 0.2 }));
    const flat = artboardLayersOf(edit.doc, edit.board.layoutOf(edit.doc));
    expect(flat.map(({ parent }) => parent)).toEqual([null, null, null, null, null]);
    const doc = gathered(gathered(edit.doc, ["mine"], createGroup({ id: "g" })), ["g", "other"], createGroup({ id: "h" }));
    const of = (at) => artboardLayersOf(at, resolveArtboard(at, { ...envOf(EXIF["Canon R5"]), version: 1 }));
    expect(of(doc)).toEqual(flat.map((layer) => ({ ...layer, parent: { mine: "g", other: "h" }[layer.id] ?? null })));
    expect(of(setNodeFields(doc, "h", { visible: false })).map(({ id, shown, box }) => [id, shown, !!box]).slice(-2)).toEqual([["mine", false, false], ["other", false, false]]);
  });
});

// Every picture there is, red where it covers. → what of was drawn.
function drawnRed() {
  const drawn = [];
  vi.stubGlobal("Image", class {
    naturalWidth = 4;
    naturalHeight = 2;
    async decode() { drawn.push(this.src); }
  });
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => ({ drawImage() {}, getImageData: () => ({ data: [200, 10, 20, 255, 0, 0, 0, 0] }) }) }) });
  return drawn;
}

describe("the nodes, as the specs read and write them", () => {
  const MIDDLE = { u: 0.5, v: 0.5 };
  const words = (id, more) => ({ id, type: "text", text: id, fontFamily: "Inter", fontSize: 90, anchor: MIDDLE, ...more });
  const cat = (id, more) => ({ id, type: "image", src: "/cat.png", natural: { w: 900, h: 300 }, anchor: MIDDLE, scale: 0.3, ...more });
  const placed = ({ anchor: _anchor, scale: _scale, ...node }) => ({ ...node, at: [0.5, 0.97], ...(node.type === "image" ? { height: 0.04 } : { fontSize: 20 }) });
  const BAR = ["frame/model", "frame/lens", "frame/logo"];

  // The editor on a photo, in a template or not; `render` is React's, without which what was
  // rendered stays as it was.
  function opened({ template = null, component = template && componentFromBuiltin({ id: template }), exif = EXIF["Canon R5"] } = {}) {
    let view = { zoom: 1 };
    const edits = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => ({ ...envOf(exif), version: 1 }) });
    edits.setPhoto({ s1: { w: 6000, h: 4000 }, source: { assetId: 7, path: "/a.jpg" } });
    edits.setBaseline(BASE_STATE);
    edits.record(BASE_STATE);
    if (component) edits.applyTemplate(component, { exif });
    const handles = {
      lutTool: {}, stickerTool: {}, command: (make) => { edits.command(make); }, blobs: edits.blobs, edit: edits.live,
      editRef: { get current() { return edits.live; } }, layoutRef: { get current() { return edits.layoutOf(edits.live.doc); } },
      historyRef: { get current() { return edits.steps; } }, historyIndexRef: { get current() { return edits.index; } },
      editorStateRef: { get current() { return edits.state; } }, cropViewRef: ref({ zoom: 1 }), baseSnapshotRef: ref(), viewportSize: { width: 0, height: 0 },
      layers: [], displayLayers: [], selectedIds: [],
    };
    const api = buildEditorTestApi(handles, () => handles);
    return {
      edits, api,
      render: () => { handles.edit = edits.live; },
      leaves: () => {
        handles.edit = edits.live;
        return api.getState().leaves;
      },
    };
  }
  const ids = (nodes) => nodes.map(({ id }) => id);

  it("photo, board and frame are the document's as it is now, without what is in them, and copies", () => {
    const { edits, api } = opened({ template: "bar-id" });
    api.putLayers([words("a"), placed(words("b"))]);
    const { children: _onPhoto, ...photoNode } = photoOf(edits.live.doc);
    const { children: _onBoard, ...board } = boardOf(edits.live.doc);
    const state = api.getState();
    expect(state).toMatchObject({ photo: photoNode, board, frame: frameOf(edits.live.doc) });
    expect([state.photo, state.board].some((node) => "children" in node)).toBe(false);
    state.board.size.pad.bottom = 9;
    expect(api.getState().board).toEqual(board);
    // The template that is hidden is still there.
    edits.command((doc) => setNodeFields(doc, "frame", { visible: false }));
    expect(api.getState().frame).toMatchObject({ id: "frame", visible: false });
    expect(opened().api.getState().frame).toBeNull();
  });

  it("leaves are what the last render drew, the lowest first, each with whose it is", () => {
    const { api, render, leaves } = opened({ template: "bar-id" });
    api.putLayers([words("a"), { id: "w", type: "shape", mode: "solid", color: "#000000", opacity: 60, coverage: 1 }, placed(words("b"))]);
    expect(ids(api.getState().leaves)).toEqual(BAR);
    render();
    expect(leaves().map(({ id, kind, element, template }) => [id, kind, element, template])).toEqual([
      ["a", "attached", null, null], ["w", "attached", null, null],
      ["frame/model", "element", "model", "bar-id"], ["frame/lens", "element", "lens", "bar-id"], ["frame/logo", "element", "logo", "bar-id"],
      ["b", "own", null, null],
    ]);
  });

  it("leaves have the words and the colours they are seen with, and no pixels", () => {
    const { api, leaves } = opened({ template: "bar-id" });
    api.putLayers([
      words("bound", { bind: { content: "{camera_model}", from: "driver", resolved: "old" } }), cat("file"), cat("data", { src: "data:dot" }),
      placed(cat("own", { src: "data:dot" })),
    ]);
    const of = Object.fromEntries(leaves().map((leaf) => [leaf.id, leaf]));
    expect([of.bound.text, of["frame/model"].text]).toEqual(["Canon EOS R5", "Canon EOS R5"]);
    expect(["bound", "file", "data", "own", "frame/logo", "frame/model"].map((id) => of[id].picture)).toEqual([null, "path", "data", "data", "data", null]);
    expect(JSON.stringify(leaves())).not.toMatch(/data:/);
    expect(of.file.source).toEqual({ kind: "file", path: "/cat.png" });
  });

  it("a user's template that was edited to have its sticker as a data: URL gives no pixels either", () => {
    const template = savedTemplate();
    const layers = template.layers.map((layer) => (layer.stickerPath ? { ...layer, stickerPath: "data:cat" } : layer));
    const leaves = opened({ component: componentFromUserTemplate({ ...template, layers }) }).leaves();
    expect(leaves.filter(({ picture }) => picture === "data").map(({ source }) => source.path)).toContain(null);
    expect(JSON.stringify(leaves)).not.toMatch(/data:/);
  });

  it("leaves are where they are laid out, in fractions of the artboard, what is on the photo too", () => {
    const { edits, api, leaves } = opened({ template: "bar-id" });
    api.putLayers([
      words("a", { anchor: { u: 0.2, v: 0.3 }, rotation: 20 }), cat("cat"), { id: "w", type: "shape", mode: "solid", color: "#000000", coverage: 1 }, placed(words("b")),
    ]);
    const { artboardLayers } = api.getState();
    const { boxes, size } = resolveArtboard(edits.live.doc, { ...envOf(EXIF["Canon R5"]), version: 1 });
    for (const { id, kind, box } of leaves()) {
      const { x, y, w, h } = affine.bbox(boxes[id].quad);
      const fractions = { x: x / size.w, y: y / size.h, w: w / size.w, h: h / size.h };
      expect(box, id).toEqual(Object.fromEntries(Object.entries(fractions).map(([key, value]) => [key, expect.closeTo(value, 9)])));
      if (kind !== "attached") expect(box).toEqual(artboardLayers.find((layer) => layer.id === id).box);
    }
  });

  it("leaves are without what is hidden and a logo there is none of", () => {
    const { edits, api, leaves } = opened({ template: "bar-id", exif: UNKNOWN_CAMERA });
    api.putLayers([words("a"), words("b"), placed(words("c")), placed(words("d"))]);
    edits.command((doc) => setNodeFields(gathered(doc, ["c", "d"], createGroup({ id: "g", visible: false })), "a", { visible: false }));
    expect(ids(leaves())).toEqual(["b", "frame/model", "frame/lens"]);
    edits.command((doc) => setNodeFields(doc, "frame", { visible: false }));
    expect(ids(leaves())).toEqual(["b"]);
  });

  it("putLayers is one step, done when it returns, and none where nothing changes", () => {
    const { edits, api } = opened();
    const steps = edits.steps.length;
    expect(api.putLayers([words("a"), cat("b")])).toBe(true);
    expect([edits.steps.length, ids(photoOf(edits.live.doc).children)]).toEqual([steps + 1, ["a", "b"]]);
    expect(api.putLayers([words("a"), cat("b")])).toBe(false);
    expect(api.putLayers([words("c")], { add: true })).toBe(true);
    expect([edits.steps.length, ids(photoOf(edits.live.doc).children)]).toEqual([steps + 2, ["a", "b", "c"]]);
    expect(edits.problems).toEqual([]);
    edits.undo();
    edits.undo();
    expect(photoOf(edits.live.doc).children).toEqual([]);
  });

  it("putLayers has the pixels of a data: URL kept with the edit, over steps without them", () => {
    const { edits, api } = opened();
    api.putLayers([cat("a", { src: "data:one" })]);
    api.putLayers([cat("a", { src: "data:two" })]);
    api.putLayers([]);
    edits.undo();
    edits.undo();
    const [{ source }] = photoOf(edits.live.doc).children;
    expect(edits.blobs.get(source.sha1)).toBe("data:one");
  });

  it("putLayers throws of what is no node, and does nothing", () => {
    const { edits, api } = opened();
    const { doc } = edits.live;
    expect(() => api.putLayers([words("a", { x: 0.5 })])).toThrow(/putLayers: "a" has x/);
    expect([edits.live.doc, edits.steps.length]).toEqual([doc, 1]);
  });

  it("command makes one of the document's commands a step, says whether it was one, and knows no other", () => {
    const { edits, api } = opened({ template: "bar-id" });
    api.putLayers([words("a"), words("b")]);
    const steps = edits.steps.length;
    const node = (id) => photoOf(edits.live.doc).children.find((child) => child.id === id);
    expect(api.command("setNodeFields", "a", { opacity: 40 })).toBe(true);
    expect(api.command("setNodeFields", "a", { opacity: 40 })).toBe(false);
    expect(api.command("setOcclusion", "a", 0.5)).toBe(true);
    expect(node("a")).toMatchObject({ opacity: 40, occlusion: { z: 0.5 } });
    expect(api.command("orderSiblings", "photo", ["b", "a"])).toBe(true);
    expect(ids(photoOf(edits.live.doc).children)).toEqual(["b", "a"]);
    expect(api.command("deleteNodes", ["b", "frame/lens"])).toBe(true);
    expect([ids(photoOf(edits.live.doc).children), frameOf(edits.live.doc).hidden]).toEqual([["a"], ["lens"]]);
    expect(edits.steps.length).toBe(steps + 4);
    for (const name of ["removeNode", "toString"]) expect(() => api.command(name, "a")).toThrow(new RegExp(`there is no "${name}" \\(setNodeFields, setOcclusion, orderSiblings, deleteNodes\\)`));
    expect(edits.steps.length).toBe(steps + 4);
  });

  it("a run of edits that waited to be a step is one before a command, which says it of its own", () => {
    const { edits, api } = opened();
    api.putLayers([words("a")]);
    const steps = edits.steps.length;
    edits.commandCoalesced("typing", (doc) => setNodeFields(doc, "a", { text: "typed" }));
    expect(api.command("setNodeFields", "a", { text: "typed" })).toBe(false);
    expect(edits.steps.length).toBe(steps + 1);
  });

  it("inksOf has the colour of what a logo is drawn of, and null of what has no picture", async () => {
    const drawn = drawnRed();
    const { api, render } = opened({ template: "bar-id" });
    api.putLayers([words("a")]);
    render();
    expect(await api.inksOf(["frame/logo", "a", "none"])).toEqual({ "frame/logo": [200, 10, 20], a: null, none: null });
    expect(drawn).toEqual([expect.stringMatching(/^data:logo,canon/)]);
  });
});

describe("the nodes of the document", () => {
  const env = { ...envOf(EXIF["Canon R5"]), version: 1 };
  const grouped = () => {
    const edit = openBoard().template(componentFromBuiltin({ id: "bar-id" })).add(ownText());
    for (const [id, x] of [["a", 0.2], ["b", 0.8]]) edit.attach(createDefaultLayer({ id, text: id, x, y: 0.5 }));
    const onPhoto = gathered(edit.doc, ["a", "b"], createGroup({ id: "g", opacity: 40, locked: true }));
    return deepFreeze(gathered(onPhoto, ["mine"], createGroup({ id: "h", visible: false })));
  };

  it("are each with what it is in and what it says of itself, in the order they are drawn", () => {
    const nodes = nodesOf(grouped(), env);
    expect(nodes.map(({ quad: _quad, ...node }) => node)).toEqual([
      { id: "artboard", type: "artboard", parentId: null, opacity: null, visible: null, locked: null },
      { id: "photo", type: "image", parentId: "artboard", opacity: 100, visible: true, locked: false },
      { id: "g", type: "group", parentId: "photo", opacity: 40, visible: true, locked: true },
      { id: "a", type: "text", parentId: "g", opacity: 100, visible: true, locked: false },
      { id: "b", type: "text", parentId: "g", opacity: 100, visible: true, locked: false },
      { id: "frame", type: "instance", parentId: "artboard", opacity: 100, visible: true, locked: false },
      { id: "h", type: "group", parentId: "artboard", opacity: 100, visible: false, locked: false },
      { id: "mine", type: "text", parentId: "h", opacity: 100, visible: true, locked: false },
    ]);
  });

  it("are where they are on the artboard, a group around what is in it, on the photo too", () => {
    const at = Object.fromEntries(nodesOf(grouped(), env).map(({ id, quad }) => [id, quad]));
    expect([at.artboard, at.frame]).toEqual([null, [[0, 0], [1, 0], [1, 1], [0, 1]]]);
    const [photo, a, b, g, mine] = ["photo", "a", "b", "g", "mine"].map((id) => affine.bbox(at[id]));
    // On the photo's middle, one left and one right of it, and under the photo.
    expect([a.y > photo.y, b.y + b.h < photo.y + photo.h, a.x + a.w < 0.5, b.x > 0.5, mine.y > photo.y + photo.h, mine.y + mine.h < 1]).toEqual(Array(6).fill(true));
    expect([g.x, g.y, g.x + g.w]).toEqual([a.x, a.y, b.x + b.w].map((n) => expect.closeTo(n, 12)));
    expect(at.h.map(([x, y]) => [x, y])).toEqual(at.mine.map((point) => point.map((n) => expect.closeTo(n, 12))));
  });

  it("are read of the edit as it is now, with nothing laid out but the photo too", () => {
    const edit = openBoard();
    const { measure } = envOf({});
    const api = buildEditorTestApi({ lutTool: {}, stickerTool: {}, editRef: { get current() { return { doc: edit.doc }; } }, layoutEnv: { env: null, measure, pictureSize: () => null } });
    expect(api.getNodes().map(({ id }) => id)).toEqual(["artboard", "photo"]);
    edit.attach(createDefaultLayer({ id: "a", text: "wide", x: 0.5, y: 0.5 }));
    const [, , { quad }] = api.getNodes();
    expect(affine.bbox(quad).w).toBeGreaterThan(0.01);
  });
});

describe("the split", () => {
  const REGION = { x: 0.25, y: 0, width: 0.5, height: 1 };
  const WINDOWS = [{ left: 250, top: 0, width: 251, height: 600 }, { left: 501, top: 0, width: 250, height: 600 }];
  const BOX = { x: 10, y: 20, width: 500, height: 300 };
  const tool = {
    aspectKey: "1:1", count: 2, isAutoCount: true, auto: true, rect: REGION, rectPx: null, custom: { width: 4, height: 5 },
    board: { w: 1001, h: 600 }, windows: WINDOWS,
  };
  const split = (patch = {}) => buildEditorTestApi({
    lutTool: {}, stickerTool: {},
    splitToolRef: ref(tool), splitDestRef: ref({ outputDir: null, subfolder: true }), splitExportingRef: ref(false),
    splitBox: BOX, splitPicture: { canvas: {}, status: "ready", generation: 3, size: { w: 1, h: 1 } }, originPath: "/photos/a.png", ...patch,
  });

  it("is the tool's: the region as it is read, the ratio of one's own as { width, height }, and the panels it cuts", () => {
    expect(split().getSplitState()).toEqual({
      aspectKey: "1:1", count: 2, isAutoCount: true, auto: true, rect: REGION, rectPx: null, boardRect: BOX,
      board: { w: 1001, h: 600 }, windows: WINDOWS, picture: { status: "ready", generation: 3, from: null, soft: null, softMs: null },
      custom: { width: 4, height: 5 },
      outputDir: null, subfolder: true, resolvedOutputDir: "/photos/a_split", exporting: false,
    });
  });

  it("says what the picture was drawn from, and the soft one's own count while it stands in", () => {
    const picture = { canvas: null, status: "drawing", generation: 3, size: null, from: null, soft: { canvas: {}, generation: 2 }, softMs: 12.5 };
    expect(split({ splitPicture: picture }).getSplitState().picture).toEqual({
      status: "drawing", generation: 3, from: null, soft: { generation: 2 }, softMs: 12.5,
    });
    const ready = { canvas: {}, status: "ready", generation: 4, size: { w: 1, h: 1 }, from: "block", soft: null, softMs: 12.5 };
    expect(split({ splitPicture: ready }).getSplitState().picture).toEqual({
      status: "ready", generation: 4, from: "block", soft: null, softMs: 12.5,
    });
  });

  it("has no picture or box before there is one", () => {
    expect(split({ splitBox: null, splitPicture: null }).getSplitState()).toMatchObject({ boardRect: null, picture: null });
  });

  // The block decoded from the file off the main thread, for a spec: on, off again; false
  // where blocks cannot be decoded here.
  it("setSplitBlockDecode turns the block's decode on and off, and says which it is", async () => {
    let can = true;
    const hooks = createTestHooks();
    const bag = { splitDecodesBlocks: () => can && hooks.splitBlockDecode() };
    const api = buildEditorTestApi(bag, () => bag, hooks);
    expect(await api.setSplitBlockDecode(true)).toBe(true);
    expect(await api.setSplitBlockDecode(false)).toBe(false);
    can = false;
    expect(await api.setSplitBlockDecode(true)).toBe(false);
  });

  it("lastSplitExport is what the last export recorded, nothing before one", () => {
    const hooks = createTestHooks();
    const api = buildEditorTestApi({}, () => ({}), hooks);
    expect(api.lastSplitExport()).toBe(null);
    const last = { route: "sharp", paths: ["/a_split_01.png"], windows: [], board: { w: 1, h: 1 }, smaller: null };
    hooks.splitExported(last);
    expect(api.lastSplitExport()).toBe(last);
  });
});

describe("the thumbnails made", () => {
  it("are the templates' sets and the photo's row's pictures drawn so far", () => {
    const hooks = createTestHooks();
    const api = buildEditorTestApi({}, () => ({}), hooks);
    expect([api.getFrameThumbsMade(), api.getLayerThumbsMade()]).toEqual([0, 0]);
    for (const made of [hooks.frameThumbsMade, hooks.frameThumbsMade, hooks.layerThumbMade]) made();
    expect([api.getFrameThumbsMade(), api.getLayerThumbsMade()]).toEqual([2, 1]);
  });
});

describe("the stage's picture of the photo", () => {
  it("getPlanCanvas is the photo's canvas without a frame, the raster or the preview drawn on it, with the draws counted", () => {
    const counted = { draws: 3, lastDrawMs: 2.5, windowDraws: 0, lastWindowMs: null };
    const hooks = createTestHooks();
    for (const ms of [9, 4, 2.5]) hooks.planDrawn(ms);
    expect(photo({ hooks }).getPlanCanvas())
      .toEqual({ ...counted, tier: "roi", key: "box", settled: true, width: 1200, height: 350, window: null, failed: false });
    expect(photo({ hooks, drawn: { ...PREVIEW_DRAWN, settled: false } }).getPlanCanvas())
      .toEqual({ ...counted, tier: "preview", key: "preview|1", settled: false, width: 2200, height: 1100, window: null, failed: false });
    // The split tool: the photo's canvas is there, hidden.
    const hidden = photo({ drawn: PREVIEW_DRAWN, style: { visibility: "hidden" } });
    expect(hidden.getPlanCanvas())
      .toEqual({ draws: 0, lastDrawMs: null, windowDraws: 0, lastWindowMs: null, tier: null, key: null, settled: false, width: null, height: null, window: null, failed: false });
    // A plan that threw: the last good one is drawn.
    expect(photo({ planView: { failed: true } }).getPlanCanvas()).toMatchObject({ tier: "roi", failed: true });
  });

  it("getPlanCanvas is the artboard as it is drawn in a frame, nothing before it is, and its window past its caps", () => {
    expect(artboard().getPlanCanvas()).toEqual({
      draws: 0, lastDrawMs: null, windowDraws: 0, lastWindowMs: null, tier: "preview", key: "plain", settled: true, width: 1200, height: 1000,
      window: null, failed: false,
    });
    const window = { x: 10, y: 20, width: 300, height: 200, settled: false };
    expect(artboard({ ...DRAWN, settled: false, window }).getPlanCanvas()).toMatchObject({ settled: false, window });
    expect(artboard({ ...DRAWN, tier: "roi", settled: false }).getPlanCanvas()).toMatchObject({ tier: "roi", settled: false });
    expect(artboard(null).getPlanCanvas()).toMatchObject({ tier: null, key: null, settled: false, width: null });
  });

  it("getState's planTier is the tier the stage shows", () => {
    const state = (patch) => buildEditorTestApi({
      lutTool: {}, stickerTool: {}, editorStateRef: ref(BASE_STATE), cropViewRef: ref({ zoom: 1 }),
      baseSnapshotRef: ref(), layers: [], displayLayers: [], selectedIds: [], historyRef: ref([]), historyIndexRef: ref(0),
      viewportSize: { width: 0, height: 0 }, ...patch,
    }).getState().planTier;
    expect(state({})).toBe(null);
    expect(state({ planCanvasRef: planCanvas(PREVIEW_DRAWN, "preview") })).toBe("preview");
    expect(state({ planCanvasRef: planCanvas(RASTER_DRAWN(), "raster") })).toBe("roi");
    expect(state({ planCanvasRef: planCanvas(PREVIEW_DRAWN, "preview", { visibility: "hidden" }) })).toBe(null);
    expect(state({ planCanvasRef: ref({ canvas: canvasOf("artboard", 9, 9), mode: "artboard", drawn: () => ({ mode: "artboard", ...DRAWN, tier: "roi" }) }) })).toBe("roi");
  });

  describe("renderPreviewAt", () => {
    testHooksInPlace(); // what counts the encodes and the reads
    const S1 = { w: 1200, h: 800 };
    const PREVIEW = { width: 600, height: 400 };
    const FRAME_ENV = { ...envOf(EXIF["Canon R5"]), version: 1 };
    const TURNED = { ...BASE_STATE, quarterTurns: 1, freeAngle: 7, crop: { cx: 0.5, cy: 0.5, w: 0.5, h: 0.4 } };
    let rec;
    beforeEach(() => {
      rec = recorder();
      // A canvas the main thread encodes (there is no Worker here): a PNG's first bytes.
      vi.stubGlobal("document", {
        createElement: (tag) => Object.assign(rec.document.createElement(tag), {
          toBlob: (done, type) => done({ type, arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer }),
        }),
      });
    });

    // The editor on a 1200 × 800 photo with `state`, the preview half as large, in a frame
    // where `template` is one, with `layers` on the photo; `patch` over the handles.
    function stage({ state = TURNED, template = null, layers = null, patch = {} } = {}) {
      let view = { zoom: 1 };
      const edits = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => FRAME_ENV });
      edits.setPhoto({ s1: S1, source: { assetId: 7, path: "/a.jpg" } });
      edits.setBaseline(BASE_STATE);
      edits.record(state);
      if (template) edits.applyTemplate(componentFromBuiltin({ id: template }), { exif: EXIF["Canon R5"] });
      if (layers) edits.commitLayers(layers);
      const turned = state.quarterTurns % 2 ? { w: PREVIEW.height, h: PREVIEW.width } : { w: PREVIEW.width, h: PREVIEW.height };
      const handles = {
        lutTool: { shown: false, strength: 1 }, stickerTool: {},
        edit: edits.live, editRef: { get current() { return edits.live; } },
        layoutRef: { get current() { return edits.layoutOf(edits.live.doc); } },
        cropView: view, cropViewRef: { get current() { return view; } },
        sourceImageRef: ref({ naturalWidth: S1.w, naturalHeight: S1.h, width: S1.w, height: S1.h }), previewSource: rec.picture("source", PREVIEW.width, PREVIEW.height),
        transformedPreview: rec.picture("preview", turned.w, turned.h), normalizedCrop: { x: 0.25, y: 0.3, width: 0.5, height: 0.4 },
        editorState: edits.state, docFramed: !!template,
        // The stage's draft: of the preview, and of the sharp raster where one is asked for.
        stageDraft: { tier: "preview", at: (tier) => (tier === "roi" ? null : rec.picture("plain", 300, 240)) },
        palette: { ready: true, get: () => null }, contentDims: { width: 300, height: 240 },
        blobs: edits.blobs,
        ...patch,
      };
      return { api: buildEditorTestApi(handles, () => handles, testHooks()), doc: edits.live.doc, layout: handles.layoutRef.current };
    }
    const transforms = () => rec.log.filter(([, method]) => method === "setTransform").map(([, , ...m]) => m);
    const drawn = () => rec.log.filter(([, method]) => method === "drawImage").map(([, , what, ...at]) => [what, ...at]);

    // The document's view plan at the scale (R4's C3): its size, and its matrix after the
    // preview's px to the photo's own.
    const viewOf = (doc, layout, scale) => planDocument(doc, layout, { kind: "view", scale }, { sources: { [photoOf(doc).source.sid]: S1 } });
    const TO_S1 = affine.scale(S1.w / PREVIEW.width, S1.h / PREVIEW.height);

    it("draws the preview through the crop's window and the angle in one draw, at the scale of the artboard's own pixels", async () => {
      const { api, doc, layout } = stage();
      const plan = viewOf(doc, layout, 0.5);
      const got = await api.renderPreviewAt(0.5);
      expect(got).toEqual({ width: plan.size.w, height: plan.size.h, png: "iVBORw==" });
      // The artboard's own pixels made smaller: half of them, to a pixel.
      const board = exportPixelsOf(doc, layout, S1, { native: true });
      expect(Math.abs(got.width - board.w * 0.5)).toBeLessThanOrEqual(1);
      expect(Math.abs(got.height - board.h * 0.5)).toBeLessThanOrEqual(1);
      // The preview as it lies, not turned: turned, mirrored, cropped and straightened by
      // the one matrix, the plan's.
      const m = affine.mul(imageOf(plan).source.matrix, TO_S1);
      const [first] = transforms();
      affine.toCanvas(m).forEach((v, i) => expect(first[i]).toBeCloseTo(v, 9));
      expect(drawn()).toEqual([["source", 0, 0, PREVIEW.width, PREVIEW.height]]);
      // Where the plan puts the crop's corners: the corners of the picture, to the half
      // pixel its whole pixels round it by.
      const frames = makeFrames(geometryFromLegacy(TURNED), { s1: S1 });
      const corners = affine.quad(affine.mul(imageOf(plan).source.matrix, frames.M("S3", "S1")), { x: 0, y: 0, w: frames.s3.w, h: frames.s3.h });
      [[0, 0], [got.width, got.height]].forEach(([x, y], i) => {
        expect(Math.abs(corners[2 * i][0] - x)).toBeLessThan(0.5);
        expect(Math.abs(corners[2 * i][1] - y)).toBeLessThan(0.5);
      });
    });

    it("leaves the stage as it was: the thumbnails made and the saves encoded are as many", async () => {
      const { api } = stage();
      const before = [api.getFrameThumbsMade(), api.getLayerThumbsMade(), api.getLastEncode(), api.getWorkerReads()];
      await api.renderPreviewAt(0.25);
      await api.renderPreviewAt(null, { tier: "preview", raw: true });
      expect([api.getFrameThumbsMade(), api.getLayerThumbsMade(), api.getLastEncode(), api.getWorkerReads()]).toEqual(before);
      expect(rec.log.filter(([, method]) => method === "getImageData")).toEqual([]);
    });

    // As the save mixes it (mixInto): added, each by its share. The same as the stage's for
    // an opaque photo; the stage mixes so from R4's C4.
    it("mixes in the LUT at its strength as the save does: added, each by its share", async () => {
      const lutTool = {
        shown: true, strength: 0.4, gradedId: "film",
        gradedTransformed: rec.picture("graded", 400, 600), gradedPreview: rec.picture("gradedSource", PREVIEW.width, PREVIEW.height),
      };
      const { api } = stage({ patch: { lutTool } });
      await api.renderPreviewAt(0.5);
      expect(drawn()).toEqual([["source", 0, 0], ["gradedSource", 0, 0]]);
      const mix = rec.log.filter(([on, key]) => on === "c0.ctx" && ["globalAlpha", "globalCompositeOperation", "drawImage"].includes(key));
      expect(mix.map(([, ...call]) => call)).toEqual([
        ["globalAlpha", 0.6], ["drawImage", "source", 0, 0],
        ["globalCompositeOperation", "lighter"], ["globalAlpha", 0.4], ["drawImage", "gradedSource", 0, 0],
        ["globalAlpha", 1], ["globalCompositeOperation", "source-over"],
      ]);
    });

    it("raw is the preview's own pixels of what the crop keeps, unscaled and unsmoothed", async () => {
      const { api } = stage({ state: { ...TURNED, freeAngle: 0 } });
      const got = await api.renderPreviewAt(null, { tier: "preview", raw: true });
      // 0.25, 0.3, 0.5, 0.4 of the turned preview, 400 × 600.
      expect([got.width, got.height]).toEqual([200, 240]);
      expect(rec.log).toContainEqual(["c0.ctx", "imageSmoothingEnabled", false]);
      expect(transforms()[0]).toEqual([1, 0, 0, 1, -100, -180]);
    });

    it("draws the sharp raster where it is asked for, and says so where there is none", async () => {
      await expect(stage().api.renderPreviewAt(0.5, { tier: "roi" })).rejects.toThrow(/no sharp raster/);
      // Of the half of the photo the crop is in, at 0.8 of its pixels.
      const box = { x: 200, y: 100, w: 800, h: 600 };
      const roi = { key: "k", box, scale: 0.8, size: { w: 640, h: 480 }, canvas: rec.picture("raster", 640, 480) };
      const { api, doc, layout } = stage({ patch: { roi } });
      await api.renderPreviewAt(0.5, { tier: "roi" });
      expect(drawn()).toEqual([["raster", 0, 0, 640, 480]]);
      const m = affine.mul(imageOf(viewOf(doc, layout, 0.5)).source.matrix, affine.translate(box.x, box.y), affine.scale(box.w / 640, box.h / 480));
      affine.toCanvas(m).forEach((v, i) => expect(transforms()[0][i]).toBeCloseTo(v, 9));
      // What the stage shows: the raster, where it is one.
      rec.log.length = 0;
      await stage({ patch: { roi } }).api.renderPreviewAt(0.5);
      expect(drawn()).toEqual([["raster", 0, 0, 640, 480]]);
    });

    it("does not draw a sharp raster that leaves part of what is seen out", async () => {
      const roi = { key: "k", box: { x: 0, y: 0, w: 400, h: 300 }, scale: 1, size: { w: 400, h: 300 }, canvas: rec.picture("raster", 400, 300) };
      const { api } = stage({ patch: { roi } });
      await expect(api.renderPreviewAt(0.5, { tier: "roi" })).rejects.toThrow(/no sharp raster/);
      await api.renderPreviewAt(0.5);
      expect(drawn()).toEqual([["source", 0, 0, PREVIEW.width, PREVIEW.height]]);
    });

    it("in a frame draws the artboard from the tier asked for, and not of one there is none of", async () => {
      const { api, doc, layout } = stage({ template: "bar-id" });
      // As the stage draws it: the view plan at the photo's own size, stretched to a quarter
      // of it, the artboard's own pixels made smaller.
      const plan = viewOf(doc, layout, 1);
      const got = await api.renderPreviewAt(0.25);
      const [W, H] = [Math.round(plan.size.w * 0.25), Math.round(plan.size.h * 0.25)];
      expect([got.width, got.height]).toEqual([W, H]);
      const board = exportPixelsOf(doc, layout, S1, { native: true });
      expect([W, H]).toEqual([Math.round(board.w * 0.25), Math.round(board.h * 0.25)]);
      // The stage's picture of the photo where the plan puts it, in the target's px.
      const { place } = imageOf(plan);
      const [kx, ky] = [W / plan.size.w, H / plan.size.h];
      expect(drawn().find(([what]) => what === "plain")).toEqual(["plain", 0, 0, 300, 240, place.x * kx, place.y * ky, place.w * kx, place.h * ky]);
      expect(drawn().filter(([what]) => what === "plain")).toHaveLength(1);
      await api.renderPreviewAt(0.25, { tier: "preview" });
      expect(drawn().filter(([what]) => what === "plain")).toHaveLength(2);
      await expect(api.renderPreviewAt(0.25, { tier: "roi" })).rejects.toThrow(/no sharp raster/);
      await expect(api.renderPreviewAt(0.25, { tier: "preview", raw: true })).rejects.toThrow(/raw/);
      await expect(api.renderPreviewAt(0.25, { tier: "sharp" })).rejects.toThrow(/tier is/);
    });

    // R5's C0: with `layers`, what a save draws over the photo, of the same plan; from C2
    // by a compositor of its own (layerCompositor.js), which makes each node's picture
    // before it places them all: the same words on the same canvases, in another order.
    // The words drawn and the fonts set for them on canvases of their own: [method, ...args]
    // each, in order.
    const WORDY = new Set(["fillText", "font"]);
    const texts = () => rec.log.filter(([, method]) => WORDY.has(method)).map(([, ...call]) => call);
    const WORDS = [
      createDefaultLayer({ id: "near", text: "Near", x: 0.3, y: 0.4, fontSize: 90 }),
      createDefaultLayer({ id: "far", text: "Far away", x: 0.6, y: 0.7, fontSize: 60, align: "left" }),
    ];
    // Each canvas's words and fonts in `log`, but `but`'s, the canvas named as any: a
    // picture of a layer's.
    function wordsOn(log, but) {
      const on = new Map();
      for (const [name, method, ...args] of log) {
        if (!WORDY.has(method) || name === but) continue;
        if (!on.has(name)) on.set(name, []);
        on.get(name).push([method, ...args]);
      }
      return [...on.values()].filter((calls) => calls.some(([method]) => method === "fillText")).map((calls) => JSON.stringify(calls)).sort();
    }
    // The calls on `ctx` (a context's name) in `log`, a canvas named as any.
    const callsOn = (log, ctx) => log.filter(([name]) => name === ctx)
      .map(([, ...call]) => call.map((v) => (typeof v === "string" && /^c\d+$/.test(v) ? "a canvas" : v)));
    // What drawLayersOnCanvas draws of the plan's drawables on a canvas of W × H: the
    // pictures' words and fonts (wordsOn), and its calls on the canvas; taken off the log
    // again (its scratch canvases are made on the global document, the log's).
    function savesDrawing(plan, W, H) {
      const from = rec.log.length;
      const canvas = document.createElement("canvas");
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext("2d");
      drawLayersOnCanvas(ctx, W, H, drawablesOf(plan, {}).map(({ layer }) => layer), new Map());
      const log = rec.log.slice(from);
      rec.log.length = from;
      const target = `${rec.nameOf(canvas)}.ctx`;
      return { words: wordsOn(log, target), onTarget: callsOn(log, target) };
    }
    // renderPreviewAt's: its canvas is the one the last layer is put back on (restore);
    // the layers are the last calls on it.
    function previewsDrawing() {
      const target = rec.log.findLast(([name, method]) => /^c\d+\.ctx$/.test(name) && method === "restore")[0];
      return { words: wordsOn(rec.log, target), onTarget: callsOn(rec.log, target) };
    }

    it("draws no layers unless asked, and with layers the plan's drawables over the photo, as a save draws them", async () => {
      const { api, doc, layout } = stage({ layers: WORDS });
      await api.renderPreviewAt(0.5);
      expect(texts()).toEqual([]);
      rec.log.length = 0;
      const got = await api.renderPreviewAt(0.5, { layers: true });
      const plan = viewOf(doc, layout, 0.5);
      expect([got.width, got.height]).toEqual([plan.size.w, plan.size.h]);
      const save = savesDrawing(plan, plan.size.w, plan.size.h);
      expect(save.words.join()).toMatch(/"Near".*"Far away"|"Far away".*"Near"/);
      const preview = previewsDrawing();
      expect(preview.words).toEqual(save.words);
      // On the canvas: the calls a save makes there, after the photo's.
      expect(preview.onTarget.slice(-save.onTarget.length)).toEqual(save.onTarget);
      const order = rec.log.filter(([, method]) => method === "drawImage" || method === "fillText").map(([, method, what]) => (method === "fillText" ? "text" : what));
      expect(order[0]).toBe("source");
    });

    it("in a frame draws the layers stretched to the artboard drawn, as large as the stage's picture", async () => {
      const { api, doc, layout } = stage({ template: "bar-id", layers: WORDS });
      const plan = viewOf(doc, layout, 1);
      const got = await api.renderPreviewAt(0.25, { layers: true });
      const [W, H] = [Math.round(plan.size.w * 0.25), Math.round(plan.size.h * 0.25)];
      expect([got.width, got.height]).toEqual([W, H]);
      const save = savesDrawing(plan, W, H);
      expect(save.words.join()).toMatch(/"Near"/);
      expect(save.words.join()).toMatch(/"Far away"/);
      // At the size of the artboard drawn: not the plan's (scale 1), whose fonts are 4 times as large.
      expect(savesDrawing(plan, plan.size.w, plan.size.h).words).not.toEqual(save.words);
      const preview = previewsDrawing();
      expect(preview.words).toEqual(save.words);
      expect(preview.onTarget.slice(-save.onTarget.length)).toEqual(save.onTarget);
    });

    // R5's C5b: at a width (`width`), the framed stage's own plan there, the export's lattice
    // at W, drawn one to one; at or past the photo's own width the scale path at W / own.
    const viewAtWidth = (doc, layout, W) => planDocument(doc, layout, { kind: "view", width: W }, { sources: { [photoOf(doc).source.sid]: S1 } });

    it("in a frame at a width draws the stage's own plan there, one to one, not stretched", async () => {
      const { api, doc, layout } = stage({ template: "bar-id" });
      const own = viewOf(doc, layout, 1).size.w;
      const W = Math.floor(own * 0.6);
      const plan = viewAtWidth(doc, layout, W);
      const got = await api.renderPreviewAt(null, { width: W });
      expect([got.width, got.height]).toEqual([plan.size.w, plan.size.h]);
      expect(plan.size.w).toBe(W);
      // The photo where the width's plan puts it, in its own px: no scale between.
      const { place } = imageOf(plan);
      expect(drawn().find(([what]) => what === "plain")).toEqual(["plain", 0, 0, 300, 240, place.x, place.y, place.w, place.h]);
      expect(drawn().filter(([what]) => what === "plain")).toHaveLength(1);
    });

    it("at a width draws its layers on the width's plan, as a save at that width draws them", async () => {
      const { api, doc, layout } = stage({ template: "bar-id", layers: WORDS });
      const W = Math.floor(viewOf(doc, layout, 1).size.w * 0.6);
      const plan = viewAtWidth(doc, layout, W);
      const got = await api.renderPreviewAt(null, { width: W, layers: true });
      expect([got.width, got.height]).toEqual([plan.size.w, plan.size.h]);
      const save = savesDrawing(plan, plan.size.w, plan.size.h);
      expect(save.words.join()).toMatch(/"Near"/);
      const preview = previewsDrawing();
      expect(preview.words).toEqual(save.words);
      expect(preview.onTarget.slice(-save.onTarget.length)).toEqual(save.onTarget);
    });

    it("at or past the photo's own width draws the scale path at W / own, and a width asks for a frame, whole px and no scale", async () => {
      const { api, doc, layout } = stage({ template: "bar-id" });
      const own = viewOf(doc, layout, 1).size.w;
      const W = own + 40;
      const got = await api.renderPreviewAt(null, { width: W });
      const atWidth = rec.log.slice();
      rec.log.length = 0;
      const scaled = await api.renderPreviewAt(W / own);
      expect(got).toEqual(scaled);
      const draws = (log) => log.filter(([, method]) => method === "drawImage").map(([, , ...call]) => call);
      expect(draws(atWidth)).toEqual(draws(rec.log));
      await expect(stage().api.renderPreviewAt(null, { width: 300 })).rejects.toThrow(/a width is whole px/);
      await expect(api.renderPreviewAt(0.5, { width: 300 })).rejects.toThrow(/a width is whole px/);
      await expect(api.renderPreviewAt(null, { width: 300.5 })).rejects.toThrow(/a width is whole px/);
      await expect(api.renderPreviewAt(null, { width: 0 })).rejects.toThrow(/a width is whole px/);
    });

    // R5's C4b (audit R5H-1): where the stage has the output with no frame, a part of a px
    // past a whole one: the photo stretched over that box, and the layers drawn for a target
    // there, at its size. The layers are the stage's nodes (the view plan at the photo's own
    // size), not the plan at the scale's: that one sizes them for a target round(310.4) px
    // wide, 310.4 / 310 apart (184 #3 on CI's Windows).
    it("with `at`, draws the photo and the layers where the stage has the output, a part of a px and all", async () => {
      const { api, doc, layout } = stage({ state: { ...TURNED, freeAngle: 0 }, layers: WORDS });
      const at = { x: 0.52, y: 0.45, width: 310.4, height: 248.3 };
      const plan = viewOf(doc, layout, 1);
      rec.log.length = 0;
      const got = await api.renderPreviewAt(at.width / 300, { layers: true, at });
      expect([got.width, got.height]).toEqual([311, 249]);
      // The photo drawn at the plan's scale, then stretched over the box.
      const target = previewsDrawing();
      expect(target.onTarget.find(([method]) => method === "drawImage")).toEqual(["drawImage", "a canvas", 0.52, 0.45, 310.4, 248.3]);
      // The words a save draws on a target of the output's size.
      const save = savesDrawing(plan, at.width, at.height);
      expect(save.words.join()).toMatch(/"Near".*"Far away"|"Far away".*"Near"/);
      expect(target.words).toEqual(save.words);
      // The plan at the scale's nodes, drawn there, are not the stage's.
      expect(savesDrawing(viewOf(doc, layout, at.width / 300), at.width, at.height).words).not.toEqual(save.words);
    });

    it("says what `at` is where it is given in a frame or out of its range", async () => {
      await expect(stage({ template: "bar-id" }).api.renderPreviewAt(0.25, { at: { x: 0, y: 0, width: 10, height: 10 } })).rejects.toThrow(/without a frame/);
      const { api } = stage();
      await expect(api.renderPreviewAt(0.5, { at: { x: 1, y: 0, width: 10, height: 10 } })).rejects.toThrow(/\[0, 1\)/);
      await expect(api.renderPreviewAt(0.5, { at: { x: 0, y: -0.1, width: 10, height: 10 } })).rejects.toThrow(/\[0, 1\)/);
      await expect(api.renderPreviewAt(0.5, { at: { x: 0, y: 0, width: 0, height: 10 } })).rejects.toThrow(/above 0/);
    });

    it("has no layers in the preview's own pixels", async () => {
      const { api } = stage({ state: { ...TURNED, freeAngle: 0 }, layers: WORDS });
      await expect(api.renderPreviewAt(null, { tier: "preview", raw: true, layers: true })).rejects.toThrow(/without the layers/);
    });

    // drawLayersAt's compositor does what canvas2d's paintLayers does (it is not the
    // executor), on a canvas the node's size (R5's C2; paintLayers' is the target's): one
    // behind the subject placed there, what the field hides taken away by the plan's depth
    // matrix and clip, scaled from the plan's px to the target's and moved to the canvas's
    // corner, then drawn onto the target at that corner; one in front straight onto it.
    it("draws a layer behind the subject on a canvas its size and takes away what the depth hides, as paintLayers", async () => {
      const field = { canvas: rec.document.createElement("canvas"), fw: 8, fh: 6 };
      const behind = createDefaultLayer({ id: "behind", text: "Behind", x: 0.4, y: 0.5, fontSize: 90, zPosition: 0.5 });
      const { api, doc, layout } = stage({ template: "bar-id", layers: [WORDS[0], behind], patch: { depthField: field } });
      const plan = viewOf(doc, layout, 1);
      const depth = imageOf(plan).masks?.depth;
      expect(depth?.matrix, "the plan has the photo's depth").toBeTruthy();
      rec.log.length = 0;
      const got = await api.renderPreviewAt(0.25, { layers: true });
      const [kx, ky] = [got.width / plan.size.w, got.height / plan.size.h];
      const out = rec.log.filter(([, method, value]) => method === "globalCompositeOperation" && value === "destination-out");
      expect(out.length, "one layer taken away from").toBe(1);
      const alone = out[0][0];
      const canvas = alone.replace(/\.ctx$/, "");
      // Smaller than the target, and let go of after (releaseCanvasImage).
      const [w, h, ...after] = rec.log.filter(([on, side]) => on === canvas && (side === "width" || side === "height")).map(([, , v]) => v);
      expect(after).toEqual([0, 0]);
      expect(w * h).toBeLessThan(got.width * got.height);
      // Drawn onto the target once, at a whole px: its corner.
      const onto = rec.log.filter(([, method, what]) => method === "drawImage" && what === canvas);
      expect(onto).toHaveLength(1);
      const [x0, y0] = onto[0].slice(3);
      expect(Number.isInteger(x0) && Number.isInteger(y0)).toBe(true);
      const on = rec.log.filter(([name]) => name === alone);
      const { x, y, width, height } = depth.clip;
      expect(on.find(([, method]) => method === "rect").slice(2).map((v) => +v.toFixed(9)))
        .toEqual([x * kx - x0, y * ky - y0, width * kx, height * ky].map((v) => +v.toFixed(9)));
      const placement = depthPlacement(field, depth.s1 ?? imageOf(plan).s1);
      const matrix = affine.toCanvas(affine.mul(affine.translate(-x0, -y0), affine.scale(kx, ky), depth.matrix, placement));
      const turned = on.filter(([, method]) => method === "setTransform").map(([, , ...m]) => m);
      expect(turned.at(-1).map((v) => +v.toFixed(9))).toEqual(matrix.map((v) => +v.toFixed(9)));
      // The words of both drawn.
      expect(rec.log.filter(([, method]) => method === "fillText").map(([, , text]) => text)).toEqual(expect.arrayContaining(["Near", "Behind"]));
    });

    it("takes a sticker's picture it has not got without adding it to the stage's", async () => {
      vi.stubGlobal("Image", class {
        complete = true;
        naturalWidth = 40;
        naturalHeight = 20;
        width = 40;
        height = 20;
        decode = async () => {};
      });
      const stickers = new Map();
      const sticker = { id: "s", type: "sticker", stickerPath: "data:image/png;base64,AAAA", naturalWidth: 40, naturalHeight: 20, scale: 0.3, x: 0.5, y: 0.5, rotation: 0, opacity: 100, zPosition: 1 };
      const { api } = stage({ layers: [sticker], patch: { stickerImageCache: stickers } });
      const drawsBefore = rec.log.filter(([, method]) => method === "drawImage").length;
      await api.renderPreviewAt(0.5, { layers: true });
      expect(stickers.size, "the stage's cache as it was").toBe(0);
      // The photo, and the sticker drawn: more than the photo's one draw.
      expect(rec.log.filter(([, method]) => method === "drawImage").length - drawsBefore).toBeGreaterThan(1);
    });

    it("getLayerCanvas is null: the stage's layers are the DOM's until R5's C4", () => {
      expect(stage({ layers: WORDS }).api.getLayerCanvas()).toBe(null);
    });

    // R4 review: a palette background's colours come from a worker a moment after an edit
    // (usePlainLayer); the stage waits for them, and so does its drawing again here.
    it("in a frame on the photo's colours, waits for them to be read, and draws with them", async () => {
      const colors = { top: "#102030", bottom: "#405060" };
      const palette = { ready: false, get() { return this.ready ? colors : null; } };
      const pad = { top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 };
      const { api } = stage({
        state: { ...TURNED, canvas: { ...BASE_STATE.canvas, pad, bg: { mode: "palette", angle: 0 } } },
        patch: { docFramed: true, palette },
      });
      setTimeout(() => { palette.ready = true; }, 30);
      const got = await api.renderPreviewAt(0.25);
      expect(got.width).toBeGreaterThan(0);
      expect(palette.ready).toBe(true);
      const stops = rec.log.filter(([, method]) => method === "addColorStop").map(([, , , color]) => color);
      expect(stops).toEqual(["rgba(16,32,48,1)", "rgba(64,80,96,1)"]);
    });
  });
});
