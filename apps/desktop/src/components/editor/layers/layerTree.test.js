import { describe, expect, it } from "vitest";
import { deepFreeze } from "../../../../shared/editDocument.mjs";
import { BASE_STATE } from "../state/editorStateModel";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../textState";
import { boardOf, photoOf, setNodeFields } from "../doc/commands";
import { componentFromBuiltin } from "../doc/components";
import { createEditHistory } from "../doc/editHistory";
import { patchOverride, setHidden } from "../doc/frameCommands";
import { renameNode, setLocked, setShown } from "../doc/layerCommands";
import { EXIF, envOf } from "../doc/testing/todaysFrame";
import en from "../../../i18n/locales/en/editor.json";
import zh from "../../../i18n/locales/zh-CN/editor.json";
import { FRAME_TEMPLATES } from "../frameTemplates";
import { mockupById } from "../mockups";
import { templateName } from "./layerLabels";
import { dropOf, layerTreeOf, lockedIds, selectableIds } from "./layerTree";

const ENV = { ...envOf(EXIF["Canon R5"]), version: 1 };
const text = (id, more) => createDefaultLayer({ id, text: id, x: 0.5, y: 0.5, fontSize: 40, ...more });
const sticker = (id, label = null) => createStickerLayer(
  { stickerPath: `data:image/png;base64,${id}`, naturalWidth: 900, naturalHeight: 300, sourceLabel: label },
  { id, x: 0.3, y: 0.4, scale: 0.1 },
);

// A photo in `template`, with `a` behind the subject and `s`, `b` attached to it, and
// `own`, `mine` the user's on the artboard: a history, as the editor has one.
function opened({ template = "bar-full" } = {}) {
  let view = { zoom: 1 };
  const h = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => ENV });
  h.setPhoto({ s1: { w: 6000, h: 4000 }, source: { assetId: 1, path: "/a.jpg" } });
  h.setBaseline(BASE_STATE);
  h.record(BASE_STATE);
  if (template) h.applyTemplate(componentFromBuiltin({ id: template }), { exif: EXIF["Canon R5"] });
  h.commitLayers([...h.layers, text("a", { zPosition: 0.4 }), sticker("s", "cat"), text("b", { text: "two\nlines" })]);
  h.commitLayers([...h.layers, text("own", { y: 1.08 }), text("mine", { x: 0.3, y: 1.08 })], { onBoard: ["own", "mine"] });
  return h;
}
// The document of a history and its layout, with `change` made of it.
function laidOut(h, change = (doc) => doc) {
  const doc = deepFreeze(change(h.live.doc));
  return [doc, h.layoutOf(doc)];
}
const ids = (rows) => rows.map(({ id }) => id);
const rowOf = (rows, id) => rows.find((row) => row.id === id);

describe("layerTreeOf", () => {
  it("lists the artboard, what is on it the last drawn first, and last the photo with what is attached to it", () => {
    const rows = layerTreeOf(...laidOut(opened()));
    expect(rows.map(({ id, depth, parentId }) => [id, depth, parentId])).toEqual([
      ["artboard", 0, null],
      ["mine", 1, "artboard"], ["own", 1, "artboard"], ["frame", 1, "artboard"], ["photo", 1, "artboard"],
      ["b", 2, "photo"], ["s", 2, "photo"], ["a", 2, "photo"],
    ]);
    expect(rows.map(({ kind }) => kind)).toEqual(["artboard", "text", "text", "instance", "image", "text", "image", "text"]);
  });

  it("a template's instance is closed; open, its elements are under it, in the template's order, the deleted ones not there", () => {
    const h = opened();
    const [doc, layout] = laidOut(h, (live) => setHidden(live, "lens", true));
    const closed = rowOf(layerTreeOf(doc, layout), "frame");
    expect([closed.hasChildren, closed.expanded]).toEqual([true, false]);

    const rows = layerTreeOf(doc, layout, { expanded: new Set(["frame"]) });
    const elements = rows.filter(({ parentId }) => parentId === "frame");
    expect(ids(elements)).toEqual(ids(layout.resolved.frame));
    expect(ids(elements)).not.toContain("frame/lens");
    expect(ids(elements)).toContain("frame/model");
    expect(elements.every(({ kind, depth, draggable }) => kind === "element" && depth === 2 && !draggable)).toBe(true);
    expect(rows.indexOf(rowOf(rows, "frame")) + 1).toBe(rows.indexOf(elements[0]));
    expect(rowOf(rows, "frame").expanded).toBe(true);
  });

  it("can drag what is attached to the photo, what is on the artboard and the instance; not the photo, the artboard or an element", () => {
    const rows = layerTreeOf(...laidOut(opened()), { expanded: new Set(["frame"]) });
    const draggable = new Set(ids(rows.filter(({ draggable: can }) => can)));
    expect(draggable).toEqual(new Set(["mine", "own", "frame", "b", "s", "a"]));
  });

  it("lists hidden and locked ones, as they are: of a node its own, of an element its override", () => {
    const h = opened();
    const [doc, layout] = laidOut(h, (live) => {
      let out = setShown(live, ["b", "own", "frame/model"], false);
      out = setLocked(out, ["s", "frame/logo"], true);
      return out;
    });
    const rows = layerTreeOf(doc, layout, { expanded: new Set(["frame"]) });
    const flags = (id) => [rowOf(rows, id).visible, rowOf(rows, id).locked];
    expect(flags("b")).toEqual([false, false]);
    expect(flags("own")).toEqual([false, false]);
    expect(flags("frame/model")).toEqual([false, false]);
    expect(flags("s")).toEqual([true, true]);
    expect(flags("frame/logo")).toEqual([true, true]);
    expect(flags("a")).toEqual([true, false]);
  });

  // Shown locked, as the canvas has them (lockedIds), but not by a lock of their own.
  it("says which elements are locked with their template: those of a locked instance", () => {
    const h = opened();
    const [doc, layout] = laidOut(h, (live) => setLocked(patchOverride(live, "lens", { locked: true }), ["frame"], true));
    const rows = layerTreeOf(doc, layout, { expanded: new Set(["frame"]) });
    const elements = rows.filter(({ kind }) => kind === "element");
    expect(elements.length).toBeGreaterThan(1);
    expect(elements.every(({ lockedBy }) => lockedBy === "frame")).toBe(true);
    expect(elements.filter(({ locked }) => locked).map(({ id }) => id)).toEqual(["frame/lens"]);
    expect(rows.filter(({ kind }) => kind !== "element").every(({ lockedBy }) => lockedBy === null)).toBe(true);
    const [free, freeLayout] = laidOut(h);
    expect(layerTreeOf(free, freeLayout, { expanded: new Set(["frame"]) }).every(({ lockedBy }) => lockedBy === null)).toBe(true);
  });

  it("an instance that is hidden keeps its elements, as they are of their own", () => {
    const h = opened();
    const [doc, layout] = laidOut(h, (live) => setShown(live, ["frame"], false));
    const rows = layerTreeOf(doc, layout, { expanded: new Set(["frame"]) });
    expect(rowOf(rows, "frame").visible).toBe(false);
    expect(rowOf(rows, "frame/model").visible).toBe(true);
  });

  it("calls a row by its name, else by what it shows, else by what it is", () => {
    const h = opened();
    const [doc, layout] = laidOut(h, (live) => renameNode(live, "mine", "Signature"));
    const rows = layerTreeOf(doc, layout, { expanded: new Set(["frame"]) });
    const label = (id) => rowOf(rows, id).label;
    expect([label("artboard"), label("photo")]).toEqual(["Artboard", "Photo"]);
    expect([label("a"), label("b"), label("s"), label("own"), label("mine")]).toEqual(["a", "two", "cat", "own", "Signature"]);
    expect(rowOf(rows, "mine").name).toBe("Signature");
    expect(rowOf(rows, "own").name).toBe(null);
    expect(label("frame")).toBe("Frame · 信息条 · 全信息");
    // An element by the words it is laid out with: the camera's name, for one.
    expect(label("frame/model")).toBe(layout.texts["frame/model"] ?? layout.resolved.frame.find(({ id }) => id === "frame/model").text);
    expect(label("frame/model")).toMatch(/\S/);
  });

  // Review N43: a text attached to the photo and bound to its data is called by the words
  // it is laid out with, the photo's EXIF's, as the stage, the tools and the file have it;
  // not by those it last stored.
  it("calls a text bound to the photo's data by the words it is laid out with", () => {
    const h = opened({ template: null });
    h.commitLayers([...h.layers, text("bound", { text: "Leica Q3", tokenSource: { content: "{camera_model}" } })]);
    const [doc, layout] = laidOut(h);
    expect(photoOf(doc).children.find(({ id }) => id === "bound")).toMatchObject({ text: "Leica Q3", bind: expect.anything() });
    expect(layout.texts.bound).toBe("Canon EOS R5");
    const row = rowOf(layerTreeOf(doc, layout), "bound");
    expect([row.label, row.auto]).toEqual(["Canon EOS R5", "Canon EOS R5"]);
  });

  it("says what a row is called without a name of its own: what a name cleared goes back to", () => {
    const h = opened();
    const named = (live) => ["mine", "a", "photo", "frame"].reduce((doc, id) => renameNode(doc, id, `my ${id}`), live);
    const [doc, layout] = laidOut(h, named);
    const rows = layerTreeOf(doc, layout, { expanded: new Set(["frame"]) });
    const [plain, plainLayout] = laidOut(h);
    const before = layerTreeOf(plain, plainLayout, { expanded: new Set(["frame"]) });
    for (const id of ["mine", "a", "photo", "frame"]) {
      expect(rowOf(rows, id).label).toBe(`my ${id}`);
      expect(rowOf(rows, id).auto).toBe(rowOf(before, id).label);
    }
    for (const row of before.filter(({ name }) => !name)) expect(row.auto).toBe(row.label);
    // A sticker's name is the library's for it: without it, a Sticker.
    expect([rowOf(before, "s").label, rowOf(before, "s").auto]).toEqual(["cat", "Sticker"]);
  });

  it("a text with nothing in it is Empty, a sticker without a name a Sticker, in the editor's words", () => {
    const h = opened();
    const [doc, layout] = laidOut(h, (live) => setNodeFields(setNodeFields(live, "b", { text: "  " }), "s", { name: null }));
    const t = (key) => `<${key}>`;
    const rows = layerTreeOf(doc, layout, { t });
    expect([rowOf(rows, "b").label, rowOf(rows, "s").label]).toEqual(["<layers.names.empty>", "<layers.names.sticker>"]);
    expect([rowOf(rows, "artboard").label, rowOf(rows, "photo").label]).toEqual(["<layers.artboard>", "<layers.photo>"]);
    expect(rowOf(rows, "frame").label).toBe("<layers.names.frame> · <border.templateNames.bar-full>");
  });

  // The editor's strings, as i18next gives them.
  const translated = (strings) => (key, options) => key.split(".").reduce((at, part) => at?.[part], strings) ?? options?.defaultValue ?? key;
  const CJK = /[\u3000-\u9fff]/;

  it("calls a built-in template by its name in the editor's language, a user's by the name it was given", () => {
    for (const template of ["bar-full", "camera-screen"]) {
      const [doc, layout] = laidOut(opened({ template }));
      const english = rowOf(layerTreeOf(doc, layout, { t: translated(en) }), "frame").label;
      expect(english).toMatch(/^Frame · /);
      expect(english).not.toMatch(CJK);
      expect(rowOf(layerTreeOf(doc, layout, { t: translated(zh) }), "frame").label).toContain(FRAME_TEMPLATES.find(({ id }) => id === template).name);
    }
    expect(templateName({ id: "user:1", name: "Mine", origin: "user" }, translated(en))).toBe("Mine");
    expect(templateName(null)).toBe(null);
  });

  it("has a name in both languages for every built-in template, the Chinese one the template's own", () => {
    for (const { id, name } of FRAME_TEMPLATES) {
      expect(en.border.templateNames[id], id).toMatch(/\S/);
      expect(en.border.templateNames[id], id).not.toMatch(CJK);
      expect(zh.border.templateNames[id], id).toBe(name);
    }
  });

  it("names the camera a template plays the photo back on", () => {
    const h = opened({ template: "camera-screen" });
    const [doc, layout] = laidOut(h);
    const { spec } = layout.mockups.frame;
    expect(rowOf(layerTreeOf(doc, layout), "frame").label).toBe(`Frame · 机模 · 相机屏幕 · ${mockupById(spec.id).name}`);
  });

  it("marks the photo's LUT and depth, and how deep in it what goes behind its subject is", () => {
    const h = opened();
    const [doc, layout] = laidOut(h);
    const rows = layerTreeOf(doc, layout);
    expect(rowOf(rows, "photo").marks).toEqual({ lut: false, depth: true, z: null, changed: false });
    expect(rowOf(rows, "a").marks).toEqual({ lut: false, depth: false, changed: false, z: photoOf(doc).children.find(({ id }) => id === "a").occlusion.z });
    expect(rowOf(rows, "b").marks.z).toBe(null);
    expect(rowOf(layerTreeOf(doc, layout, { depth: false }), "photo").marks.depth).toBe(false);

    h.record({ ...h.state, lut: { id: "warm", name: "Warm", strength: 0.8 } });
    const [graded, gradedLayout] = laidOut(h);
    expect(rowOf(layerTreeOf(graded, gradedLayout), "photo").marks.lut).toBe(true);
  });

  it("says what each row shows by its icon: the photo, a text, a sticker, a wash, the frame and its words and logos", () => {
    const h = opened();
    h.commitLayers([...h.layers, createOverlayLayer({ id: "wash" })]);
    const rows = layerTreeOf(...laidOut(h), { expanded: new Set(["frame"]) });
    expect(["artboard", "mine", "frame", "photo", "wash", "b", "s", "a"].map((id) => rowOf(rows, id).icon))
      .toEqual(["artboard", "text", "frame", "photo", "overlay", "text", "sticker", "text"]);
    const elements = rows.filter(({ kind }) => kind === "element");
    expect(elements.map(({ type }) => type)).toContain("image");
    for (const { type, icon } of elements) expect(icon).toBe(type === "text" ? "text" : "logo");
  });

  it("without a template there is no instance", () => {
    const rows = layerTreeOf(...laidOut(opened({ template: null })));
    expect(ids(rows)).toEqual(["artboard", "mine", "own", "photo", "b", "s", "a"]);
  });
});

describe("dropOf", () => {
  // artboard / S, F (closed), P / B, A
  const ROWS = [
    { id: "artboard", parentId: null, draggable: false, hasChildren: true, expanded: true },
    { id: "S", parentId: "artboard", draggable: true, hasChildren: false, expanded: false },
    { id: "F", parentId: "artboard", draggable: true, hasChildren: true, expanded: false },
    { id: "P", parentId: "artboard", draggable: false, hasChildren: true, expanded: true },
    { id: "B", parentId: "P", draggable: true, hasChildren: false, expanded: false },
    { id: "A", parentId: "P", draggable: true, hasChildren: false, expanded: false },
  ];
  // What each drag onto each half makes, by hand: the parent's children in the data's
  // order. Anything not here is nowhere.
  const BOARD_SF = { parentId: "artboard", ids: ["P", "S", "F"] };
  const PHOTO_AB = { parentId: "P", ids: ["B", "A"] };
  const EXPECTED = {
    "S F below": BOARD_SF,
    "S P above": BOARD_SF,
    "F S above": BOARD_SF,
    "B A below": PHOTO_AB,
    "A B above": PHOTO_AB,
  };

  it("puts a row only among its own siblings, above the photo, and only where it would be another order", () => {
    for (const drag of ROWS) {
      for (const over of ROWS) {
        for (const half of ["above", "below"]) {
          const key = `${drag.id} ${over.id} ${half}`;
          expect(dropOf(ROWS, drag.id, over.id, half), key).toEqual(EXPECTED[key] ?? null);
        }
      }
    }
  });

  // An element keeps the template's order: none is dragged, and nothing is dropped on one.
  it("puts nothing between an open instance and its elements, nor among them", () => {
    const rows = [
      ...ROWS.slice(0, 2),
      { ...ROWS[2], expanded: true },
      { id: "E", parentId: "F", draggable: false, hasChildren: false, expanded: false },
      { id: "E2", parentId: "F", draggable: false, hasChildren: false, expanded: false },
      ...ROWS.slice(3),
    ];
    expect(dropOf(rows, "S", "F", "below")).toBe(null);
    expect(dropOf(rows, "S", "E", "above")).toBe(null);
    for (const half of ["above", "below"]) {
      expect(dropOf(rows, "E", "E2", half)).toBe(null);
      expect(dropOf(rows, "E2", "E", half)).toBe(null);
    }
    expect(dropOf(rows, "S", "P", "above")).toEqual(BOARD_SF);
  });

  // With nothing attached to it the photo's row is closed: nothing goes under it either.
  it("puts nothing under the photo, with nothing attached to it", () => {
    const rows = [...ROWS.slice(0, 3), { ...ROWS[3], hasChildren: false, expanded: false }];
    for (const id of ["S", "F"]) expect(dropOf(rows, id, "P", "below"), id).toBe(null);
    expect(dropOf(rows, "S", "P", "above")).toEqual(BOARD_SF);
  });

  it("of a document's rows is an order its commands take", () => {
    const h = opened();
    const [doc, layout] = laidOut(h);
    const rows = layerTreeOf(doc, layout);
    expect(dropOf(rows, "frame", "mine", "above")).toEqual({ parentId: "artboard", ids: ["photo", "own", "mine", "frame"] });
    expect(dropOf(rows, "a", "b", "above")).toEqual({ parentId: "photo", ids: ["s", "b", "a"] });
    expect(dropOf(rows, "own", "photo", "below")).toBe(null);
    expect(dropOf(rows, "a", "own", "above")).toBe(null);
  });
});

describe("selectableIds", () => {
  it("are every node, hidden ones too, the photo, the artboard, the instance and its elements not deleted", () => {
    const h = opened();
    const [doc, layout] = laidOut(h, (live) => setHidden(setShown(live, ["b", "own"], false), "lens", true));
    const all = selectableIds(doc, layout);
    for (const id of ["artboard", "photo", "frame", "a", "b", "s", "own", "mine", "frame/model", "frame/logo"]) expect(all.has(id), id).toBe(true);
    expect(all.has("frame/lens")).toBe(false);
    expect(all.has("nothing")).toBe(false);
    expect(all).toEqual(new Set(["artboard", ...ids(boardOf(doc).children), ...ids(photoOf(doc).children), ...ids(layout.resolved.frame)]));
  });
});

describe("lockedIds", () => {
  it("are the locked nodes, the elements of a locked instance and those locked by their override", () => {
    const h = opened();
    const unlocked = laidOut(h);
    expect(lockedIds(...unlocked)).toEqual(new Set());
    const [doc, layout] = laidOut(h, (live) => patchOverride(setLocked(live, ["a", "own"], true), "model", { locked: true }));
    expect(lockedIds(doc, layout)).toEqual(new Set(["a", "own", "frame/model"]));
    const [all, allLayout] = laidOut(h, (live) => setLocked(live, ["frame"], true));
    expect(lockedIds(all, allLayout)).toEqual(new Set(["frame", ...ids(allLayout.resolved.frame)]));
  });
});
