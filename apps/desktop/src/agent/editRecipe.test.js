// add_text's block is centred at the x asked for, whatever its lines' alignment (R5's C1):
// the save draws a left-aligned line from the block's left edge and a right-aligned one to
// its right (render/drawLayers.js), as the editor shows them, so saveRecipe moves nothing.
// Read off the recording canvas: the pen's x on the line's offscreen, where the offscreen
// is drawn on the file, and half the block's width the way the alignment has it. e2e
// 28-mcp-render holds the same of the file's pixels.

import { afterEach, describe, expect, it, vi } from "vitest";
import { recorder } from "../components/editor/render/testing/recordingContext";

vi.mock("../components/editor/render/encodeCanvas", () => ({
  encodeCanvas: async () => new Uint8Array([1, 2, 3]),
}));

const { saveRecipe } = await import("./editRecipe");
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
