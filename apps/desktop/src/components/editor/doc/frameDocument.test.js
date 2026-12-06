// apply_frame's document (R2's C8): the photo's, as an empty recipe makes it, with the
// template put on and the options given after, planned as the editor plans the same
// template put on the same photo in its Frame panel.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { docEquals } from "../../../../shared/editDocument.mjs";
import { FRAME_TEMPLATES } from "../frameTemplates";
import { readableTextColor } from "../logoPlacement";
import { MOCKUPS } from "../mockups";
import { planDocument } from "../render/renderPlan";
import { BASE_STATE } from "../state/editorStateModel";
import { docFromAgentRecipe } from "./agentRecipe";
import { createBlobStore } from "./blobStore";
import { boardOf, patchBoard } from "./commands";
import { componentFromBuiltin } from "./components";
import { withColors } from "./frameColors";
import { applyTemplate, frameOf } from "./frameCommands";
import { frameDocument } from "./frameDocument";
import { resolveArtboard } from "./layout";
import { docFromLegacy } from "./legacy";
import { photoDoc } from "./photoDoc";
import { EXIF, envOf, savedTemplate, stubbedDocument } from "./testing/todaysFrame";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const exif = EXIF["Canon R5"];
const env = { ...envOf(exif), version: 1 };
const SOURCE = { assetId: "a", path: "/photos/IMG_1.jpg" };
const SHAPES = { "3:2": { w: 6000, h: 4000 }, "2:3": { w: 4000, h: 6000 }, "1:1": { w: 4000, h: 4000 } };
const EXPORT = { kind: "export" };
const sourcesOf = (s1) => ({ s1: { w: s1.w, h: s1.h, downsampled: false } });

// apply_frame's base: the photo, as an empty recipe of edit_asset's makes it.
const recipeBase = (s1) => docFromAgentRecipe({}, { s1, source: SOURCE, blobs: createBlobStore() });
// The editor's, of a photo it has just opened.
const editorBase = (s1) => docFromLegacy({ editorState: BASE_STATE, layers: [] }, { normalizedCrop: null, s1, source: SOURCE, blobs: createBlobStore(), env });

// The Frame panel's: the template put on (applyFramePreset), laid out with its colours
// (layOutColoured), planned as the save plans it.
function editorPlan(s1, template) {
  const doc = applyTemplate(editorBase(s1), componentFromBuiltin(template), { exif });
  return planDocument(doc, withColors(doc, resolveArtboard(doc, env), env), EXPORT, { sources: sourcesOf(s1) });
}

describe("frameDocument", () => {
  it("starts from the photo as the editor opens it", () => {
    for (const s1 of Object.values(SHAPES)) {
      expect(docEquals(recipeBase(s1), photoDoc({ s1, source: SOURCE }))).toBe(true);
      // But for the split tool's default region, which nothing draws.
      expect(boardOf(editorBase(s1)).slices).toMatchObject({ legacy: true, auto: true });
      expect(docEquals(recipeBase(s1), patchBoard(editorBase(s1), { slices: null }))).toBe(true);
    }
  });

  it("plans every built-in template as the editor does, on every shape of photo", () => {
    const wrong = [];
    for (const template of FRAME_TEMPLATES) {
      for (const [shape, s1] of Object.entries(SHAPES)) {
        const { plan } = frameDocument({ base: recipeBase(s1), template, exif, env, target: EXPORT, sources: sourcesOf(s1) });
        try {
          expect(plan).toEqual(editorPlan(s1, template));
        } catch {
          wrong.push(`${template.id} ${shape}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it("puts a template of the user's on as it is", () => {
    const s1 = SHAPES["3:2"];
    const template = savedTemplate();
    const { doc, layout } = frameDocument({ base: recipeBase(s1), template, exif, env });
    expect(frameOf(doc).component).toMatch(/^user:/);
    expect(layout.resolved.frame.length).toBeGreaterThan(0);
  });

  it("has what the options ask for after the template: its background, its camera", () => {
    const s1 = SHAPES["3:2"];
    const bar = FRAME_TEMPLATES.find(({ id }) => id === "bar-id");
    const black = frameDocument({ base: recipeBase(s1), template: bar, options: { background: "#000000" }, exif, env, target: EXPORT, sources: sourcesOf(s1) });
    expect(boardOf(black.doc).fill).toEqual({ kind: "solid", color: "#000000" });
    expect(black.plan.fill.bg).toMatchObject({ mode: "solid", color: "#000000" });
    // Its text in colours that read on it, as the editor gives them (frameColors).
    const model = black.layout.resolved.frame.find(({ element }) => element === "model");
    const ink = bar.elements.find(({ key }) => key === "model").style?.color ?? "#141414";
    expect(readableTextColor(ink, 0)).toMatch(/^#f/);
    expect(model.fillColor).toBe(readableTextColor(ink, 0));

    const other = MOCKUPS.find((m) => m.id !== "hasselblad-907x").id;
    const screen = FRAME_TEMPLATES.find(({ id }) => id === "camera-screen");
    const { plan } = frameDocument({ base: recipeBase(s1), template: screen, options: { camera: other }, exif, env, target: EXPORT, sources: sourcesOf(s1) });
    expect(plan.ops.find(({ op }) => op === "camera")?.spec.id).toBe(other);
  });
});
