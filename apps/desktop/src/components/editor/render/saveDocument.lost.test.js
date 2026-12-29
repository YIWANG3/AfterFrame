// A save whose canvases are lost while it draws (graphicsLoss.js): no file is written of what
// is blank by then. What the main process cuts out of the photo's own file needs no canvas.

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { recorder } from "./testing/recordingContext";

const api = vi.hoisted(() => ({
  has: vi.fn((name) => name !== "processAndSavePanels"),
  fileVersion: vi.fn(async () => "as loaded"),
  processAndSave: vi.fn(async ({ savePath }) => ({ path: savePath, width: 840, height: 640 })),
  quickRegister: vi.fn(async () => ({ asset_id: "saved" })),
  saveImage: vi.fn(async () => {}),
  overwriteOriginal: vi.fn(async () => ({ catalog: { asset_id: "photo" } })),
}));
vi.mock("../../../api", () => ({ default: api }));
const encodeCanvas = vi.hoisted(() => vi.fn());
vi.mock("./encodeCanvas", () => ({ encodeCanvas }));

const { GraphicsLost, graphicsBack, watchGraphics } = await import("../../../graphicsLoss");
const { saveDocument } = await import("./saveDocument");
const { createBoardLayout } = await import("../doc/boardLayout");
const { photoOf } = await import("../doc/commands");
const { setSliceCount } = await import("../doc/slices");
const { layerDrawer } = await import("./drawLayers");
const { corpusEnv, layerGroups, sourceGroups } = await import("./testing/saveCorpus");

const bare = sourceGroups().read().find(({ name }) => name === "source/changed-bare");
const text = layerGroups().photo()[0];
const OVER = { savePath: "/photos/photo.jpg", overwrite: { id: "1", restore: false }, tooLargeLabel: "too large" };

let r;
let listening; // the canvas that is told of the loss, by the app's own
beforeEach(() => {
  vi.clearAllMocks();
  r = recorder();
  // Its canvases, each with the events of one; the one listened to is the app's own.
  vi.stubGlobal("document", {
    createElement(tag) {
      const events = new EventTarget();
      return Object.assign(r.document.createElement(tag), {
        addEventListener(...given) {
          listening = events;
          events.addEventListener(...given);
        },
      });
    },
  });
  watchGraphics();
  encodeCanvas.mockImplementation(async () => "bytes");
});
afterEach(async () => {
  await graphicsBack();
  vi.unstubAllGlobals();
});
const lose = () => {
  const events = listening;
  events.dispatchEvent(new Event("contextlost"));
  events.dispatchEvent(new Event("contextrestored"));
};

function envOf(entry) {
  const layouts = createBoardLayout({ s1: entry.s1, blobs: entry.blobs, env: () => corpusEnv(entry.exif) });
  return {
    layout: layouts.layoutOf(entry.doc),
    sources: { [photoOf(entry.doc).source.sid]: { picture: r.picture("photo", entry.s1.w, entry.s1.h), pixelPath: "/photos/photo.jpg", version: "as loaded" } },
    blobs: entry.blobs,
    pictures: layerDrawer(new Map()),
    grade: (lut) => lut && (async (canvas) => canvas),
  };
}

it("Save As and Overwrite write nothing, and say why", async () => {
  for (const target of [{ savePath: "/out/photo_edited.png" }, OVER]) {
    encodeCanvas.mockImplementationOnce(async () => { lose(); return "blank"; });
    await expect(saveDocument(text.doc, envOf(text), target)).rejects.toBeInstanceOf(GraphicsLost);
    await graphicsBack();
  }
  expect([api.saveImage, api.overwriteOriginal, api.quickRegister].map(({ mock }) => mock.calls)).toEqual([[], [], []]);
  await saveDocument(text.doc, envOf(text), { savePath: "/out/photo_edited.png" });
  expect(api.saveImage).toHaveBeenCalledOnce();
});

it("of the panels, those written before it are left, and none is after", async () => {
  encodeCanvas.mockImplementationOnce(async () => "bytes").mockImplementationOnce(async () => { lose(); return "blank"; });
  const env = envOf(text);
  const savePaths = ["/out/1.png", "/out/2.png", "/out/3.png"];
  await expect(saveDocument(setSliceCount(text.doc, 3, env.layout), env, { slices: { savePaths } })).rejects.toThrow();
  expect(api.saveImage.mock.calls.map(([path]) => path)).toEqual(["/out/1.png"]);
});

it("the photo turned and cut is written whatever becomes of the canvases", async () => {
  api.processAndSave.mockImplementationOnce(async ({ savePath }) => { lose(); return { path: savePath, width: 840, height: 640 }; });
  await expect(saveDocument(bare.doc, envOf(bare), { savePath: "/out/a.png" })).resolves.toMatchObject({ route: "sharp" });
  expect(encodeCanvas).not.toHaveBeenCalled();
});
