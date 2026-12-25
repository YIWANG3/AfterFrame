import { describe, expect, it } from "vitest";
import { createGroup, deepFreeze } from "../../../../shared/editDocument.mjs";
import { corpusEnv, corpusGroups } from "../render/testing/saveCorpus";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../textState";
import { layOutColoured } from "./boardLayout";
import { patchBoard, photoOf, setNodeFields } from "./commands";
import { frameOf, patchOverride, setHidden } from "./frameCommands";
import { setShown } from "./layerCommands";
import { gathered } from "./nodeTree";
import { logoRefOfPicture, pictureToLegacy } from "./pictures";
import { seenLeaves, seenNode, seenOf } from "./seenNodes";
import { EXIF, envOf } from "./testing/todaysFrame";
import { UNKNOWN_CAMERA, builtin, framed, openBoard, ownLogo, ownSticker, ownText } from "./testing/boardEdit";
import { crowded, inGroups } from "../render/testing/groupedDocs";
import { createTransition } from "./transition";

const bound = (more) => createDefaultLayer({ id: "on", text: "old words", x: 0.4, y: 0.4, tokenSource: { content: "{camera_model}" }, ...more });
const wash = () => createOverlayLayer({ id: "wash", mode: "solid", color: "#003300", opacity: 40, coverage: 1 });
const group = (doc, ids, id = "pair") => gathered(doc, ids, createGroup({ id }));

/** An edit as the history reads it: laid out with the colours the app gives. */
const open = (options) => openBoard({ ...options, layOut: layOutColoured });
const layoutOf = ({ board, doc }) => board.layoutOf(doc);
const idsOf = (nodes) => nodes.map(({ id }) => id);

// ── One node ─────────────────────────────────────────────────────────────────

describe("a node as it is seen", () => {
  it("is itself where the layout says nothing of it", () => {
    const edit = open().margins({ bottom: 0.3 }).add(ownSticker()).attach(createDefaultLayer({ id: "on", text: "Hi" })).attach(wash());
    const layout = layoutOf(edit);
    const [on, washed] = photoOf(edit.doc).children;
    expect(seenNode(edit.doc, "on", layout)).toBe(on);
    expect(seenNode(edit.doc, "wash", layout)).toBe(washed);
    expect(seenNode(edit.doc, "cat", layout)).toBe(edit.doc.artboards[0].children.find(({ id }) => id === "cat"));
  });

  it("has the words its photo gives a text, on the photo and on the artboard", () => {
    const edit = open().margins({ bottom: 0.3 }).attach(bound()).add(ownText({ tokenSource: { content: "{camera_model}" } }));
    const layout = layoutOf(edit);
    const [on] = photoOf(edit.doc).children;
    expect(seenNode(edit.doc, "on", layout)).toEqual({ ...on, text: "Canon EOS R5" });
    expect(seenNode(edit.doc, "mine", layout).text).toBe("Canon EOS R5");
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
    const edit = open().margins({ bottom: 0.3 }).attach(bound()).attach(wash()).add(ownText({ tokenSource: { content: "{camera_model}" } }), ownSticker());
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
      .attach(bound()).add(ownLogo(), ownText({ tokenSource: { content: "{camera_model}" } }), ownSticker());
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

const OLD_TYPE = { text: "text", image: "sticker", shape: "overlay" };

// What a layer of the old reader and a node say alike: which it is, its words, its colours,
// its logo and the picture it is drawn of.
const ofLayer = ({ id, type, text, fillColor, shadowColor, logoRef, stickerPath, naturalWidth, naturalHeight, color, gradient }) => ({
  id, type, text, fillColor, shadowColor, logoRef, stickerPath, color, gradient,
  ...(type === "sticker" ? { natural: { w: naturalWidth, h: naturalHeight } } : null),
});
const ofNode = (blobs) => (node) => ({
  id: node.id, type: OLD_TYPE[node.type], text: node.text, fillColor: node.fillColor, shadowColor: node.shadowColor, color: node.color, gradient: node.gradient,
  ...(node.type === "image" ? {
    logoRef: logoRefOfPicture(node) ?? undefined, stickerPath: node.src ?? pictureToLegacy(node, blobs).stickerPath, natural: node.natural,
  } : null),
});

function heldToTheOldReader({ doc, s1, exif, blobs }) {
  const transition = createTransition({ s1, blobs, env: () => corpusEnv(exif) });
  const seen = seenLeaves(doc, transition.layoutOf(doc));
  expect(seen.map(ofNode(blobs))).toEqual(transition.layers(doc).map(ofLayer));
  return seen.length;
}

describe("what is drawn of a document", () => {
  const groups = corpusGroups();
  it.each(Object.keys(groups))("is what the tools' layers are of, in their order: %s", (name) => {
    for (const entry of groups[name]()) heldToTheOldReader(entry);
  });

  it("is that of what is in groups, on both sides", () => {
    for (const entry of groups["layers/frame"]()) {
      const doc = crowded(entry.doc);
      const drawn = heldToTheOldReader({ ...entry, doc });
      expect(heldToTheOldReader({ ...entry, doc: inGroups(doc) })).toBe(drawn);
    }
  });

  it("has what a template has on the photo under what is attached to it, and what is on the artboard over it", () => {
    const drawnOf = (id) => {
      const edit = framed(id).attach(wash()).attach(createDefaultLayer({ id: "on" })).add(ownText());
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
    const edit = framed("bar-id").attach(wash()).attach(createDefaultLayer({ id: "on" })).add(ownText(), ownSticker());
    const drawn = () => idsOf(seenLeaves(edit.doc, edit.board.layoutOf(edit.doc)));
    const parts = idsOf(edit.board.layoutOf(edit.doc).resolved.frame);
    expect(drawn()).toEqual(["wash", "on", ...parts, "mine", "cat"]);
    edit.run((doc) => setShown(doc, ["on", "cat", parts[0]], false));
    expect(drawn()).toEqual(["wash", ...parts.slice(1), "mine"]);
    edit.run((doc) => setShown(group(doc, ["mine", "cat"]), ["pair", frameOf(doc).id], false));
    expect(drawn()).toEqual(["wash"]);
  });

  it("is without a logo this photo's camera has none of", () => {
    const edit = framed("bar-id", { exif: UNKNOWN_CAMERA }).add(ownLogo(), createStickerLayer({ stickerPath: "data:dot", naturalWidth: 10, naturalHeight: 10 }, { id: "dot", x: 0.5, y: 1.05, scale: 0.02 }));
    const drawn = idsOf(seenLeaves(edit.doc, edit.board.layoutOf(edit.doc)));
    expect(drawn).toContain("dot");
    expect(drawn).not.toContain("cam");
    expect(drawn).not.toContain("frame/logo");
  });
});
