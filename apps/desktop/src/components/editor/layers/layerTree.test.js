import { describe, expect, it, vi } from "vitest";
import { SHAPE_KINDS, deepFreeze, findNode } from "../../../../shared/editDocument.mjs";
import { setLut } from "../doc/canvasCommands";
import { boardOf, photoOf, setNodeFields } from "../doc/commands";
import { componentFromBuiltin } from "../doc/components";
import { patchOverride, setHidden } from "../doc/frameCommands";
import { moveSiblings, renameNode, setLocked, setShown } from "../doc/layerCommands";
import { newShape, newText, newWash } from "../doc/newNodes";
import { setPictureLut } from "../doc/pictureEdits";
import { opened as openedPhoto, put } from "../doc/testing/edit";
import { attach, pictureOf, place } from "../doc/testing/overPhoto";
import { EXIF } from "../doc/testing/todaysFrame";
import en from "../../../i18n/locales/en/editor.json";
import zh from "../../../i18n/locales/zh-CN/editor.json";
import { FRAME_TEMPLATES } from "../frameTemplates";
import { mockupById } from "../mockups";
import { templateName } from "./layerLabels";
import { dropOf, layerTreeOf, lockedIds, selectableIds, zoneOf } from "./layerTree";

// A thing and where it goes, over the photo.
const text = (id, { x = 0.5, y = 0.5, depth, ...more } = {}) => ({ node: newText({ text: id, fontSize: 40, ...more }, { id }), at: { x, y }, depth });
const sticker = (id, name = null) => ({ node: pictureOf({ src: `data:image/png;base64,${id}`, natural: { w: 900, h: 300 }, name }, { scale: 0.1 }, { id }), at: { x: 0.3, y: 0.4 } });

// A photo in `template`, with `a` behind the subject and `s`, `b` attached to it, and
// `own`, `mine` the user's on the artboard: a history, as the editor has one.
function opened({ template = "bar-full" } = {}) {
  const h = openedPhoto();
  if (template) h.applyTemplate(componentFromBuiltin({ id: template }), { exif: EXIF["Canon R5"] });
  attach(h, text("a", { depth: 0.4 }), sticker("s", "cat"), text("b", { text: "two\nlines" }));
  place(h, text("own", { y: 1.08 }), text("mine", { x: 0.3, y: 1.08 }));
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
    attach(h, text("bound", { text: "Leica Q3", bind: { content: "{camera_model}" } }));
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
    // A sticker's name is the library's for it: without it, an Image.
    expect([rowOf(before, "s").label, rowOf(before, "s").auto]).toEqual(["cat", "Image"]);
  });

  it("a text with nothing in it is Empty, a picture without a name an Image, in the editor's words", () => {
    const h = opened();
    const [doc, layout] = laidOut(h, (live) => setNodeFields(setNodeFields(live, "b", { text: "  " }), "s", { name: null }));
    const t = (key) => `<${key}>`;
    const rows = layerTreeOf(doc, layout, { t });
    expect([rowOf(rows, "b").label, rowOf(rows, "s").label]).toEqual(["<layers.names.empty>", "<layers.names.image>"]);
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

    h.record((doc, { head }) => setLut(doc, { id: "warm", name: "Warm", strength: 0.8 }, head));
    const [graded, gradedLayout] = laidOut(h);
    expect(rowOf(layerTreeOf(graded, gradedLayout), "photo").marks.lut).toBe(true);
  });

  it("marks the LUT of a picture that is added, and how deep it goes beside that", () => {
    const h = opened();
    const marksOf = (id) => rowOf(layerTreeOf(...laidOut(h)), id).marks;
    const { z } = marksOf("s");
    h.command((doc) => setPictureLut(doc, "s", { id: "warm", name: "Warm", strength: 0.8 }));
    expect(marksOf("s")).toEqual({ lut: true, depth: false, z, changed: false });
    expect(marksOf("photo").lut).toBe(false);
    h.command((doc) => setPictureLut(doc, "s", null));
    expect(marksOf("s").lut).toBe(false);
  });

  it("says what each row shows by its icon: the photo, a text, a picture, a wash, the frame and its words and logos", () => {
    const h = opened();
    put(h, [newWash({}, { id: "wash" })]);
    const rows = layerTreeOf(...laidOut(h), { expanded: new Set(["frame"]) });
    expect(["artboard", "mine", "frame", "photo", "wash", "b", "s", "a"].map((id) => rowOf(rows, id).icon))
      .toEqual(["artboard", "text", "frame", "photo", "overlay", "text", "image", "text"]);
    const elements = rows.filter(({ kind }) => kind === "element");
    expect(elements.map(({ type }) => type)).toContain("image");
    for (const { type, icon } of elements) expect(icon).toBe(type === "text" ? "text" : "logo");
  });

  it("a shape is called and shown as what it is, until it is given a name", () => {
    const h = opened();
    const kinds = SHAPE_KINDS.filter((kind) => kind !== "wash");
    attach(h, ...kinds.map((kind) => ({ node: newShape({ shape: kind }, { id: kind, width: 100 }), at: { x: 0.5, y: 0.5 } })));
    h.command((doc) => renameNode(doc, "star", "Mine"));
    const rows = layerTreeOf(...laidOut(h), { t: (key) => key });
    expect(kinds.map((kind) => [rowOf(rows, kind).icon, rowOf(rows, kind).label])).toEqual(kinds.map((kind) => [kind, kind === "star" ? "Mine" : `shape.${kind}`]));
    for (const { shape } of [en, zh]) expect(kinds.filter((kind) => !shape[kind])).toEqual([]);
  });

  it("without a template there is no instance", () => {
    const rows = layerTreeOf(...laidOut(opened({ template: null })));
    expect(ids(rows)).toEqual(["artboard", "mine", "own", "photo", "b", "s", "a"]);
  });
});

describe("where rows dragged go", () => {
  // artboard / S, G (a group, closed: g2 on top in it), O (one that is open) / o2, o1 ;
  // F (a template, closed), P / B, H (closed: h1), A
  const row = (id, parentId, fields) => ({ id, parentId, kind: "text", icon: "text", draggable: true, hasChildren: false, expanded: false, ...fields });
  const group = (id, parentId, top, fields) => row(id, parentId, { kind: "group", icon: "group", hasChildren: true, top, ...fields });
  const F = row("F", "artboard", { kind: "instance", icon: "frame", hasChildren: true });
  const P = row("P", "artboard", { kind: "image", icon: "photo", draggable: false, hasChildren: true, expanded: true, top: "B" });
  const ROWS = [
    row("artboard", null, { kind: "artboard", icon: "artboard", draggable: false, hasChildren: true, expanded: true, top: "S" }),
    row("S", "artboard"), group("G", "artboard", "g2"), group("O", "artboard", "o2", { expanded: true }), row("o2", "O"), row("o1", "O"),
    F, P, row("B", "P"), group("H", "P", "h1"), row("A", "P"),
  ];
  const anywhere = { allows: () => true };
  const placed = (rows, over, zone) => {
    const to = dropOf(rows, ["dragged"], over, zone, anywhere);
    return to && [to.parentId, to.above];
  };

  it("is over a row on its upper half and under it on its lower one; into a group, the photo or the artboard on the middle third of its", () => {
    const zones = (id) => [0, 9.9, 10, 14.9, 15, 19.9, 20, 29.9].map((y) => zoneOf(ROWS.find((row) => row.id === id), y, 30));
    for (const id of ["S", "F", "B"]) expect(zones(id), id).toEqual(["above", "above", "above", "above", "below", "below", "below", "below"]);
    for (const id of ["G", "O", "P", "artboard"]) expect(zones(id), id).toEqual(["above", "above", "into", "into", "into", "into", "below", "below"]);
  });

  // By hand, for each row: what they go in and what they are then right over there.
  it("is among what the row is in, over it or under it; on top in a group, on the photo or on the artboard", () => {
    const TABLE = {
      artboard: { above: null, into: ["artboard", "S"], below: ["artboard", "S"] },
      S: { above: ["artboard", "S"], below: ["artboard", "G"] },
      G: { above: ["artboard", "G"], into: ["G", "g2"], below: ["artboard", "O"] },
      // Under a group that is open is what is in it.
      O: { above: ["artboard", "O"], into: ["O", "o2"], below: ["O", "o2"] },
      o2: { above: ["O", "o2"], below: ["O", "o1"] },
      o1: { above: ["O", "o1"], below: ["O", null] },
      // Nothing goes under the photo: what is over it alone is over nothing else.
      F: { above: ["artboard", "F"], below: ["artboard", null] },
      P: { above: ["artboard", null], into: ["P", "B"], below: ["P", "B"] },
      B: { above: ["P", "B"], below: ["P", "H"] },
      H: { above: ["P", "H"], into: ["H", "h1"], below: ["P", "A"] },
      A: { above: ["P", "A"], below: ["P", null] },
    };
    expect(Object.keys(TABLE)).toEqual(ids(ROWS));
    for (const [over, zones] of Object.entries(TABLE)) {
      for (const [zone, to] of Object.entries(zones)) expect(placed(ROWS, over, zone), `${zone} ${over}`).toEqual(to);
    }
  });

  it("is the only thing on the photo, on the artboard or in a group with nothing in it", () => {
    const bare = [{ ...ROWS[0], top: null }, { ...P, hasChildren: false, top: null }];
    expect([placed(bare, "artboard", "below"), placed(bare, "P", "below")]).toEqual([["artboard", null], ["P", null]]);
    expect(placed([ROWS[0], group("G", "artboard", null, { hasChildren: false })], "G", "into")).toEqual(["G", null]);
  });

  // An element keeps the template's order: nothing goes among them, nor between them and
  // their template's row.
  it("is nowhere among a template's elements, nor under a template that is open", () => {
    const element = (id) => row(id, "F", { kind: "element", draggable: false });
    const rows = [ROWS[0], ROWS[1], { ...F, expanded: true }, element("E"), element("E2"), P];
    expect(placed(rows, "F", "below")).toBe(null);
    expect(placed(rows, "F", "above")).toEqual(["artboard", "F"]);
    for (const id of ["E", "E2"]) for (const zone of ["above", "below"]) expect(placed(rows, id, zone), `${zone} ${id}`).toBe(null);
    for (const over of ["S", "P"]) expect(dropOf(rows, ["E"], over, "above", anywhere), over).toBe(null);
    // One that was open for the template before, and has no elements, is as one that is closed.
    const bare = [ROWS[0], ROWS[1], { ...F, hasChildren: false, expanded: true }, P];
    expect(placed(bare, "F", "below")).toEqual(["artboard", null]);
  });

  it("is where the command says these can go, all of them; not with the photo or the artboard among them, nor over a row that is gone", () => {
    const allows = vi.fn(() => true);
    expect(dropOf(ROWS, ["A", "S"], "G", "into", { allows })).toEqual({ parentId: "G", above: "g2" });
    expect(allows.mock.calls).toEqual([[["A", "S"], { parentId: "G", above: "g2" }]]);
    expect(dropOf(ROWS, ["A", "S"], "G", "into", { allows: () => false })).toBe(null);
    for (const fixed of ["P", "artboard"]) expect(dropOf(ROWS, ["A", fixed], "S", "above", anywhere), fixed).toBe(null);
    expect(dropOf(ROWS, ["A"], "gone", "above", anywhere)).toBe(null);
  });

  it("of a document's rows is a place its commands have", () => {
    const [doc, layout] = laidOut(opened());
    const rows = layerTreeOf(doc, layout);
    const moved = (id, over, zone) => {
      const to = dropOf(rows, [id], over, zone, anywhere);
      return ids(findNode(moveSiblings(doc, [id], to), id).parent.children);
    };
    expect(moved("frame", "mine", "above")).toEqual(["photo", "own", "mine", "frame"]);
    expect(moved("mine", "photo", "above")).toEqual(["photo", "mine", "frame", "own"]);
    expect(moved("a", "b", "above")).toEqual(["s", "b", "a"]);
    expect(moved("b", "a", "below")).toEqual(["b", "a", "s"]);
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
