// apply_frame's options as the Frame panel's commands, on a document with the template on
// already (R2's C8): what they make is what the panel's buttons and sliders make of it.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { docEquals } from "../../shared/editDocument.mjs";
import { createBlobStore } from "../components/editor/doc/blobStore";
import { boardOf, photoOf } from "../components/editor/doc/commands";
import { applyTemplate, frameOf, photoBgPatch, setMockup } from "../components/editor/doc/frameCommands";
import { builtin, openBoard } from "../components/editor/doc/testing/boardEdit";
import { EXIF, envOf, stubbedDocument } from "../components/editor/doc/testing/todaysFrame";
import { createTransition } from "../components/editor/doc/transition";
import { MOCKUPS } from "../components/editor/mockups";
import { DEFAULT_BG_BLUR } from "../components/editor/render/frameBackdrop";
import { frameCameras, frameOptionsToCommands, hasFrameOptions } from "./frameOptions";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const CANON = { exif: EXIF["Canon R5"] };
const S1 = { w: 6000, h: 4000 };
const MARGINS = { top: 0.08, right: 0.08, bottom: 0.08, left: 0.08 };

// The photo with a template on, as the panel puts it on.
const framed = (id) => applyTemplate(openBoard({ s1: S1 }).doc, builtin(id), CANON);
const options = (doc, given) => frameOptionsToCommands(doc, given, CANON);

// The panel's: each step a change of the canvas it has (EO's recordCanvas, by way of the
// transition), or a command of its own (the camera's).
const transition = createTransition({ s1: S1, blobs: createBlobStore(), env: () => ({ ...envOf(EXIF["Canon R5"]), version: 1 }) });
function panel(doc, ...steps) {
  return steps.reduce((at, step) => {
    if (typeof step !== "function") return setMockup(at, step.camera, CANON);
    const state = transition.state(at);
    return transition.writeState(at, { ...state, canvas: { ...state.canvas, ...step(state.canvas) } });
  }, doc);
}
// The artboard section's buttons and sliders (ArtboardSection), and onCanvasBg's photoBgPatch.
const swatch = (color) => (canvas) => photoBgPatch(canvas, { mode: "solid", color });
const photoMode = (mode) => (canvas) => photoBgPatch(canvas, canvas.bg?.mode === mode ? canvas.bg
  : { mode, ...(mode === "palette" ? {} : { blur: canvas.bg?.blur ?? DEFAULT_BG_BLUR }) });
const blurSlider = (blur) => (canvas) => photoBgPatch(canvas, { ...canvas.bg, blur });
const ratio = (aspect) => () => ({ aspect });
const slider = (patch) => (canvas) => ({ photo: { ...{ radius: 0, shadow: 0, ...canvas.photo }, ...patch } });
const corner = (radius) => slider({ radius });
const shadow = (value) => slider({ shadow: value });

const padOf = (doc) => boardOf(doc).size.pad;
const styleOf = (doc) => photoOf(doc).style;

describe("frameOptionsToCommands", () => {
  it("is nothing where nothing is asked", () => {
    const doc = framed("bar-id");
    expect(hasFrameOptions({})).toBe(false);
    expect(hasFrameOptions({ background: null, ratio: "" })).toBe(false);
    expect(options(doc, {})).toBe(doc);
  });

  it("makes what the panel makes of the same template", () => {
    const other = MOCKUPS.find((m) => m.id !== "hasselblad-907x").id;
    const cases = [
      ["bar-id", { background: "#000000" }, [swatch("#000000")]],
      ["bar-id", { background: "blur" }, [photoMode("blur")]],
      ["bar-id", { background: "blur", backgroundBlur: 20, ratio: "4:5" }, [photoMode("blur"), blurSlider(20), ratio("4:5")]],
      ["bar-id", { background: "palette", photoShadow: 30 }, [photoMode("palette"), shadow(30)]],
      ["overlay-exif", { background: "blur" }, [photoMode("blur")]],
      ["overlay-exif", { background: "blur", ratio: "1:1", photoCorner: 40 }, [photoMode("blur"), ratio("1:1"), corner(40)]],
      ["overlay-exif", { background: "#ffffff" }, [swatch("#ffffff")]],
      ["blur-card", { background: "blur" }, [photoMode("blur")]],
      ["blur-card", { backgroundBlur: 130 }, [blurSlider(100)]],
      ["blur-card", { background: "#ffffff", photoCorner: 0 }, [swatch("#ffffff"), corner(0)]],
      ["blur-story", { ratio: "none" }, [ratio(null)]],
      ["palette-card", { background: "#000000" }, [swatch("#000000")]],
      ["camera-screen", { camera: other, background: "#ffffff" }, [{ camera: { id: other } }, swatch("#ffffff")]],
      ["camera-screen", { camera: "auto" }, [{ camera: { id: "auto" } }]],
    ];
    for (const [id, given, steps] of cases) {
      const doc = framed(id);
      const ours = options(doc, given);
      expect(docEquals(ours, panel(doc, ...steps)), `${id} ${JSON.stringify(given)}`).toBe(true);
      // What the template has already is no change: its own blur, the photo's own camera.
      const asIs = (id === "blur-card" && given.background === "blur") || given.camera === "auto";
      expect(docEquals(ours, doc), `${id} ${JSON.stringify(given)} changes it`).toBe(asIs);
    }
  });

  it("keeps a template's own margin and style where its background is made from the photo already", () => {
    const card = framed("blur-card");
    const blurred = options(card, { background: "blur" });
    expect(padOf(blurred)).toEqual(padOf(card));
    expect(styleOf(blurred)).toEqual({ radius: 15, shadow: 45 });
    expect(boardOf(blurred).fill).toMatchObject({ kind: "derived", mode: "blur", blur: 60 });
  });

  it("gives a template with a margin of its own only corners and a shadow on a background made from the photo", () => {
    const bar = framed("bar-id");
    const blurred = options(bar, { background: "blur" });
    expect(padOf(blurred)).toEqual(padOf(bar));
    expect(padOf(bar).bottom).toBeGreaterThan(0);
    expect(styleOf(blurred)).toEqual({ radius: 15, shadow: 45 });
    expect(boardOf(blurred).fill).toMatchObject({ kind: "derived", mode: "blur", blur: DEFAULT_BG_BLUR });
  });

  it("gives one without a margin of its own a margin too, whatever its ratio", () => {
    for (const given of [{ background: "blur" }, { background: "blur", ratio: "1:1" }, { ratio: "1:1", background: "palette" }]) {
      const doc = options(framed("overlay-exif"), given);
      expect(padOf(doc), JSON.stringify(given)).toEqual(MARGINS);
      expect(styleOf(doc), JSON.stringify(given)).toEqual({ radius: 15, shadow: 45 });
    }
    expect(boardOf(options(framed("overlay-exif"), { background: "blur", ratio: "1:1" })).size.aspect).toBe("1:1");
  });

  it("has the corner and shadow given over those the background brought", () => {
    expect(styleOf(options(framed("overlay-exif"), { background: "blur", photoCorner: 0 }))).toEqual({ radius: 0, shadow: 45 });
    expect(styleOf(options(framed("bar-id"), { photoShadow: 40.4 }))).toEqual({ radius: 0, shadow: 40 });
    expect(styleOf(options(framed("blur-card"), { photoCorner: 0 }))).toEqual({ radius: 0, shadow: 45 });
  });

  it("keeps a template's inner border under a corner or a shadow given", () => {
    const line = { innerBorderWidth: 18, innerBorderColor: "#f5d45b", innerBorderSides: ["bottom"] };
    expect(styleOf(framed("bar-inner-gold"))).toEqual({ radius: 0, shadow: 0, ...line });
    expect(styleOf(options(framed("bar-inner-gold"), { photoCorner: 30 }))).toEqual({ radius: 30, shadow: 0, ...line });
    expect(styleOf(options(framed("bar-inner-gold"), { photoShadow: 40, background: "blur" }))).toEqual({ radius: 0, shadow: 40, ...line });
    expect(styleOf(options(framed("bar-inner-gold"), { ratio: "4:5" }))).toEqual({ radius: 0, shadow: 0, ...line });
  });

  it("writes a colour as a solid fill, with no type of the old renderer's", () => {
    expect(boardOf(options(framed("bar-id"), { background: "#000000" })).fill).toEqual({ kind: "solid", color: "#000000" });
    expect(boardOf(options(framed("bar-id"), { background: "#ABCDEF" })).fill).toEqual({ kind: "solid", color: "#abcdef" });
  });

  it("sets or takes away a canvas ratio", () => {
    expect(boardOf(options(framed("bar-id"), { ratio: "4:5" })).size.aspect).toBe("4:5");
    expect(boardOf(framed("blur-story")).size.aspect).toBe("9:16");
    expect(boardOf(options(framed("blur-story"), { ratio: "none" })).size.aspect).toBe(null);
  });

  it("puts the photo on another camera, only in a mockup template", () => {
    const other = MOCKUPS.find((m) => m.id !== "hasselblad-907x");
    expect(frameOf(options(framed("camera-screen"), { camera: other.id })).params.mockup.id).toBe(other.id);
    expect(() => options(framed("camera-screen"), { camera: "no-such-camera" })).toThrow(/frame_cameras/);
    expect(() => options(framed("bar-id"), { camera: other.id })).toThrow(/'bar-id' has no camera/);
  });

  it("refuses what the panel has no way to give, saying what it can", () => {
    expect(() => options(framed("bar-id"), { backgroundBlur: 20 })).toThrow(/background_blur goes with background 'blur'/);
    expect(() => options(framed("bar-id"), { background: "red" })).toThrow(/#rrggbb/);
    expect(() => options(framed("bar-id"), { ratio: "tall" })).toThrow(/W:H/);
    expect(() => options(framed("bar-id"), { photoCorner: "round" })).toThrow(/photo_corner must be a number/);
  });

  it("lists every camera with its maker", () => {
    const cameras = frameCameras();
    expect(cameras.length).toBe(MOCKUPS.length);
    expect(cameras[0]).toEqual({ id: MOCKUPS[0].id, brand: MOCKUPS[0].brand, name: MOCKUPS[0].name });
  });
});
