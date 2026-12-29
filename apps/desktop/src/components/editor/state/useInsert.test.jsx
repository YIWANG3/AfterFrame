// What the insert bar and the stickers page put in, with the right card's own hook and the
// edit's own history: out of Crop first, one layer, selected; the stickers page; and what belongs
// to one opening. Where a layer goes, and how large it is there, is doc/newNodes.test.js's.

import { act, StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fonts = vi.hoisted(() => ({ load: null }));
vi.mock("../fontFamilies", () => ({ loadSystemFontFamilies: () => fonts.load(), fontFamilyAvailable: () => true }));

import { createGroup } from "../../../../shared/editDocument.mjs";
import { useLayer } from "../../../ui/layers";
import { photoOf, setNodeFields } from "../doc/commands";
import { gathered, placeIn } from "../doc/nodeTree";
import { drawnPath } from "../doc/pictures";
import { opened } from "../doc/testing/edit";
import { stubbedDocument } from "../doc/testing/todaysFrame";
import { TEXT_STYLE_PREF } from "../text/textStyleMemory";
import { PICTURE_LOOK, TEXT_LOOK } from "../textState";
import { useInsert } from "./useInsert";
import { useRightCard } from "./useRightCard";

const CROP = { mode: "crop", selected: new Set() };
const PROPERTIES = { mode: "properties", selected: new Set(["photo"]) };
class Button {
  constructor(testid, isInPanel = false) { Object.assign(this, { dataset: { testid }, isInPanel }); }
  hasAttribute() { return false; }
  closest(selector) { return selector === "[data-editor-panel]" && this.isInPanel ? this : null; }
}
const TEXT = new Button("insert-text");
const STICKER = new Button("insert-sticker");
const ROW = new Button("text-handwriting", true);
const LEAF = { path: "/stickers/leaf.png", width: 300, height: 200, name: "Leaf" };
const INK = "data:image/png;base64,AA";
const WRITTEN = { dataUrl: INK, natural: { w: 90, h: 40 }, name: "hi", handwriting: { rawPath: "/h/raw.png" } };

function stubDocument() {
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  presses = [];
  const { createElement } = stubbedDocument(); // a canvas the layout measures its words on
  const document = { ...on, nodeType: 9, createElement, addEventListener: (type, listener) => presses.push([type, listener]) };
  vi.stubGlobal("document", document);
  vi.stubGlobal("Element", Button);
  vi.stubGlobal("window", {
    ...on, document, HTMLIFrameElement: class {},
    requestIdleCallback: (run, { timeout }) => { idle.set(run, timeout); return run; },
    cancelIdleCallback: (id) => idle.delete(id),
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document };
}

let root;
let props;
let card;
let insert; // what the hook returned last
let selectedIds;
let h; // the edit's history
let log; // in order: what was landed, put on the photo, asked for, and where the focus was handed
let isDragging;
let idle;
let prefs;
let presses; // what the document listens to
let handed; // where the right card handed the focus
// The last thing pressed: "pointerdown", or "keydown".
const pressed = (type) => presses.filter(([what]) => what === type).forEach(([, listener]) => listener({ key: "Tab" }));
function Host({ owner, opensIn, canInsert }) {
  useLayer(owner !== null, { kind: "surface" }); // as the editor: with it, what was pressed last is known
  const [ids, setIds] = useState(new Set());
  selectedIds = ids;
  const hand = (target, press) => log.push(["hand", target.testId ?? target.panel, press]);
  card = useRightCard({
    owner, opensIn, photoId: "photo", selectedIds: ids, setSelectedIds: setIds, hand: (...given) => handed.push(given),
    switchRef: { current: { canSwitch: !isDragging, land: () => log.push("landed") } },
  });
  insert = useInsert({
    owner, card, canInsert, canSwitch: !isDragging, hand, t: (key) => key, setSelectedIds: setIds, contextOf: h.contextOf,
    command: (make) => {
      const steps = h.index;
      h.command(make);
      log.push(...(h.index > steps ? photoOf(h.live.doc).children.slice(-1) : []));
    },
    insertImage: async () => { log.push("asked for a picture"); },
  });
  return null;
}
const show = (patch = {}) => {
  props = { ...props, ...patch };
  act(() => root.render(<StrictMode><Host {...props} /></StrictMode>));
};
const does = (action) => act(() => { action(insert); });
const added = () => log.filter((one) => one.type);

beforeEach(() => {
  idle = new Map();
  prefs = new Map();
  vi.stubGlobal("localStorage", { getItem: (key) => prefs.get(key) ?? null, setItem: (key, value) => prefs.set(key, value) });
  root = createRoot(stubDocument());
  fonts.load = vi.fn(async () => []);
  props = { owner: "photo 1", opensIn: PROPERTIES, canInsert: true };
  h = opened();
  log = [];
  handed = [];
  isDragging = false;
});
afterEach(() => {
  pressed("keydown");
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const MIDDLE = { u: 0.5, v: 0.5 };
const THINGS = [
  ["a text", ({ onText }) => onText(TEXT), { type: "text", text: "frame.newText", anchor: MIDDLE }],
  ["a wash", ({ onShape }) => onShape("wash"), { type: "shape", shape: "wash", name: "text.overlayLayer" }],
  ["a shape", ({ onShape }) => onShape("star"), { type: "shape", shape: "star", name: null, anchor: MIDDLE, points: 5, fillColor: "#ffffff" }],
  ["a line", ({ onShape }) => onShape("line"), { type: "shape", shape: "line", anchor: MIDDLE, strokeColor: "#ffffff" }],
  ["a sticker", ({ placeSticker }) => placeSticker(LEAF), {
    ...PICTURE_LOOK, type: "image", source: { kind: "file", path: LEAF.path }, natural: { w: 300, h: 200 }, name: "Leaf", anchor: MIDDLE,
  }],
  ["handwriting", ({ placeHandwriting }) => placeHandwriting(WRITTEN), {
    ...PICTURE_LOOK, type: "image", source: { kind: "file", path: "/h/raw.png" }, natural: { w: 90, h: 40 }, name: "hi", anchor: MIDDLE,
    generation: { kind: "handwriting", rawPath: "/h/raw.png" },
  }],
];
describe.each(THINGS)("%s", (_name, put, layer) => {
  it("is one layer, selected, whose panel shows whatever page was open", () => {
    show();
    act(() => { card.openPage("stickers"); });
    log = [];
    does(put);
    expect(log).toEqual(["landed", expect.objectContaining(layer)]);
    expect([card.mode, card.page, [...selectedIds]]).toEqual(["properties", null, [added()[0].id]]);
  });

  it("comes out of Crop, after what that had waiting", () => {
    show({ opensIn: CROP });
    does(put);
    expect(log).toEqual(["landed", expect.objectContaining(layer)]);
    expect([card.mode, [...selectedIds]]).toEqual(["properties", [added()[0].id]]);
  });

  // A step before it, for what the store of pixels is let go of with it (doc/newNodes.js).
  it("is a step after what waited, and has its picture", () => {
    show();
    does(put);
    const [{ id }] = added();
    const { index } = h;
    h.commandCoalesced("opacity", (doc) => setNodeFields(doc, id, { opacity: 40 }));
    does(put);
    expect([h.index - index, added()[1].id === id]).toEqual([2, false]);
    const picture = added()[1];
    if (picture.type === "image") expect(drawnPath(picture, h.blobs)).toBe(layer.generation ? INK : LEAF.path);
  });

  it("is not put in during a drag on the crop, nor where the edit takes nothing", () => {
    isDragging = true;
    show({ opensIn: CROP });
    does(put);
    isDragging = false;
    show({ canInsert: false });
    does(put);
    expect([log, card.mode]).toEqual([[], "crop"]);
  });
});

// Kept as none, not as an empty text or nothing at all: a stored edit says the same of it as ever.
describe("what a picture does not say of itself", () => {
  const bare = (more) => ({ path: LEAF.path, width: 300, height: 200, name: null, sourceLabel: null, ...more });
  it.each([
    ["a sticker that was named goes by that", ({ placeSticker }) => placeSticker(bare({ name: "Leaf", sourceLabel: "leaf.png" })), { name: "Leaf" }],
    ["a sticker without a name has its photo's", ({ placeSticker }) => placeSticker(bare({ name: "", sourceLabel: "leaf.png" })), { name: "leaf.png" }],
    ["a sticker without either has none", ({ placeSticker }) => placeSticker(bare({ name: "", sourceLabel: "" })), { name: null }],
    ["a sticker whose size is not known is of none", ({ placeSticker }) => placeSticker(bare({ width: null, height: undefined })), { natural: { w: 0, h: 0 }, name: null }],
    ["handwriting whose words were emptied after it was written has none", ({ placeHandwriting }) => placeHandwriting({ ...WRITTEN, name: "" }), { name: null }],
  ])("%s", (_name, put, said) => {
    show();
    does(put);
    expect(added()).toEqual([expect.objectContaining(said)]);
  });
});

describe("a new text", () => {
  it("has the look last used, and is typed in once it is there", () => {
    prefs.set(`afterframe.pref.${TEXT_STYLE_PREF}`, JSON.stringify({ fontSize: 77, italic: true }));
    show();
    does(({ onText }) => onText(TEXT));
    const [text] = added();
    expect(text).toMatchObject({ text: "frame.newText", fontSize: 77, italic: true, fontFamily: TEXT_LOOK.fontFamily });
    expect(insert.typeIn).toBe(text.id);
    does(({ onTypeInTaken }) => onTypeInTaken());
    expect(insert.typeIn).toBe(null);
  });

  it("is typed in by none but its own opening", () => {
    show();
    does(({ onText }) => onText(TEXT));
    show({ owner: "photo 2" });
    expect(insert.typeIn).toBe(null);
  });

  // The keys' focus stays on a button of theirs that the mouse clicks.
  it("asked for by the pointer on the button the keys were on does not either", () => {
    show();
    document.activeElement = TEXT;
    pressed("pointerdown");
    does(({ onText }) => onText(TEXT));
    log = [];
    does(({ onTypingEnded }) => onTypingEnded({ byKey: true }));
    expect(log).toEqual([]);
  });

  it.each([
    ["asked for and ended by the keys gives them back to the button", TEXT, true, [["hand", "insert-text", { byKeys: true }]]],
    ["ended by a press elsewhere does not", TEXT, false, []],
    ["asked for by the pointer does not", null, true, []],
  ])("%s", (_name, focused, byKey, handed) => {
    show();
    document.activeElement = focused;
    does(({ onText }) => onText(TEXT));
    log = [];
    does(({ onTypingEnded }) => onTypingEnded({ byKey }));
    expect(log).toEqual(handed);
  });
});

describe("the stickers page", () => {
  const press = ({ onSticker }) => onSticker(STICKER);

  it("opens over what is selected, and closes with a second press, the keys' focus with its button", () => {
    show();
    act(() => { card.pick(new Set(["words"])); });
    does(press);
    expect([card.page, [...selectedIds], handed]).toEqual(["stickers", ["words"], []]);
    does(press);
    expect([card.page, [...selectedIds]]).toEqual([null, ["words"]]);
    expect(handed).toEqual([[{ testId: "insert-sticker" }, { button: STICKER }]]);
  });

  it("opens with nothing selected, out of Crop too, and selects nothing", () => {
    show({ opensIn: CROP });
    does(press);
    expect([card.mode, card.page, [...selectedIds]]).toEqual(["properties", "stickers", []]);
    does(press);
    expect([card.mode, card.page, [...selectedIds]]).toEqual(["properties", null, []]);
  });

  it("takes the place of another page", () => {
    show();
    act(() => { card.openPage("cutout"); });
    does(press);
    expect([card.mode, card.page]).toEqual(["properties", "stickers"]);
  });

  it("opens neither during a drag on the crop, nor where the edit takes nothing", () => {
    isDragging = true;
    show({ opensIn: CROP });
    does(press);
    isDragging = false;
    show({ canInsert: false });
    does(press);
    expect([card.mode, card.page, log]).toEqual(["crop", null, []]);
  });
});

it("a picture is asked for from where the card is, which stays as it is", () => {
  show({ opensIn: CROP });
  does(({ onImage }) => onImage());
  expect([log, card.mode]).toEqual([["asked for a picture"], "crop"]);
  for (const [dragged, canInsert] of [[true, true], [false, false]]) {
    isDragging = dragged;
    show({ canInsert });
    does(({ onImage }) => onImage());
  }
  expect(log).toHaveLength(1);
});

describe("handwriting's dialog", () => {
  it("closes with what it made, and with another photo", () => {
    show();
    does(({ handwriting }) => handwriting.open());
    expect(insert.handwriting.isOpen).toBe(true);
    does(({ placeHandwriting }) => placeHandwriting(WRITTEN));
    expect(insert.handwriting.isOpen).toBe(false);
    does(({ handwriting }) => handwriting.open());
    show({ owner: "photo 2" });
    expect(insert.handwriting.isOpen).toBe(false);
  });

  it("stays, with what it made, where the edit can't take that now", () => {
    show();
    does(({ handwriting }) => handwriting.open());
    show({ canInsert: false });
    does(({ placeHandwriting }) => placeHandwriting(WRITTEN));
    expect([insert.handwriting.isOpen, added()]).toEqual([true, []]);
    does(({ handwriting }) => handwriting.close());
    expect(insert.handwriting.isOpen).toBe(false);
  });

  // Asked for from a text's panel, which is of the one there is.
  const written = (text) => ({ ...WRITTEN, handwriting: { ...WRITTEN.handwriting, text } });
  const asked = (words) => {
    show();
    does(({ onText }) => onText(TEXT));
    const [{ id }] = added();
    h.command((doc) => setNodeFields(doc, id, { ...(words && { text: words }), anchor: { u: 0.2, v: 0.7 }, rotation: 30 }));
    does(({ handwriting }) => handwriting.open(ROW, placeIn(h.live.doc, id).node));
    return id;
  };
  const onPhoto = () => photoOf(h.live.doc).children;

  it.each([
    ["the words it starts from", "good\nmorning", "good morning", "good morning"],
    ["any, of a text nobody wrote in", null, "", "good night"],
  ])("takes the place of its text with %s, in one step", (_name, words, startsFrom, made) => {
    const id = asked(words);
    expect(insert.handwriting.words).toBe(startsFrom);
    const { index } = h;
    does(({ placeHandwriting }) => placeHandwriting(written(made)));
    expect(onPhoto()).toEqual([expect.objectContaining({ type: "image", anchor: { u: 0.2, v: 0.7 }, rotation: 30 })]);
    expect([h.index - index, [...selectedIds], onPhoto()[0].id === id]).toEqual([1, [onPhoto()[0].id], false]);
  });

  it("is where its text was in the order, and in its group", () => {
    const id = asked("good morning");
    does(({ onText }) => onText(TEXT));
    does(({ onText }) => onText(TEXT));
    const [, beside, over] = added().map((node) => node.id);
    h.command((doc) => gathered(doc, [id, beside], createGroup({ id: "g", opacity: 50 })));
    does(({ placeHandwriting }) => placeHandwriting(written("good morning")));
    const [group, top, ...more] = onPhoto();
    expect([group.id, group.opacity, group.children.map(({ type, id: is }) => (type === "image" ? type : is)), top.id, more]).toEqual(["g", 50, ["image", beside], over, []]);
  });

  it("is one more, in the middle, with other words than its text's", () => {
    const id = asked("good morning");
    does(({ placeHandwriting }) => placeHandwriting(written("good night")));
    expect(onPhoto()).toEqual([expect.objectContaining({ id, text: "good morning" }), expect.objectContaining({ type: "image", anchor: MIDDLE })]);
  });

  const KEYS = "keydown";
  const POINTER = "pointerdown";
  const [WORDS, BODY, SEARCH] = [new Button("handwriting-text-input"), new Button("body"), new Button("search", true)];
  const BACK = [["hand", "text-handwriting", { byKeys: true }]];
  it.each([
    ["asked for and closed by the keys gives them back to its row", KEYS, WORDS, KEYS, BACK],
    ["does too where nothing has them", KEYS, BODY, KEYS, BACK],
    ["leaves them in the panel behind it", KEYS, SEARCH, KEYS, []],
    ["asked for by the pointer has none to give", POINTER, BODY, KEYS, []],
    ["closed by the pointer gives none", KEYS, WORDS, POINTER, []],
  ])("%s", (_name, openedBy, focused, closedBy, handed) => {
    show();
    document.activeElement = ROW;
    pressed(openedBy);
    does(({ handwriting }) => handwriting.open(ROW));
    document.activeElement = focused;
    pressed(closedBy);
    does(({ handwriting }) => handwriting.close());
    expect([insert.handwriting.isOpen, log]).toEqual([false, handed]);
  });

  it.each([
    ["the keys go on to its sticker's panel", KEYS, [["hand", "layer", { byKeys: true }]]],
    ["the pointer's focus does not", POINTER, []],
  ])("what it made is put in: %s", (_name, pressedBy, handed) => {
    show();
    does(({ handwriting }) => handwriting.open(ROW));
    document.activeElement = new Button("handwriting-add");
    pressed(pressedBy);
    does(({ placeHandwriting }) => placeHandwriting(WRITTEN));
    expect(log).toEqual(["landed", expect.objectContaining({ type: "image" }), ...handed]);
  });
});

describe("the fonts installed", () => {
  const remember = (fontFamily) => prefs.set(`afterframe.pref.${TEXT_STYLE_PREF}`, JSON.stringify({ fontFamily }));
  const waitIdle = () => { for (const run of idle.keys()) { idle.delete(run); run(); } };

  it("are listed once an opening, in Properties, when idle, for a font that is not the app's", () => {
    remember("Papyrus");
    show({ opensIn: CROP });
    waitIdle();
    expect(fonts.load).not.toHaveBeenCalled();
    act(() => { card.back(); });
    expect(fonts.load).not.toHaveBeenCalled();
    expect([...idle.values()], "in 2 s, idle or not").toEqual([2000]);
    act(() => { card.openMode("crop"); }); // before it was idle: not then
    waitIdle();
    expect(fonts.load).not.toHaveBeenCalled();
    act(() => { card.back(); });
    waitIdle();
    expect(fonts.load).toHaveBeenCalledTimes(1);
    act(() => { card.openMode("crop"); });
    act(() => { card.back(); });
    waitIdle();
    expect(fonts.load).toHaveBeenCalledTimes(1);
    show({ owner: null, canInsert: false });
    show({ owner: "photo 1", canInsert: true, opensIn: PROPERTIES });
    waitIdle();
    expect(fonts.load).toHaveBeenCalledTimes(2);
  });

  it("are not listed for the app's own font, for none remembered, nor before the edit has begun", () => {
    show();
    remember(TEXT_LOOK.fontFamily);
    show({ owner: "photo 2" });
    remember("Papyrus");
    show({ owner: "photo 3", canInsert: false });
    waitIdle();
    expect(fonts.load).not.toHaveBeenCalled();
  });
});
