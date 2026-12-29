// The drawn nodes (drawables.js) of an edit: what they say and what is read of them, the same
// objects for as long as they say the same, and what is made anew of their pictures for it.
// Their numbers over the save's corpus are drawables.test.js's.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isWash } from "../../../../shared/editDocument.mjs";
import { createTestHooks } from "../../../testing/createTestHooks";
import { setFill, setMargins } from "../doc/canvasCommands";
import { patchFeather, photoOf, setNodeFields } from "../doc/commands";
import { groupNodes } from "../doc/groupCommands";
import { renameNode, setLocked, setOpacity, setShown } from "../doc/layerCommands";
import { ENV, S1, drag, margins, opened, put } from "../doc/testing/edit";
import { depthPlacement } from "./depthProjection";
import { DRAWN_FIELDS, drawablesOf, outputNodes } from "./drawables";
import { drawLayersOnCanvas, loadLayerFonts } from "./drawLayers";
import { createLayerCompositor } from "./layerCompositor";
import { depthOnTarget } from "./planOnTarget";
import { imageOf, planDocument } from "./renderPlan";
import { loadStickers } from "./stickerPictures";
import { recorder } from "./testing/recordingContext";

const INK = `data:image/png;base64,${"A".repeat(2000)}`;
const NODES = [
  { id: "wash", type: "shape", mode: "gradient", opacity: 40, rotation: 30 },
  { id: "star", type: "shape", shape: "star", anchor: { u: 0.3, v: 0.3 }, width: 200, height: 180, points: 5, inner: 0.4, fillColor: "#ffffff", strokeEnabled: true, strokeWidth: 4, shadow: true, shadowBlur: 9, occlusion: 0.5 },
  { id: "back", type: "text", text: "Behind", anchor: { u: 0.5, v: 0.4 }, fontSize: 90, occlusion: 0.5, bgMode: "solid", bgPadV: 10, strokeEnabled: true, strokeWidth: 2 },
  { id: "ink", type: "image", src: INK, natural: { w: 64, h: 48 }, anchor: { u: 0.55, v: 0.45 }, scale: 0.2, outlineWidth: 6, glow: true, shadow: true },
  { id: "line", type: "text", text: "On the margin", at: [0.5, 0.95], fontSize: 40, shadow: true, bgMode: "gradient" },
  { id: "cat", type: "image", src: "/cat.png", natural: { w: 30, h: 20 }, at: [0.2, 0.95], height: 0.05 },
];

// A photo with a margin under it and these on it, two of them in a group that is seen through.
function edited() {
  const h = opened();
  margins(h, { bottom: 0.2 });
  put(h, NODES);
  h.command((doc) => setOpacity(groupNodes(doc, ["back", "ink"], h.contextOf(doc), { id: "g" }), ["g"], 50));
  return h;
}
const docOf = (h) => h.live.doc;
// A drawn node's fields are its type's, but a wash's its own.
const kindOf = (layer) => (isWash(layer) ? "wash" : layer.type);
const shownOf = (h) => outputNodes(docOf(h), h.contextOf(docOf(h)));
const planOf = (h) => planDocument(docOf(h), h.layoutOf(docOf(h)), { kind: "view", scale: 0.25 }, { sources: { [photoOf(docOf(h)).source.sid]: S1 } });

let r;
beforeEach(() => {
  r = recorder();
  vi.stubGlobal("document", r.document);
});
afterEach(() => vi.unstubAllGlobals());

const canvasOf = (width, height) => Object.assign(document.createElement("canvas"), { width, height });

// A stage of an edit: `compose` draws it as it is by now, behind its subject what is, and says
// how many pictures and groups were made for it.
function stageOf(h, watched = (layer) => layer) {
  const pictures = new Map([[INK, r.picture("ink", 64, 48)], ["/cat.png", r.picture("cat", 30, 20)]]);
  const compositor = createLayerCompositor({ pictures, budgetMs: Infinity, isLoaded: () => true, now: () => 0, counts: createTestHooks().layerCounts() });
  const field = { canvas: canvasOf(6, 4), fw: 6, fh: 4 };
  const ctx = canvasOf(1500, 1200).getContext("2d");
  const made = () => { const { rasters, groupComposes } = compositor.stats(); return [rasters, groupComposes]; };
  const nodesOf = () => {
    const plan = planOf(h);
    const { masks: { depth }, s1 } = imageOf(plan);
    const nodes = drawablesOf(plan, { blobs: h.blobs }).map((node) => ({ ...node, layer: watched(node.layer) }));
    return { nodes, depth: { field, feather: depth.feather, placement: depthPlacement(field, depth.s1 ?? s1), ...depthOnTarget(depth, plan.size, plan.size.w, plan.size.h) }, size: plan.size };
  };
  const compose = (more = {}) => {
    const { nodes, depth, size } = nodesOf();
    const before = made();
    compositor.compose(ctx, nodes, { width: size.w, height: size.h, depth, now: 0, ...more });
    return made().map((count, i) => count - before[i]);
  };
  return { compositor, ctx, pictures, compose, nodesOf };
}

describe("a drawn node", () => {
  it("has the fields that are drawn, and no other", () => {
    const h = edited();
    const { nodes } = stageOf(h).nodesOf();
    expect(nodes.map(({ id }) => id)).toEqual(["wash", "star", "back", "ink", "line", "cat"]);
    for (const { layer } of [...nodes, ...shownOf(h).map((layer) => ({ layer }))]) {
      expect(Object.keys(layer).filter((field) => !DRAWN_FIELDS[kindOf(layer)].includes(field)), layer.id).toEqual([]);
    }
  });

  it("says how deep it is only where it is on the photo and behind something: on the artboard nothing is", () => {
    const h = edited();
    h.applyDoc((doc) => setNodeFields(doc, "line", { occlusion: photoOf(doc).children.at(-1).children[0].occlusion }));
    const depths = Object.fromEntries(stageOf(h).nodesOf().nodes.map(({ id, layer }) => [id, layer.z]));
    expect(depths).toEqual({ wash: undefined, star: 0.5, back: 0.5, ink: undefined, line: undefined, cat: undefined });
  });

  it("of a wash covers the photo's box, and is not turned, whatever its node says", () => {
    const h = edited();
    const wash = shownOf(h)[0];
    expect(wash.rect).toEqual({ x: 0, y: 0, width: 1, height: expect.closeTo(1 / 1.2, 9) });
    expect(wash).not.toHaveProperty("rotation");
  });

  it("of a picture whose size is not known says that it has none", () => {
    const h = edited();
    h.applyDoc((doc) => setNodeFields(doc, "cat", { natural: undefined }));
    for (const layer of [shownOf(h).at(-1), stageOf(h).nodesOf().nodes.at(-1).layer]) expect(layer).toMatchObject({ id: "cat", natural: { w: 0, h: 0 } });
  });

  // By a layer that writes down what is asked of it: what draws one can ask for a field that no
  // drawn node has, and would never be told.
  it("has all that is read of it to load, measure and draw it, on a file and on the stage", async () => {
    const h = edited();
    const read = { text: new Set(), image: new Set(), shape: new Set(), wash: new Set() };
    const watched = (layer) => new Proxy(layer, { get(on, field) { if (typeof field === "string") read[kindOf(on)].add(field); return on[field]; } });
    const { compositor, ctx, pictures, compose, nodesOf } = stageOf(h, watched);
    const { nodes, size } = nodesOf();
    const layers = nodes.map(({ layer }) => layer);
    vi.stubGlobal("document", { ...r.document, fonts: { load: async () => {} }, createElement: r.document.createElement });
    await loadLayerFonts(layers);
    await loadStickers(layers, pictures);
    drawLayersOnCanvas(ctx, size.w, size.h, layers, pictures);
    compose();
    compositor.setDraft("line", "typed");
    compose({ editing: "line", hold: new Set(["ink", "line"]) });
    // Asked of all of a list; or of a wash, which the layer renderer turns where it says so, and
    // none does, and which normalizeScrim takes a template's words for too.
    const besides = { text: ["src", "rect"], image: ["rect", "text"], shape: ["src", "text", "rect", "glow"], wash: ["src", "text", "rotation", "kind", "shape"] };
    for (const [type, fields] of Object.entries(read)) {
      expect(fields.size, type).toBeGreaterThan(5);
      expect([...fields].filter((field) => ![...DRAWN_FIELDS[type], ...besides[type]].includes(field)), type).toEqual([]);
    }
  });
});

describe("what the stage makes again", () => {
  it("is nothing for a name, a lock, a blend or what a text is bound to", () => {
    const h = edited();
    const { compose } = stageOf(h);
    expect(compose()).toEqual([4, 1]);
    const [was, plan] = [shownOf(h), stageOf(h).nodesOf().nodes];
    for (const change of [
      (doc) => renameNode(doc, "back", "Renamed"), (doc) => renameNode(doc, "g", "A group"),
      (doc) => setLocked(doc, ["ink", "line", "wash"], true), (doc) => setNodeFields(doc, "ink", { blend: "multiply" }),
      (doc) => setNodeFields(doc, "line", { autoColor: false }),
    ]) {
      const before = docOf(h);
      h.command(change);
      expect(docOf(h)).not.toBe(before);
      expect(compose()).toEqual([0, 0]);
      expect(shownOf(h)).toBe(was);
      expect(stageOf(h).nodesOf().nodes).toEqual(plan);
    }
  });

  it("is the group a thing dragged is in, not its picture; and of a look its picture", () => {
    const h = edited();
    const { compose } = stageOf(h);
    compose();
    drag(h, ["line"], { dx: 0.1 });
    expect(compose()).toEqual([0, 0]);
    drag(h, ["ink"], { dx: 0.1 });
    expect(compose()).toEqual([0, 1]);
    h.command((doc) => setNodeFields(doc, "line", { fillColor: "#ff0000" }));
    expect(compose()).toEqual([1, 0]);
  });
});

describe("outputNodes", () => {
  it("is one array for one document and layout, read as often as a zoom or a pan reads it", () => {
    const h = edited();
    const nodes = shownOf(h);
    for (let i = 0; i < 5; i += 1) expect(shownOf(h)).toBe(nodes);
  });

  it("is another for the same document where it is laid out otherwise: a face came that sets its text wider", () => {
    let env = ENV;
    const h = opened({ env: () => env });
    put(h, [{ id: "right", type: "text", text: "By the right edge", at: [0.9, 0.5], fontSize: 40 }, NODES.at(-1)]);
    const doc = docOf(h);
    const nodes = shownOf(h);
    env = { ...ENV, measure: (...args) => 1.5 * ENV.measure(...args), version: 2 };
    const wider = shownOf(h);
    expect(docOf(h)).toBe(doc);
    expect(wider[0].x).toBeLessThan(nodes[0].x - 0.001);
    expect(wider[0]).toEqual({ ...nodes[0], x: wider[0].x });
    expect(wider[1]).toBe(nodes[1]);
  });

  it("is the same array in another document where it says the same, and the same object for each that does", () => {
    const h = edited();
    const nodes = shownOf(h);
    h.command((doc) => patchFeather(doc, 0.3));
    expect(shownOf(h)).toBe(nodes);
    // What goes by the background is of another colour on another one.
    h.command((doc) => setFill(doc, { kind: "solid", color: "#123456" }));
    const coloured = shownOf(h);
    expect(coloured.map((node, i) => node === nodes[i])).toEqual([true, true, true, true, false, true]);
    drag(h, ["line"], { dx: 0.1 });
    const dragged = shownOf(h);
    expect(dragged.map((node, i) => node === coloured[i])).toEqual([true, true, true, true, false, true]);
    expect(dragged[4].x).toBeCloseTo(nodes[4].x + 0.1, 9);
    h.command((doc) => setShown(doc, ["back"], false));
    const hidden = shownOf(h);
    expect(hidden.map(({ id }) => id)).toEqual(["wash", "star", "ink", "line", "cat"]);
    expect(hidden.every((node) => dragged.includes(node))).toBe(true);
  });

  it("has what is wholly off the artboard, which no plan draws", () => {
    const h = edited();
    drag(h, ["cat"], { dx: 2 });
    expect(shownOf(h).map(({ id }) => id)).toContain("cat");
    expect(stageOf(h).nodesOf().nodes.map(({ id }) => id)).not.toContain("cat");
  });

  it("has the sizes that are stored where the output is the photo, and says nothing of one it has not", () => {
    const h = opened();
    put(h, NODES.slice(2, 4).map((node) => ({ ...node, ...(node.type === "text" ? { fontSize: 90.1 } : null) })));
    h.applyDoc((doc) => ({ ...doc, ...setNodeFields(doc, "ink", { scale: undefined, glowBlur: undefined }) }));
    const [back, ink] = shownOf(h);
    expect([back.fontSize, back.strokeWidth]).toEqual([90.1, 2]);
    expect(ink).not.toHaveProperty("scale");
    expect(ink).not.toHaveProperty("glowBlur");
    // A drawing has them all, against its own width.
    expect(stageOf(h).nodesOf().nodes[1].layer).toMatchObject({ scale: 0.4, glowBlur: 24 });
    // With a margin beside it the photo is no more the output, and each is written out.
    h.command((doc) => setMargins(doc, { top: 0, right: 0.5, bottom: 0, left: 0 }));
    expect(shownOf(h)[1]).toMatchObject({ scale: expect.closeTo(0.4 / (1 + 0.5 / 1.5), 9), glowBlur: expect.closeTo(24 / (1 + 0.5 / 1.5), 9) });
  });
});
