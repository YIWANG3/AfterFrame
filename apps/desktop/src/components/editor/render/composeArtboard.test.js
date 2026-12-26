import { readFileSync, writeFileSync } from "node:fs";
import { env } from "node:process";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { IN_MEMORY, angledLinearGradient, drawScrim } from "./canvasHelpers";
import {
  averageBlocks, bgBlurPx, clipToPhoto, drawBlurredCover, drawPhotoShadow, paletteFromPixels, paletteGradient,
} from "./frameBackdrop";
import { composeArtboard } from "./composeArtboard";
import { fillOfBg } from "../doc/frameCommands";
import { mockupHidesPhoto } from "./mockupLayout";
import { drawMockup } from "./mockupRender";
import { geometry } from "./frameRender";
import { drawFrameBase } from "../doc/testing/frozenFrameRender";
import { recorder } from "./testing/recordingContext";

// Nothing here can load a picture: a camera's is this one.
const camera = vi.hoisted(() => ({ image: null }));
vi.mock("../mockups", async (original) => ({ ...(await original()), mockupImageIfLoaded: () => camera.image }));

const { mockupById } = await import("../mockups");

afterEach(() => vi.unstubAllGlobals());

// ── As it was drawn before composeArtboard, frozen ──────────────────────────

function paletteAsDrawn(source) {
  const r = { x: 0, y: 0, width: source.naturalWidth || source.width, height: source.naturalHeight || source.height };
  const c = document.createElement("canvas");
  c.width = 280;
  c.height = 280;
  const x = c.getContext("2d", IN_MEMORY);
  x.imageSmoothingQuality = "high";
  x.drawImage(source, r.x, r.y, r.width, r.height, 0, 0, 280, 280);
  return paletteFromPixels(averageBlocks(x.getImageData(0, 0, 280, 280).data, 28, 10), 28);
}

function backgroundAsDrawn(ctx, bg, { W, H, source, short }) {
  const mode = bg?.mode;
  if (mode === "palette" && source) {
    ctx.fillStyle = angledLinearGradient(ctx, paletteGradient(paletteAsDrawn(source), bg.angle ?? 180), W, H);
    ctx.fillRect(0, 0, W, H);
    return;
  }
  if (mode === "blur" && source) {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, H);
    drawBlurredCover(ctx, source, W, H, bgBlurPx(bg, short), { brightness: 0.94 });
    return;
  }
  ctx.fillStyle = bg?.mode === "gradient" && bg.gradient
    ? angledLinearGradient(ctx, bg.gradient, W, H, { fromDefault: "#ffffff", toDefault: "#000000" })
    : bg?.color || "#ffffff";
  ctx.fillRect(0, 0, W, H);
}

// render/saveImage.js (gone since R2's C10), the output with margins. The calls of whole
// saves with margins are kept by saveDocument.calls.test.js (saveCorpus.js, marginGroups).
function savedArtboard(outCtx, { compW, compH, contentRect, outShort, content, canvasBg, canvasPhoto, canvasMockup, mockupAsset, image }) {
  backgroundAsDrawn(outCtx, canvasBg, { W: compW, H: compH, source: content, short: outShort });
  if (mockupAsset) {
    drawMockup(outCtx, { asset: mockupAsset, spec: canvasMockup, contentRect, photo: content, image });
  }
  if (!mockupAsset || !mockupHidesPhoto(canvasMockup)) {
    drawPhotoShadow(outCtx, contentRect, canvasPhoto, outShort);
    outCtx.save();
    clipToPhoto(outCtx, contentRect, canvasPhoto, outShort);
    outCtx.drawImage(
      content,
      0, 0, content.width, content.height,
      contentRect.x, contentRect.y, contentRect.width, contentRect.height,
    );
    outCtx.restore();
  }
}

// frameRender.js, the canvas of a built-in template, before drawFrameBase
// (doc/testing/frozenFrameRender.js, since R2 drew frames by the render plan).
function frameBaseAsDrawn(ctx, template, photo, g) {
  const short = Math.min(g.photoW, g.href);
  const rect = { x: g.padPx.left, y: g.padPx.top, width: g.photoW, height: g.href };
  const photoStyle = template.canvas?.photo;
  backgroundAsDrawn(ctx, template.canvas?.bg, { W: g.outW, H: g.outH, source: photo, short });
  const mockup = template.canvas?.mockup;
  const asset = mockup ? mockupById(mockup.id) : null;
  if (asset) {
    drawMockup(ctx, { asset, spec: mockup, contentRect: rect, photo, image: camera.image });
    if (mockupHidesPhoto(mockup)) return;
  }
  drawPhotoShadow(ctx, rect, photoStyle, short);
  ctx.save();
  clipToPhoto(ctx, rect, photoStyle, short);
  ctx.drawImage(photo, rect.x, rect.y, rect.width, rect.height);
  ctx.restore();
  drawScrim(ctx, template.canvas?.scrim, rect);
}

// ── What there is to draw ───────────────────────────────────────────────────

const BACKGROUNDS = {
  "a colour": { mode: "solid", color: "#d8c7a1" },
  "a gradient": { mode: "gradient", gradient: { angle: 37, stops: [{ pos: 0, color: "#112233", opacity: 1 }, { pos: 1, color: "#ffffff", opacity: 0.5 }] } },
  "the photo blurred": { mode: "blur", blur: 63 },
  "the photo's colours": { mode: "palette", angle: 120 },
  "no background": undefined,
};
const screen = { id: "hasselblad-x2d-ii", fit: "fill", rotation: "auto", layout: "screen", reflection: true, exposure: 20, radius: 0 };
const stack = { id: "leica-m11-p", fit: "contain", rotation: "auto", layout: "stack", reflection: false, exposure: 0, radius: 30 };
const CAMERAS = { "no camera": null, "on its screen": screen, "stacked": stack };
const ON_A_CAMERA = Object.entries(CAMERAS).filter(([, mockup]) => mockup);
const STYLES = { "plain": null, "rounded, with a shadow": { radius: 35, shadow: 60 } };

const EVERY = Object.entries(BACKGROUNDS).flatMap(([b, bg]) => Object.entries(CAMERAS).flatMap(([c, mockup]) => (
  Object.entries(STYLES).map(([s, photoStyle]) => ({ name: `${b}, ${c}, ${s}`, bg, mockup, photoStyle })))));

// One run on fresh recording canvases. A camera's picture is null while it
// loads, and when it can't be.
function record(size = [601, 399], { cameraLoaded = true } = {}) {
  const r = recorder();
  vi.stubGlobal("document", r.document);
  camera.image = cameraLoaded ? r.picture("camera", 1143, 849) : null;
  return { ...r, photo: r.picture("photo", ...size) };
}
function artboard(r) {
  const canvas = document.createElement("canvas");
  canvas.width = 900;
  canvas.height = 700;
  return { canvas, ctx: canvas.getContext("2d"), log: r.log };
}

describe("composeArtboard", () => {
  for (const { name, bg, mockup, photoStyle } of EVERY) {
    it(`makes the calls the save made: ${name}`, () => {
      const contentRect = { x: 61.7, y: 80.25, width: 601, height: 399 };
      const asset = mockup && mockupById(mockup.id);
      const logs = [true, false].map((now) => {
        const r = record();
        const { ctx } = artboard(r);
        if (now) {
          composeArtboard(ctx, {
            W: 900, H: 700, contentRect, short: 399, photo: r.photo, fill: fillOfBg(bg), photoStyle,
            mockup: asset && { asset, spec: mockup, image: camera.image },
          });
        } else {
          savedArtboard(ctx, {
            compW: 900, compH: 700, contentRect, outShort: 399, content: r.photo, canvasBg: bg, canvasPhoto: photoStyle,
            canvasMockup: mockup, mockupAsset: asset, image: camera.image,
          });
        }
        return r.log;
      });
      expect(logs[0]).toEqual(logs[1]);
      expect(logs[0].length).toBeGreaterThan(3);
    });
  }

  it("reads no colours from the photo when it is given them", () => {
    const r = record();
    const { ctx } = artboard(r);
    composeArtboard(ctx, {
      W: 900, H: 700, contentRect: { x: 0, y: 0, width: 601, height: 399 }, short: 399, photo: r.photo,
      fill: fillOfBg(BACKGROUNDS["the photo's colours"]), palette: { top: "#112233", bottom: "#ddaa44" },
    });
    expect(r.log.filter(([, method]) => method === "drawImage" || method === "getImageData").map(([on, method]) => [on, method]))
      .toEqual([["c0.ctx", "drawImage"]]); // the photo itself
    expect(r.log.filter(([, method]) => method === "addColorStop").map(([, , , colour]) => colour))
      .toEqual(["rgba(17,34,51,1)", "rgba(221,170,68,1)"]);
  });

  // The split tool's picture under a LUT: the whole pixels around a cut at fractions of
  // them, graded, of which the cut is a part (canvas2d.cutPicture). Every draw of the photo,
  // its colours and its blur too, is of that part.
  for (const { name, bg, mockup, photoStyle } of EVERY) {
    it(`draws only the part of the photo it is given: ${name}`, () => {
      const r = record([603, 401]);
      const { ctx } = artboard(r);
      const asset = mockup && mockupById(mockup.id);
      const photoRect = { x: 0.4, y: 0.7, width: 601.5, height: 399.25 };
      composeArtboard(ctx, {
        W: 900, H: 700, contentRect: { x: 61.7, y: 80.25, width: 601, height: 399 }, short: 399, photo: r.photo, photoRect, fill: fillOfBg(bg), photoStyle,
        mockup: asset && { asset, spec: mockup, image: camera.image },
      });
      const ofPhoto = r.log.filter(([, method, source]) => method === "drawImage" && source === "photo");
      expect(ofPhoto.length).toBeGreaterThan(0);
      for (const [, , , ...args] of ofPhoto) expect(args.slice(0, 4)).toEqual([0.4, 0.7, 601.5, 399.25]);
    });
  }

  for (const [name, mockup] of ON_A_CAMERA) {
    it(`draws the display and the photo without the camera's picture, as the save did: ${name}`, () => {
      const contentRect = { x: 61.7, y: 80.25, width: 601, height: 399 };
      const asset = mockupById(mockup.id);
      const logs = [true, false].map((now) => {
        const r = record(undefined, { cameraLoaded: false });
        const { ctx } = artboard(r);
        if (now) {
          composeArtboard(ctx, {
            W: 900, H: 700, contentRect, short: 399, photo: r.photo, fill: fillOfBg(BACKGROUNDS["a colour"]), photoStyle: null,
            mockup: { asset, spec: mockup, image: null },
          });
        } else {
          savedArtboard(ctx, {
            compW: 900, compH: 700, contentRect, outShort: 399, content: r.photo, canvasBg: BACKGROUNDS["a colour"], canvasPhoto: null,
            canvasMockup: mockup, mockupAsset: asset, image: null,
          });
        }
        return r.log;
      });
      expect(logs[0]).toEqual(logs[1]);
      // On the display, and in a stack in its own place as well.
      expect(logs[0].filter(([, method]) => method === "drawImage").map(([, , source]) => source))
        .toEqual(mockup === stack ? ["photo", "photo"] : ["photo"]);
    });
  }
});

// Both drew the photo with drawImage(photo, x, y, w, h): the whole of it, as
// composeArtboard draws it. The logs are compared with that call in full.
const PAD = { top: 0.07, right: 0.05, bottom: 0.13, left: 0.061 };
const SCRIM = { edge: "top", from: "rgba(0,0,0,0)", to: "rgba(10,20,30,0.7)", height: 0.3 };

describe("a built-in template", () => {
  for (const { name, bg, mockup, photoStyle } of EVERY) {
    it(`makes the calls it made: ${name}`, () => {
      const template = { family: "bar", canvas: { pad: PAD, bg, mockup, photo: photoStyle, scrim: SCRIM }, elements: [] };
      const logs = [drawFrameBase, frameBaseAsDrawn].map((draw) => {
        const r = record();
        draw(artboard(r).ctx, template, r.photo, geometry(r.photo, template, { text: 1, margin: 1 }));
        return r.inFull();
      });
      expect(logs[0]).toEqual(logs[1]);
      // No scrim on a camera's screen: the display is all there is of the photo.
      expect(logs[0].filter(([, key]) => key === "globalAlpha")).toHaveLength(mockup === screen ? 0 : 1);
    });
  }

  for (const [name, mockup] of ON_A_CAMERA) {
    it(`makes the calls it made without the camera's picture: ${name}`, () => {
      const template = { family: "bar", canvas: { pad: PAD, bg: BACKGROUNDS["a colour"], mockup, photo: null, scrim: SCRIM }, elements: [] };
      const logs = [drawFrameBase, frameBaseAsDrawn].map((draw) => {
        const r = record(undefined, { cameraLoaded: false });
        draw(artboard(r).ctx, template, r.photo, geometry(r.photo, template, { text: 1, margin: 1 }));
        return r.inFull();
      });
      expect(logs[0]).toEqual(logs[1]);
    });
  }
});

// ── Today's calls, kept (R4) ────────────────────────────────────────────────

// What composeArtboard draws today, call by call, for each kind of artboard: R4's C3 splits
// it into the background's, the camera's and the photo's node functions and keeps it as
// the wrapper that calls them in this order, and the calls stay these, to the last one.
// The frozen frame render (doc/testing/frozenFrameRender.js) calls the live composeArtboard,
// so this holds its side as well. R4_COMPOSE_UPDATE=1 writes them anew.
const KEPT = new URL("./testing/composeArtboard.calls.json", import.meta.url);
const UPDATE = env.R4_COMPOSE_UPDATE === "1";
const kept = UPDATE ? {} : JSON.parse(readFileSync(KEPT, "utf8"));
const seen = {};
afterAll(() => {
  // A call a line.
  const kinds = Object.entries(seen).map(([name, log]) => `  ${JSON.stringify(name)}: [\n${log.map((call) => `    ${JSON.stringify(call)}`).join(",\n")}\n  ]`);
  if (UPDATE) writeFileSync(KEPT, `{\n${kinds.join(",\n")}\n}\n`);
});

const ROUNDED = STYLES["rounded, with a shadow"];
const KINDS = {
  "a colour, rounded, with a shadow": { bg: BACKGROUNDS["a colour"], photoStyle: ROUNDED },
  // As the stage draws it: the colours given (PlanCanvas), and as the save does, read
  // off the photo.
  "the photo's colours, given": { bg: BACKGROUNDS["the photo's colours"], palette: { top: "#112233", bottom: "#ddaa44" } },
  "the photo's colours, read off it": { bg: BACKGROUNDS["the photo's colours"] },
  "the photo blurred, rounded, with a shadow": { bg: BACKGROUNDS["the photo blurred"], photoStyle: ROUNDED },
  "on a camera's screen": { bg: BACKGROUNDS["a colour"], mockup: screen },
  "stacked on a camera, rounded, with a shadow": { bg: BACKGROUNDS["a colour"], mockup: stack, photoStyle: ROUNDED },
  "no background": {},
};

describe("composeArtboard's calls, as they are today", () => {
  for (const [name, { bg, photoStyle = null, mockup = null, palette }] of Object.entries(KINDS)) {
    it(name, () => {
      const r = record();
      const asset = mockup && mockupById(mockup.id);
      composeArtboard(artboard(r).ctx, {
        W: 900, H: 700, contentRect: { x: 61.7, y: 80.25, width: 601, height: 399 }, short: 399, photo: r.photo,
        fill: fillOfBg(bg), photoStyle, mockup: asset && { asset, spec: mockup, image: camera.image }, palette,
      });
      const log = JSON.parse(JSON.stringify(r.inFull()));
      seen[name] = log;
      if (UPDATE) return;
      expect(log.length).toBeGreaterThan(3);
      expect(log).toEqual(kept[name]);
    });
  }

  it("keeps none it does not make", () => {
    if (UPDATE) return;
    expect(Object.keys(kept).sort()).toEqual(Object.keys(KINDS).sort());
  });
});

// ── The inner border ────────────────────────────────────────────────────────

describe("the inner border", () => {
  const contentRect = { x: 61.7, y: 80.25, width: 601, height: 399 };
  const PLAIN = { radius: 35, shadow: 60 };
  const drawn = (photoStyle, { mockup = null, rect = contentRect } = {}) => {
    const r = record();
    const asset = mockup && mockupById(mockup.id);
    composeArtboard(artboard(r).ctx, {
      W: 900, H: 700, contentRect: rect, short: 399, photo: r.photo, fill: fillOfBg(BACKGROUNDS["a colour"]), photoStyle,
      mockup: asset && { asset, spec: mockup, image: camera.image },
    });
    return JSON.parse(JSON.stringify(r.log));
  };
  const line = 0.2 * 0.05 * 399; // of { innerBorderWidth: 20 }
  const fills = (log) => log.map((call, i) => [call, log[i - 1]]).filter(([[, method, rule]]) => method === "fill" && rule === "evenodd");

  it("that is off draws as no border does, to the call", () => {
    for (const mockup of [null, screen, stack]) {
      for (const style of [PLAIN, { radius: 0, shadow: 0 }]) {
        const plain = drawn(style, { mockup });
        expect(drawn({ ...style, innerBorderWidth: 0 }, { mockup })).toEqual(plain);
        expect(drawn({ ...style, innerBorderColor: "#f5d45b", innerBorderSides: ["bottom"] }, { mockup })).toEqual(plain);
        expect(drawn({ ...style, innerBorderWidth: 20, innerBorderSides: [] }, { mockup })).toEqual(plain);
        // Nor does one with no margin to be in.
        const whole = { x: 0, y: 0, width: 900, height: 700 };
        expect(drawn({ ...style, innerBorderWidth: 20 }, { rect: whole })).toEqual(drawn(style, { rect: whole }));
      }
    }
  });

  it("is drawn after the shadow and before the photo, from under the photo's edge", () => {
    const log = drawn({ ...PLAIN, innerBorderWidth: 20, innerBorderColor: "#f5d45b" });
    const at = (method, ...args) => log.findIndex(([, name, ...rest]) => name === method && args.every((arg, i) => rest[i] === arg));
    const ring = at("fill", "evenodd");
    expect(at("shadowBlur")).toBeGreaterThan(-1);
    expect(at("shadowBlur")).toBeLessThan(ring);
    expect(ring).toBeLessThan(at("drawImage", "photo"));
    expect(log.slice(0, ring).filter(([, name]) => name === "fillStyle").at(-1)[2]).toBe("#f5d45b");
    const [outer, inner] = log.slice(0, ring).filter(([, name]) => name === "roundRect").slice(-2).map(([, , ...box]) => box);
    outer.slice(0, 4).forEach((v, i) => expect(v).toBeCloseTo([61.7 - line, 80.25 - line, 601 + 2 * line, 399 + 2 * line][i], 6));
    inner.slice(0, 4).forEach((v, i) => expect(v).toBeCloseTo([62.7, 81.25, 599, 397][i], 6));
  });

  it("has the shadow go around the two of them", () => {
    const around = (style) => drawn(style).find(([, name]) => name === "roundRect").slice(2, 6);
    expect(around(PLAIN)).toEqual([61.7, 80.25, 601, 399]);
    around({ ...PLAIN, innerBorderWidth: 20 }).forEach((v, i) => expect(v).toBeCloseTo([61.7 - line, 80.25 - line, 601 + 2 * line, 399 + 2 * line][i], 6));
  });

  it("goes under the photo only on the sides it is on", () => {
    const log = drawn({ innerBorderWidth: 20, innerBorderSides: ["bottom"] });
    const [outer, inner] = log.filter(([, name]) => name === "rect").map(([, , ...box]) => box);
    outer.forEach((v, i) => expect(v).toBeCloseTo([61.7, 80.25, 601, 399 + line][i], 6));
    inner.forEach((v, i) => expect(v).toBeCloseTo([61.7, 80.25, 601, 398][i], 6));
  });

  it("is around the photo above or below a camera, and not on a camera's screen", () => {
    const style = { ...PLAIN, innerBorderWidth: 20 };
    expect(fills(drawn(style, { mockup: stack }))).toHaveLength(1);
    expect(drawn(style, { mockup: screen })).toEqual(drawn(PLAIN, { mockup: screen }));
  });
});
