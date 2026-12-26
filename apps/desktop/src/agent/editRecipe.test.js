// add_text's block is centred at the x asked for, whatever its lines' alignment (R5's C1):
// the save draws a left-aligned line from the block's left edge and a right-aligned one to
// its right (render/drawLayers.js), as the editor shows them, so saveRecipe moves nothing.
// Read off the recording canvas: the pen's x on the line's offscreen, where the offscreen
// is drawn on the file, and half the block's width the way the alignment has it. e2e
// 28-mcp-render holds the same of the file's pixels.

import { afterEach, describe, expect, it, vi } from "vitest";
import { createGroup } from "../../shared/editDocument.mjs";
import { setBoardChildren } from "../components/editor/doc/commands";
import { needsResources } from "../components/editor/doc/layout";
import { loadLayerFonts } from "../components/editor/render/drawLayers";
import { recorder } from "../components/editor/render/testing/recordingContext";

vi.mock("../components/editor/render/encodeCanvas", () => ({
  encodeCanvas: async () => new Uint8Array([1, 2, 3]),
}));

const { recipeDocument, saveRecipe } = await import("./editRecipe");
const { corpusEnv } = await import("../components/editor/render/testing/saveCorpus");

const PHOTO = { w: 1200, h: 800 };
const api = {
  has: () => true,
  fileVersion: async () => "v1",
  processAndSave: async (args) => ({ path: args.savePath, width: PHOTO.w, height: PHOTO.h }),
  saveImage: async () => {},
  quickRegister: async () => ({ asset_id: "saved" }),
};

afterEach(() => vi.unstubAllGlobals());

// add_text's `textOverlay` saved on recording canvases: the log.
async function saved(textOverlay) {
  const r = recorder();
  vi.stubGlobal("document", r.document);
  await saveRecipe(
    { pixelPath: "/photos/a.jpg", savePath: "/out/a.png", assetId: "a", textOverlay },
    { picture: r.picture("photo", PHOTO.w, PHOTO.h), loadImage: async () => null, measure: corpusEnv().measure, fonts: async () => {}, api },
  );
  return r.log;
}

// The x of the block's middle on the file: the offscreen's pen (fillText's x) where the
// offscreen is drawn, plus half the widest line on the side the alignment draws to.
function blockMiddleX(log, align) {
  const texts = log.filter(([, method]) => method === "fillText");
  expect(texts.length).toBeGreaterThan(0);
  const on = texts[0][0];
  const off = on.replace(/\.ctx$/, "");
  expect(new Set(texts.map(([ctx, , , x]) => `${ctx} ${x}`)).size, "every line from the same pen").toBe(1);
  const pen = texts[0][3];
  const font = log.filter(([ctx, key]) => ctx === on && key === "font").at(-1)[2];
  const px = Number(/([\d.]+)px/.exec(font)[1]);
  const widest = Math.max(...texts.map(([, , words]) => [...words].length * px * 0.55));
  const at = log.findIndex(([, method, source]) => method === "drawImage" && source === off);
  expect(at, "the offscreen drawn on the file").toBeGreaterThan(-1);
  const [target, , , x] = log[at];
  const moved = log.slice(0, at).filter(([ctx, method]) => ctx === target && method === "translate").at(-1);
  const half = { left: widest / 2, right: -widest / 2, center: 0 }[align];
  return moved[2] + x + pen + half;
}

describe("add_text", () => {
  for (const align of ["left", "right", "center"]) {
    it(`centres its block at the x asked for: ${align}`, async () => {
      for (const text of ["AFTERFRAME", "AFTERFRAME\nA"]) {
        const log = await saved({ text, x: 0.3, y: 0.5, align, strokeWidth: 0, color: "#000000" });
        // Placed on a whole pixel of the file: half a pixel at most from it.
        expect(Math.abs(blockMiddleX(log, align) - 0.3 * PHOTO.w), `${align}, ${JSON.stringify(text)}`).toBeLessThanOrEqual(0.5);
      }
    });
  }
});

// Before anything is measured or drawn. What a picture or a group has no words of has no font.
describe("the fonts an edit is saved with", () => {
  const LAYERS = [
    { type: "text", text: "on it", font: "Caveat" },
    { type: "sticker", path: "/cat.png", x: 0.3, y: 1.1, scale: 0.1 },
    { type: "text", text: "under it", y: 1.1, font: "Inter", bold: true },
  ];
  const recipe = { canvas: { pad: { bottom: 0.3 } }, layers: LAYERS };
  const CAT = { width: 300, height: 100, naturalWidth: 300, naturalHeight: 100 };
  // The faces asked of the page, each with the words it is for.
  const page = () => {
    const r = recorder();
    const asked = [];
    vi.stubGlobal("document", { ...r.document, fonts: { load: async (font, words) => { asked.push([/"([^"]+)"/.exec(font)[1], words]); return []; } } });
    return { r, asked };
  };
  const OF_THE_TEXTS = [["Caveat", "on it"], ["Inter", "under it"]];

  it("are its texts', none of a picture's, and here before a text in the margin is measured", async () => {
    const { r, asked } = page();
    const picture = r.picture("photo", PHOTO.w, PHOTO.h);
    const measured = [];
    const measure = (words, how) => {
      measured.push([words, asked.length]);
      return corpusEnv().measure(words, how);
    };
    await saveRecipe({ pixelPath: "/photos/a.jpg", savePath: "/out/a.png", assetId: "a", ...recipe }, {
      picture, loadImage: async (path) => Object.assign(r.picture(path, CAT.width, CAT.height), CAT), measure, api,
    });
    expect(asked.slice(0, 2)).toEqual(OF_THE_TEXTS);
    expect(new Set(asked.map(([family]) => family))).toEqual(new Set(["Caveat", "Inter"]));
    expect(measured[0]).toEqual(["under it", 2]);
  });

  it("are those of what is in a group too, once it is opened again", async () => {
    const env = corpusEnv();
    const { doc } = recipeDocument(recipe, { s1: PHOTO, measure: env.measure, stickers: new Map([["/cat.png", CAT]]) });
    const [photo, ...around] = doc.artboards[0].children;
    expect(around.map(({ type }) => type)).toEqual(["image", "text"]);
    const grouped = setBoardChildren(doc, [photo, createGroup({ id: "group-1", children: around })]);
    const { asked } = page();
    await loadLayerFonts(needsResources(grouped, env).fonts);
    expect(asked.toSorted()).toEqual(OF_THE_TEXTS);
  });
});

describe("recipeDocument", () => {
  it("is laid out as the editor lays it out: with the colours of what is on the artboard, and nothing of the photo's own", () => {
    const layers = [{ type: "text", text: "on it" }, { type: "text", text: "under it", y: 1.1 }];
    const { doc, layout, blobs } = recipeDocument({ canvas: { pad: { bottom: 0.3 } }, layers }, { s1: PHOTO, measure: corpusEnv().measure });
    expect(layout.size).toEqual({ w: 1.5, h: expect.closeTo(1.3, 12) });
    expect(Object.keys(layout.boxes)).toEqual(expect.arrayContaining(["layer-1"]));
    expect(layout.boxes).not.toHaveProperty("layer-0");
    expect(doc.artboards[0].children[0].children.map(({ id }) => id)).toEqual(["layer-0"]);
    expect(blobs.size()).toBe(0);
  });
});
