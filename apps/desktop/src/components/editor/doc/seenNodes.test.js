import { describe, expect, it } from "vitest";
import { LAYER_SIZE_FIELDS, createGroup, deepFreeze } from "../../../../shared/editDocument.mjs";
import { affine } from "../../../../shared/editGeometry.mjs";
import { drawnNodes, planDocument } from "../render/renderPlan";
import { corpusEnv, corpusGroups } from "../render/testing/saveCorpus";
import { isLayer, isOffBoard } from "./boardLayers";
import { KEPT, createBoardLayout, layOutColoured } from "./boardLayout";
import { placedCentre } from "./boxes";
import { boardOf, patchBoard, photoOf, reorderChildren, setNodeFields } from "./commands";
import { frameOf, patchOverride, setHidden } from "./frameCommands";
import { setShown } from "./layerCommands";
import { resolveArtboard } from "./layout";
import { newWash } from "./newNodes";
import { sizeWays } from "./nodeSizes";
import { gathered, shownLeaves } from "./nodeTree";
import { drawnPath, logoRefOfPicture } from "./pictures";
import { layoutShowing, partOnBoard, saidOf, seenLeaves, seenNode, seenOf, shownNode } from "./seenNodes";
import { EXIF, envOf } from "./testing/todaysFrame";
import { UNKNOWN_CAMERA, builtin, framed, openBoard, ownLogo, ownSticker, ownText, pictureAt, textAt } from "./testing/boardEdit";
import { crowded, inGroups } from "../render/testing/groupedDocs";

const bound = (more) => textAt("on", { text: "old words", x: 0.4, y: 0.4, bind: { content: "{camera_model}" }, ...more });
const wash = () => newWash({ mode: "solid", color: "#003300", opacity: 40, coverage: 1 }, { id: "wash" });
const group = (doc, ids, id = "pair") => gathered(doc, ids, createGroup({ id }));

/** An edit as the history reads it: laid out with the colours the app gives. */
const open = (options) => openBoard({ ...options, layOut: layOutColoured });
const layoutOf = ({ board, doc }) => board.layoutOf(doc);
const ctxOf = ({ board, env, doc }) => ({ ...board.contextOf(doc), env, layoutOf: board.layoutOf });
const idsOf = (nodes) => nodes.map(({ id }) => id);

// ── One node ─────────────────────────────────────────────────────────────────

describe("a node as it is seen", () => {
  it("is itself where the layout says nothing of it", () => {
    const edit = open().margins({ bottom: 0.3 }).add(ownSticker()).attach(textAt("on", { text: "Hi" })).attach(wash());
    const layout = layoutOf(edit);
    const [on, washed] = photoOf(edit.doc).children;
    expect(seenNode(edit.doc, "on", layout)).toBe(on);
    expect(seenNode(edit.doc, "wash", layout)).toBe(washed);
    expect(seenNode(edit.doc, "cat", layout)).toBe(edit.doc.artboards[0].children.find(({ id }) => id === "cat"));
  });

  it("has the words its photo gives a text, on the photo and on the artboard", () => {
    const edit = open().margins({ bottom: 0.3 }).attach(bound()).add(ownText({ bind: { content: "{camera_model}" } }));
    const layout = layoutOf(edit);
    const [on] = photoOf(edit.doc).children;
    expect(seenNode(edit.doc, "on", layout)).toEqual({ ...on, text: "Canon EOS R5" });
    expect(seenNode(edit.doc, "mine", layout).text).toBe("Canon EOS R5");
  });

  // Until the photo's EXIF is at hand it says the words another camera gave it; then what the
  // EXIF says, wherever it is read.
  it("has the words the layout has, before the photo's EXIF comes and after", () => {
    const edit = open().attach(bound({ text: "Leica Q3" }));
    const wordsNow = () => {
      const layout = layoutOf(edit);
      const ctx = ctxOf(edit);
      return [seenNode(edit.doc, "on", layout), seenLeaves(edit.doc, layout)[0], shownNode(edit.doc, "on", ctx)].map(({ text }) => text).concat(layout.texts.on, layOutColoured(edit.doc, edit.env).texts.on);
    };
    const { exif } = edit.env;
    edit.surroundings({ exif: {} });
    expect(new Set(wordsNow())).toEqual(new Set(["Leica Q3"]));
    edit.surroundings({ exif });
    expect(new Set(wordsNow())).toEqual(new Set(["Canon EOS R5"]));
    expect(photoOf(edit.doc).children[0].text).toBe("Leica Q3");
  });

  it("has the camera's logo, as large as that is, and the colours the app gives there", () => {
    const edit = open({ exif: EXIF["Sony α7C II"] }).margins({ bottom: 0.3 }).fill({ kind: "solid", color: "#101010" }).add(ownLogo(), ownText());
    const stored = edit.doc.artboards[0].children.find(({ id }) => id === "cam");
    const layout = layoutOf(edit);
    const seen = seenNode(edit.doc, "cam", layout);
    expect(seen).toMatchObject({ natural: layout.logos.cam.natural, height: layout.logos.cam.height, tint: layout.colors.cam.tint, src: layout.colors.cam.src });
    expect(seen.src).not.toBe(layout.logos.cam.src);
    expect(seen).toMatchObject({ place: stored.place, source: stored.source, pixels: stored.pixels });
    expect(seenNode(edit.doc, "mine", layout).fillColor).toBe(layout.colors.mine.fillColor);
    expect(layout.colors.mine.fillColor).not.toBe("#1a1a1a");
  });

  it("is a template's element by its id, deleted and detached ones none", () => {
    const edit = framed("bar-id");
    const layout = edit.board.layoutOf(edit.doc);
    const model = seenNode(edit.doc, "frame/model", layout);
    expect(model).toMatchObject({ id: "frame/model", element: "model", type: "text", text: "Canon EOS R5" });
    expect(model).toBe(layout.resolved.frame.find(({ id }) => id === "frame/model"));

    edit.run((doc) => patchOverride(doc, "model", { visible: false }));
    expect(seenNode(edit.doc, "frame/model", edit.board.layoutOf(edit.doc))).toMatchObject({ element: "model", visible: false });
    edit.run((doc) => setHidden(doc, "model", true));
    expect(seenNode(edit.doc, "frame/model", edit.board.layoutOf(edit.doc))).toBeNull();
    edit.run((doc) => setHidden(setNodeFields(doc, "frame", { detached: ["model"] }), "model", false));
    expect(seenNode(edit.doc, "frame/model", edit.board.layoutOf(edit.doc))).toBeNull();
  });

  it("is seen hidden too, and in a group", () => {
    const edit = open().margins({ bottom: 0.3 }).attach(bound()).attach(wash()).add(ownText({ bind: { content: "{camera_model}" } }), ownSticker());
    edit.run((doc) => setShown(group(group(doc, ["on", "wash"], "over"), ["mine", "cat"], "under"), ["over", "under"], false));
    const layout = layoutOf(edit);
    expect(["on", "wash", "mine", "cat"].map((id) => seenNode(edit.doc, id, layout)?.id)).toEqual(["on", "wash", "mine", "cat"]);
    expect(["on", "mine"].map((id) => seenNode(edit.doc, id, layout).text)).toEqual(["Canon EOS R5", "Canon EOS R5"]);
  });

  it("is none of the artboard, the photo, a group, a template, a logo this camera has none of, or nothing", () => {
    const edit = framed("bar-id", { exif: UNKNOWN_CAMERA }).add(ownText(), ownSticker(), ownLogo());
    edit.run((doc) => group(doc, ["mine", "cat"]));
    const layout = edit.board.layoutOf(edit.doc);
    expect(layout.logos.cam).toBeNull();
    for (const id of [edit.doc.artboards[0].id, photoOf(edit.doc).id, "pair", "frame", "cam", "frame/none", "none"]) expect(seenNode(edit.doc, id, layout), id).toBeNull();
  });

  describe("is the same object for as long as it says the same", () => {
    const ids = ["on", "cam", "mine", "frame/model", "frame/logo"];
    const opened = () => open().template(builtin("bar-id")).fill({ kind: "solid", color: "#101010" })
      .attach(bound()).add(ownLogo(), ownText({ bind: { content: "{camera_model}" } }), ownSticker());
    const seenIn = (edit, doc) => ids.map((id) => seenNode(doc, id, edit.board.layoutOf(doc)));
    const areTheSame = (now, before) => now.map((node, i) => node === before[i]);

    it("in a layout made anew, where something else is changed", () => {
      const edit = opened();
      const before = seenIn(edit, edit.doc);
      for (const change of [
        (doc) => setNodeFields(doc, "cat", { opacity: 50 }),
        (doc) => patchBoard(doc, { fill: { kind: "solid", color: "#101011" } }),
        (doc) => patchOverride(doc, "lens", { fontSize: 12 }),
      ]) {
        const { doc } = edit;
        edit.run(change);
        expect(edit.board.layoutOf(edit.doc)).not.toBe(edit.board.layoutOf(doc));
        const now = seenIn(edit, edit.doc);
        expect(now).toEqual(before);
        expect(areTheSame(now, before)).toEqual(ids.map(() => true));
        const drawn = new Map(seenLeaves(edit.doc, layoutOf(edit)).map((node) => [node.id, node]));
        expect(areTheSame(ids.map((id) => drawn.get(id)), before)).toEqual(ids.map(() => true));
      }
      // Other margins put a template's elements elsewhere: only the user's own say the same.
      edit.margins({ bottom: 0.31 });
      const now = seenIn(edit, edit.doc);
      expect(now.slice(0, 3)).toEqual(before.slice(0, 3));
      expect(areTheSame(now, before)).toEqual([true, true, true, false, false]);
    });

    it("in one layout, with one that says something else read in between", () => {
      const edit = opened();
      const { doc } = edit;
      const before = seenIn(edit, doc);
      edit.fill({ kind: "solid", color: "#f4f4f4" });
      const onLight = seenIn(edit, edit.doc);
      expect(areTheSame(onLight, before)).toEqual([true, false, false, false, false]);
      // What a layout made anew has is held against what was read last.
      for (const [was, seen] of [[edit.doc, onLight], [doc, before]]) {
        expect(areTheSame(seenIn(edit, was), seen)).toEqual(ids.map(() => true));
        edit.set(setNodeFields(was, "cat", { opacity: 50 }));
        expect(areTheSame(seenIn(edit, edit.doc), seen)).toEqual(ids.map(() => true));
      }
    });

    // Each step of the history has its document, and that its layout, for longer than the last
    // few that are kept beside.
    it("in the next document, once its own is come back to after more others than there are layouts kept", () => {
      const edit = opened();
      const { doc } = edit;
      const before = seenIn(edit, doc);
      for (let i = 0; i <= KEPT; i += 1) {
        edit.fill({ kind: "solid", color: `#f4f4f${i}` });
        expect(areTheSame(seenIn(edit, edit.doc).slice(1), before.slice(1)), `${i}`).not.toContain(true);
      }
      expect(areTheSame(seenIn(edit, doc), before)).toEqual(ids.map(() => true));
      edit.set(setNodeFields(doc, "cat", { opacity: 50 }));
      expect(areTheSame(seenIn(edit, edit.doc), before)).toEqual(ids.map(() => true));
    });

    it("also where the element of the layout was in hand first, which is itself", () => {
      const edit = opened();
      const before = seenNode(edit.doc, "frame/model", layoutOf(edit));
      edit.fill({ kind: "solid", color: "#101011" });
      const part = layoutOf(edit).resolved.frame.find(({ id }) => id === "frame/model");
      expect(part).not.toBe(before);
      expect(seenOf(part, layoutOf(edit))).toBe(part);
      expect(seenNode(edit.doc, "frame/model", layoutOf(edit))).toBe(before);
    });

    it("and another where it says something else", () => {
      const edit = opened();
      const before = seenIn(edit, edit.doc);
      edit.data({ exif: { s1: EXIF["Sony α7C II"] } });
      const now = seenIn(edit, edit.doc);
      expect(now.map(({ type, text, src }) => (type === "text" ? text : src.slice(0, 14)))).toEqual(["α7C II", "data:logo,sony", "α7C II", "α7C II", "data:logo,sony"]);
      expect(areTheSame(now, before)).toEqual(ids.map(() => false));
    });
  });

  it("writes nothing in the document or the layout", () => {
    const edit = framed("bar-id").add(ownLogo());
    const layout = deepFreeze(layOutColoured(edit.doc, envOf(EXIF["Canon R5"])));
    expect(() => seenLeaves(edit.doc, layout).forEach((node) => seenOf(node, layout))).not.toThrow();
  });
});

// ── All that is drawn ────────────────────────────────────────────────────────

// What of a node there is to see: which it is, its words, its colours, its logo and the picture
// it is drawn of.
const looksOf = (node, blobs) => ({
  id: node.id, type: node.type, text: node.text, fillColor: node.fillColor, shadowColor: node.shadowColor, color: node.color, gradient: node.gradient,
  ...(node.type === "image" ? { logoRef: logoRefOfPicture(node), picture: node.src ?? drawnPath(node, blobs), natural: node.natural } : null),
});

// Held to the plan of the saved file, which reads the document by itself: what it draws, in that
// order, each with what the layout has of it (its words, the camera's logo, the app's colours).
// What the user moved wholly off the artboard is in no file, and there to be seen all the same.
// (Of what is on the photo that is told by a text's width: given no measure of one, the plan
// leaves none out.)
function heldToTheSave({ doc, s1, exif, blobs }) {
  const env = corpusEnv(exif);
  const layout = createBoardLayout({ s1, blobs, env: () => env }).layoutOf(doc);
  const plan = planDocument(doc, layout, { kind: "export", native: true }, {
    sources: { [photoOf(doc).source.sid]: { ...s1, downsampled: false } }, blobs, pictureSize: env.pictureSize,
  });
  const looksLaidOut = ({ id, node }) => {
    const [text, logo] = [layout.texts[id], layout.logos[id]];
    return looksOf({ ...node, ...(text === undefined ? null : { text }), ...(logo ? { src: logo.src, natural: logo.natural } : null), ...layout.colors?.[id] }, blobs);
  };
  const seen = seenLeaves(doc, layout);
  const isOff = (node) => !node.element && isLayer(node) && isOffBoard(layout, node.id);
  const [off, inFile] = [true, false].map((are) => seen.filter((node) => isOff(node) === are).map((node) => looksOf(node, blobs)));
  expect(inFile).toEqual(drawnNodes(plan).map(looksLaidOut));
  expect(off).toEqual(shownLeaves(boardOf(doc).children).filter(isOff).map((node) => looksLaidOut({ id: node.id, node })));
  return seen.length;
}

describe("what is drawn of a document", () => {
  const groups = corpusGroups();
  it.each(Object.keys(groups))("is what the tools' layers are of, in their order: %s", (name) => {
    for (const entry of groups[name]()) heldToTheSave(entry);
  });

  it("is that of what is in groups, on both sides", () => {
    for (const entry of groups["layers/frame"]()) {
      const doc = crowded(entry.doc);
      const drawn = heldToTheSave({ ...entry, doc });
      expect(heldToTheSave({ ...entry, doc: inGroups(doc) })).toBe(drawn);
    }
  });

  it("has what a template has on the photo under what is attached to it, and what is on the artboard over it", () => {
    const drawnOf = (id) => {
      const edit = framed(id).attach(wash()).attach(textAt("on", { text: "On" })).add(ownText());
      const layout = edit.board.layoutOf(edit.doc);
      return { parts: idsOf(layout.resolved.frame), drawn: idsOf(seenLeaves(edit.doc, layout)) };
    };
    const over = drawnOf("overlay-exif");
    expect(over.parts).toContain("frame/scrim");
    expect(over.drawn).toEqual([...over.parts, "wash", "on", "mine"]);
    const around = drawnOf("bar-id");
    expect(around.drawn).toEqual(["wash", "on", ...around.parts, "mine"]);
  });

  it("is without what is hidden, and what a group or a template that is has", () => {
    const edit = framed("bar-id").attach(wash()).attach(textAt("on", { text: "On" })).add(ownText(), ownSticker());
    const drawn = () => idsOf(seenLeaves(edit.doc, edit.board.layoutOf(edit.doc)));
    const parts = idsOf(edit.board.layoutOf(edit.doc).resolved.frame);
    expect(drawn()).toEqual(["wash", "on", ...parts, "mine", "cat"]);
    edit.run((doc) => setShown(doc, ["on", "cat", parts[0]], false));
    expect(drawn()).toEqual(["wash", ...parts.slice(1), "mine"]);
    edit.run((doc) => setShown(group(doc, ["mine", "cat"]), ["pair", frameOf(doc).id], false));
    expect(drawn()).toEqual(["wash"]);
  });

  it("is in the order there is, once that is another", () => {
    const edit = openBoard().margins({ bottom: 0.3 }).attach(textAt("a", { text: "A" })).attach(textAt("b", { text: "B" })).add(ownText({ id: "f" }));
    edit.run((doc) => reorderChildren(doc, photoOf(doc).id, ["b", "a"]));
    expect(idsOf(seenLeaves(edit.doc, layoutOf(edit)))).toEqual(["b", "a", "f"]);
  });

  it("is without a logo this photo's camera has none of", () => {
    const edit = framed("bar-id", { exif: UNKNOWN_CAMERA }).add(ownLogo(), pictureAt("dot", { src: "data:dot", natural: { w: 10, h: 10 } }, { x: 0.5, y: 1.05, scale: 0.02 }));
    const drawn = idsOf(seenLeaves(edit.doc, edit.board.layoutOf(edit.doc)));
    expect(drawn).toContain("dot");
    expect(drawn).not.toContain("cam");
    expect(drawn).not.toContain("frame/logo");
  });
});

// ── As a panel shows it ──────────────────────────────────────────────────────

describe("a node as a panel shows it", () => {
  const CROP = { cx: 0.5, cy: 0.5, w: 0.6, h: 0.6 };
  const PAD = { top: 0.1, right: 0.2, bottom: 0.1, left: 0.2 };
  // 6000 × 4000, cropped to 3600 × 2400, with these margins 3600 + 0.4 × 2400 = 4560 px wide.
  const K = 6000 / 4560;
  const text = (more) => textAt("t", { text: "Tokyo", fontSize: 100, strokeWidth: 2, shadowX: 3, shadowY: 4, shadowBlur: 8, glowBlur: 24, tracking: 0.05, opacity: 90, ...more });
  const sticker = () => pictureAt("s", { src: "data:dot", natural: { w: 90, h: 30 } }, { x: 0.4, y: 0.6, scale: 0.2, outlineWidth: 6, shadowX: 1, shadowY: 8, shadowBlur: 20, glowBlur: 30 });
  const attached = (geometry) => {
    const edit = openBoard();
    if (geometry) edit.geometry({ ...photoOf(edit.doc).geometry, ...geometry });
    return edit.attach(text()).attach(sticker()).attach(wash());
  };
  const shownIn = (edit, id) => shownNode(edit.doc, id, ctxOf(edit));
  const storedIn = (edit, id) => photoOf(edit.doc).children.find((node) => node.id === id);

  it("is on a photo alone as it is stored, a picture by its width, and says which side it is on", () => {
    const edit = attached();
    const { scale, ...node } = storedIn(edit, "s");
    expect(shownIn(edit, "t")).toEqual({ ...storedIn(edit, "t"), side: "photo" });
    expect(shownIn(edit, "s")).toEqual({ ...node, width: scale, side: "photo" });
    expect(shownIn(edit, "w")).toBeNull();
    expect(shownIn(edit, "wash")).toEqual({ ...storedIn(edit, "wash"), side: "photo" });
  });

  it("has every size against the output: a margin and a crop rescale them together, and nothing that is none", () => {
    const edit = attached({ crop: CROP }).margins(PAD);
    for (const [id, type] of [["t", "text"], ["s", "image"]]) {
      const [node, shown] = [storedIn(edit, id), shownIn(edit, id)];
      for (const field of LAYER_SIZE_FIELDS[type]) expect(shown[field], field).toBeCloseTo(node[field] * K, 9);
      expect(shown.opacity).toBe(node.opacity);
    }
    expect(shownIn(edit, "s").width).toBeCloseTo(0.2 * K, 9);
    expect(shownIn(edit, "s").outlineWidth).toBe(6);
    expect(shownIn(edit, "t").tracking).toBe(0.05);
    expect(shownIn(edit, "wash")).toEqual({ ...storedIn(edit, "wash"), side: "photo" });
  });

  it("without margins is against the crop, and panned or turned over it is the same", () => {
    const half = { cx: 0.25, cy: 0.5, w: 0.5, h: 1 };
    for (const geometry of [{ crop: half }, { crop: { ...half, cx: 0.6 } }, { crop: half, orient: { q: 2, flop: false } }]) {
      const edit = openBoard();
      edit.geometry({ ...photoOf(edit.doc).geometry, ...geometry }).attach(text());
      expect(shownIn(edit, "t").fontSize).toBeCloseTo(200, 9);
      expect(shownIn(edit, "t").glowBlur).toBeCloseTo(48, 9);
    }
  });

  it("has the glow it is drawn with where it says nothing of one, but on a photo alone", () => {
    for (const [edit, glow] of [[attached({ crop: CROP }).margins(PAD), 24 * K], [attached(), undefined]]) {
      edit.run((doc) => setNodeFields(setNodeFields(doc, "t", { glowBlur: undefined, shadowBlur: undefined }), "s", { scale: undefined }));
      expect(shownIn(edit, "t").glowBlur).toEqual(glow && expect.closeTo(glow, 9));
      expect(shownIn(edit, "t").shadowBlur).toBe(glow && 0);
      expect(shownIn(edit, "s").width).toBeCloseTo(glow ? 0.4 * K : 0.4, 9);
    }
  });

  it("is as large as its box is of the artboard, on it, and a template's element so too", () => {
    const edit = framed("bar-full").add(ownText({ fontSize: 40 }), ownSticker());
    const { boxes, size, resolved } = layoutOf(edit);
    const wide = (id) => Math.hypot(boxes[id].matrix[0], boxes[id].matrix[3]) / size.w;
    for (const id of ["cat", "frame/logo"]) {
      expect(shownIn(edit, id).width, id).toBeCloseTo(wide(id), 12);
      expect(shownIn(edit, id)).not.toHaveProperty("height");
      expect(shownIn(edit, id).side).toBe("board");
    }
    const part = resolved.frame.find(({ id }) => id === "frame/model");
    expect(shownIn(edit, "frame/model").fontSize).toBeCloseTo(part.fontSize / size.w, 9);
    // 40 of the photo's width, as it was put there; that is 1.5 R.
    expect(shownIn(edit, "mine").fontSize).toBeCloseTo((40 * 1.5) / size.w, 9);
  });

  it("is a whole number where it is one but for its last digits", () => {
    const edit = framed("bar-full").add(ownText());
    const { size } = layoutOf(edit);
    for (let n = 1; n <= 60; n += 1) {
      edit.set(setNodeFields(edit.doc, "mine", { fontSize: (n / 3) * size.w * 3, rotation: n + 1e-13 }));
      expect(shownIn(edit, "mine")).toMatchObject({ fontSize: n, rotation: n });
    }
    const cut = attached({ crop: CROP }).margins(PAD).add(ownText());
    const ways = sizeWays(ctxOf(cut));
    for (let n = 1; n <= 60; n += 1) {
      const fields = { t: { fontSize: ways.attached.stored(n) }, mine: { fontSize: ways.placed.stored(n) }, s: { scale: ways.attached.stored(n) } };
      cut.set(Object.entries(fields).reduce((doc, [id, sizes]) => setNodeFields(doc, id, sizes), cut.doc));
      expect([shownIn(cut, "t").fontSize, shownIn(cut, "mine").fontSize, shownIn(cut, "s").width]).toEqual([n, n, n]);
    }
  });

  it("is that of one that is hidden too, by whatever hides it, and null of what is none", () => {
    const edit = framed("bar-full").attach(text()).add(ownText(), ownSticker()).run((doc) => group(doc, ["mine"], "g"));
    const ids = ["t", "mine", "cat", "frame/model", "frame/logo"];
    const before = ids.map((id) => shownIn(edit, id));
    edit.run((doc) => setShown(doc, ["t", "g", "cat", "frame"], false));
    ids.forEach((id, i) => expect({ ...shownIn(edit, id), visible: true }, id).toEqual({ ...before[i], visible: true }));
    for (const id of ["g", "frame", photoOf(edit.doc).id, edit.doc.artboards[0].id, "none", "frame/none"]) expect(shownIn(edit, id), id).toBeNull();
    edit.run((doc) => setHidden(doc, "model", true));
    expect(shownIn(edit, "frame/model")).toBeNull();
  });
});

// The artboard goes round no camera that is hidden, and the lines in its margins would be
// somewhere else.
describe("an element of a camera's template that is hidden", () => {
  const shown = () => framed("camera-screen");
  const hidden = () => shown().run((doc) => setShown(doc, ["frame"], false));

  it("is read in the layout there is once it is shown, laid out once", () => {
    const [on, off] = [shown(), hidden()];
    expect(layoutShowing(on.doc, "frame/model", ctxOf(on))).toBe(layoutOf(on));
    expect(layoutOf(off).size).not.toEqual(layoutOf(on).size);
    const layout = layoutShowing(off.doc, "frame/model", ctxOf(off));
    expect(layout.size).toEqual(layoutOf(on).size);
    const { layouts } = off;
    expect(layoutShowing(off.doc, "frame/lens", ctxOf(off))).toBe(layout);
    expect(off.layouts).toBe(layouts);
    // Nothing else is: not the user's own, nor of a template with no camera.
    expect(layoutShowing(off.doc, "mine", ctxOf(off))).toBe(layoutOf(off));
    const bar = framed("bar-full").run((doc) => setShown(doc, ["frame"], false));
    expect(layoutShowing(bar.doc, "frame/model", ctxOf(bar))).toBe(layoutOf(bar));
  });

  // It is laid out for the artboard there is without the camera, and shown against the one with it.
  it("has a glow 24 wide where it says nothing of one, and its own where it does", () => {
    const edit = hidden();
    expect(frameOf(edit.doc).overrides.model?.glowBlur).toBe(undefined);
    expect(shownNode(edit.doc, "frame/model", ctxOf(edit)).glowBlur).toBe(24);
    edit.run((doc) => patchOverride(doc, "model", { glowBlur: 40 }));
    expect(shownNode(edit.doc, "frame/model", ctxOf(edit)).glowBlur).toBeCloseTo(40 / layoutOf(edit).size.w, 9);
  });
});

describe("an element as it is on the artboard", () => {
  it("is itself in a margin, and on the photo has its place there and its sizes in R", () => {
    const [bar, over] = [framed("bar-full"), framed("overlay-exif")];
    const model = seenNode(bar.doc, "frame/model", layoutOf(bar));
    expect(partOnBoard(bar.doc, "frame/model", ctxOf(bar))).toBe(model);
    const seen = seenNode(over.doc, "frame/exif", layoutOf(over));
    const part = partOnBoard(over.doc, "frame/exif", ctxOf(over));
    expect([seen.place, !!seen.anchor, part.element]).toEqual([undefined, true, "exif"]);
    expect(part.place).toMatchObject({ of: "parent" });
    expect(part.fontSize).toBeCloseTo(seen.fontSize * layoutOf(over).photo.unit, 9);
    expect(part.text).toBe(seen.text);
    // Its place is where it is seen.
    const { boxes: { "frame/exif": { matrix } }, size } = layoutOf(over);
    const [x, y] = affine.apply(matrix, [0.5, 0.5]);
    const [a, b, , c, d] = matrix;
    const centre = placedCentre(part, { w: Math.hypot(a, c), h: Math.hypot(b, d) }, { x: 0, y: 0, ...size });
    expect(centre).toEqual({ x: expect.closeTo(x, 9), y: expect.closeTo(y, 9) });
  });

  it("is in the colours it is seen in, a wash with no place, and none of what is no element", () => {
    const given = { fillColor: "#f4f4f4", shadowColor: "#0b0b0b" };
    const layOut = (doc, env) => {
      const layout = resolveArtboard(doc, env);
      const { frame } = layout.resolved;
      return frame ? { ...layout, resolved: { frame: frame.map((part) => (part.element === "exif" ? { ...part, ...given } : part)) } } : layout;
    };
    const edit = framed("overlay-exif", { layOut }).add(ownText());
    expect(partOnBoard(edit.doc, "frame/exif", ctxOf(edit))).toMatchObject(given);
    expect(partOnBoard(edit.doc, "frame/scrim", ctxOf(edit))).toBe(seenNode(edit.doc, "frame/scrim", layoutOf(edit)));
    for (const id of ["mine", "frame", "frame/none", "none"]) expect(partOnBoard(edit.doc, id, ctxOf(edit)), id).toBeNull();
  });
});

describe("what a node says", () => {
  it("is how it looks: not whether it is shown, locked, whose its colour is, nor what only a photo has", () => {
    const edit = openBoard().margins({ bottom: 0.3 }).attach(bound()).attach(wash()).add(ownSticker());
    const [on, washed] = photoOf(edit.doc).children;
    expect(Object.keys(on)).toEqual(expect.arrayContaining(["visible", "locked", "blend"]));
    const said = saidOf(on);
    for (const field of ["visible", "locked", "blend", "autoColor"]) expect(said).not.toHaveProperty(field);
    expect(said.bind).toEqual({ content: "{camera_model}" });
    expect(said).toMatchObject({ id: "on", text: on.text, anchor: on.anchor });
    expect(["shape", "rotation"].filter((field) => field in saidOf(washed))).toEqual([]);
    const cat = saidOf(edit.doc.artboards[0].children.find(({ id }) => id === "cat"));
    expect(cat).toMatchObject({ source: { kind: "blob" }, natural: { w: 900, h: 300 } });
    for (const field of ["geometry", "adjustments", "masks", "fit", "process", "style"]) expect(cat).not.toHaveProperty(field);
  });
});
