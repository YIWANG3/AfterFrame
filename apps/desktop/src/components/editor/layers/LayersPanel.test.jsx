// The layers panel: its rows, what a click on one selects, which instance is open, the
// panel collapsed, and where the keyboard's focus goes.

import { afterEach, describe, expect, it, vi } from "vitest";
import { createGroup, createTextLayer, deepFreeze } from "../../../../shared/editDocument.mjs";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import { boardOf, setBoardChildren } from "../doc/commands";
import { componentFromBuiltin } from "../doc/components";
import { createEditHistory } from "../doc/editHistory";
import { moveSiblings, setLocked, setShown } from "../doc/layerCommands";
import { childrenOf, gathered, placeIn } from "../doc/nodeTree";
import { EXIF, envOf } from "../doc/testing/todaysFrame";
import { BASE_STATE } from "../state/editorStateModel";
import { createDefaultLayer, createStickerLayer } from "../textState";
import LayerMenu from "./LayerMenu";
import LayerRow from "./LayerRow";
import { togglesSelection } from "../state/useLayerSelection";
import LayersPanel, { dimmedIds, focusableId, menuStateOf, refocusOf } from "./LayersPanel";
import { layerTreeOf } from "./layerTree";

// Whether the editor has the keys (ui/layers.js), or something open over it does.
const keys = vi.hoisted(() => ({ owns: true }));

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));
vi.mock("react-dom", () => ({ createPortal: (element) => element }));
vi.mock("../../../ui/useDismiss", () => ({ default: vi.fn() }));
vi.mock("../../../ui/layers", async (original) => ({ ...(await original()), useOwnsKeys: () => () => keys.owns }));
vi.mock("../../../shortcuts/store", () => ({
  useShortcuts: () => 0, shortcutPlatform: () => "darwin", shortcutLabel: (id) => id, formatKeys: (keys) => keys,
}));

const ENV = { ...envOf(EXIF["Canon R5"]), version: 1 };
const t = (key) => key;
const AT = { h: { edge: "left", d: 0.1 }, v: { edge: "top", d: 0.1 }, of: "parent" };

// A photo in a template, a text and a sticker on it: its history.
function history() {
  let view = { zoom: 1 };
  const h = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => ENV });
  h.setPhoto({ s1: { w: 6000, h: 4000 }, source: { assetId: 1, path: "/a.jpg" } });
  h.setBaseline(BASE_STATE);
  h.record(BASE_STATE);
  h.applyTemplate(componentFromBuiltin({ id: "bar-full" }), { exif: EXIF["Canon R5"] });
  h.commitLayers([
    ...h.layers,
    createDefaultLayer({ id: "a", text: "a", x: 0.5, y: 0.5, fontSize: 40 }),
    createStickerLayer({ stickerPath: "data:image/png;base64,s", naturalWidth: 9, naturalHeight: 3, sourceLabel: "cat" }, { id: "s", x: 0.3, y: 0.4, scale: 0.1 }),
  ]);
  return h;
}

// Its document, as `change` makes it, and that laid out.
function edited(change = (doc) => doc) {
  const h = history();
  const doc = deepFreeze(change(h.live.doc));
  return { doc, layout: h.layoutOf(doc) };
}

// A click on a button the pointer pressed (no element is the keyboard's here).
const click = (element) => {
  vi.stubGlobal("Element", class {});
  try {
    element.props.onClick({ currentTarget: {} });
  } finally {
    vi.unstubAllGlobals();
  }
};

// A row of the tree the keyboard is on (keyboardFocused, ui/layers.js), and a key on it.
class FakeElement {
  constructor(id) { this.id = id; }
  matches() { return true; }
  getAttribute() { return this.id; }
  hasAttribute() { return false; }
}
function pressOnRow(host, id, key) {
  const target = new FakeElement(id);
  vi.stubGlobal("Element", FakeElement);
  vi.stubGlobal("HTMLElement", FakeElement);
  vi.stubGlobal("document", { activeElement: target });
  try {
    const tree = elementsOf(host.tree).find((el) => el.props.role === "tree");
    const event = { key, target, preventDefault: vi.fn(), stopPropagation: vi.fn() };
    tree.props.onKeyDown(event);
    host.render();
    return event;
  } finally {
    vi.unstubAllGlobals();
  }
}

// Rows can be dropped among their own siblings, and nothing stops the menu's commands, unless
// the test says so.
const amongSiblings = (doc) => (ids, to) => (
  ids.every((id) => placeIn(doc, id)?.parent?.id === to.parentId) && moveSiblings(doc, ids, to) !== doc
);
const anyAction = () => ({ group: null, ungroup: null, attach: null, detach: null, detachFrame: null });
function panel(props = {}) {
  const all = { shown: true, ...edited(), selectedIds: new Set(), onSelectionChange: vi.fn(), t, size: "6000 × 4500", ...props };
  return hookHost(LayersPanel, { allows: amongSiblings(all.doc), actionsOf: anyAction, ...all });
}
const rowsOf = (host) => elementsOf(host.tree).filter((el) => el.type === LayerRow).map((el) => el.props);
const rowProps = (host, id) => rowsOf(host).find(({ row }) => row.id === id);

describe("the panel", () => {
  it("lists the document's rows, the template's instance closed, in a tree", () => {
    const host = panel();
    const { doc, layout } = edited();
    expect(rowsOf(host).map(({ row }) => row)).toEqual(layerTreeOf(doc, layout, { t }));
    expect(rowsOf(host).map(({ row }) => row.id)).toEqual(["artboard", "frame", "photo", "s", "a"]);
    const tree = elementsOf(host.tree).find((el) => el.props.role === "tree");
    expect(tree.props).toMatchObject({ "aria-label": "layers.title", "aria-multiselectable": "true" });
    expect(host.tree.props).toMatchObject({ "data-testid": "layers-panel", "data-editor-wheel-scope": "layers" });
  });

  it("has one Tab stop: the first selected row shown, else the first", () => {
    const stops = (host) => rowsOf(host).filter(({ focusable }) => focusable).map(({ row }) => row.id);
    expect(stops(panel())).toEqual(["artboard"]);
    expect(stops(panel({ selectedIds: new Set(["a", "s"]) }))).toEqual(["s"]);
    expect(focusableId([], new Set())).toBeNull();
  });

  it("puts the export's size on the artboard's row only", () => {
    expect(rowsOf(panel()).map(({ size }) => size)).toEqual(["6000 × 4500", null, null, null, null]);
  });

  it("gives the photo's picture to the photo's row only", () => {
    const photoThumb = { key: "k", ready: true, make: () => null, onDrawn: () => {} };
    expect(rowsOf(panel({ photoThumb })).map(({ row, thumb }) => [row.id, thumb])).toEqual([
      ["artboard", null], ["frame", null], ["photo", photoThumb], ["s", null], ["a", null],
    ]);
    expect(rowProps(panel(), "photo").thumb).toBeNull();
  });

  it("selects the row clicked; ⇧, ⌘ or Ctrl adds it or takes it away", () => {
    const onSelectionChange = vi.fn();
    const host = panel({ selectedIds: new Set(["a"]), onSelectionChange });
    rowProps(host, "s").onSelect({});
    expect(onSelectionChange).toHaveBeenLastCalledWith(new Set(["s"]));
    for (const mod of ["shiftKey", "metaKey", "ctrlKey"]) {
      expect(togglesSelection({ [mod]: true })).toBe(true);
      rowProps(host, "s").onSelect({ [mod]: true });
      const toggle = onSelectionChange.mock.lastCall[0];
      expect(toggle(new Set(["a"]))).toEqual(new Set(["a", "s"]));
      expect(toggle(new Set(["a", "s"]))).toEqual(new Set(["a"]));
    }
    expect(togglesSelection({ altKey: true })).toBe(false);
  });

  it("opens an instance whose element is selected on the canvas, once: closed again, it stays closed", () => {
    const host = panel();
    expect(rowsOf(host).some(({ row }) => row.kind === "element")).toBe(false);
    const selected = new Set(["frame/model"]);
    host.render({ selectedIds: selected });
    host.render();
    const elements = rowsOf(host).filter(({ row }) => row.kind === "element");
    expect(elements.map(({ row }) => row.id)).toContain("frame/model");
    expect(rowProps(host, "frame/model")).toMatchObject({ selected: true, focusable: true });
    rowProps(host, "frame").onToggleOpen();
    host.render();
    expect(rowsOf(host).some(({ row }) => row.kind === "element")).toBe(false);
    host.render({ layout: { ...host.props.layout } });
    expect(rowsOf(host).some(({ row }) => row.kind === "element")).toBe(false);
    // Selected anew, it opens again.
    host.render({ selectedIds: new Set(["frame/model"]) });
    expect(rowsOf(host).some(({ row }) => row.kind === "element")).toBe(true);
  });

  it("dims a hidden row, and what is in one", () => {
    const host = panel({ ...edited((doc) => setShown(doc, ["frame", "s"], false)), selectedIds: new Set(["frame/model"]) });
    host.render();
    const dim = rowsOf(host).filter(({ dimmed }) => dimmed).map(({ row }) => row.id);
    expect(dim).toEqual(expect.arrayContaining(["frame", "frame/model", "s"]));
    expect(dim).not.toContain("a");
    expect(dimmedIds([])).toEqual(new Set());
  });

  it("has a group's row, closed; its arrow opens it, and what is in a group that is hidden or locked is dimmed or locked with it", () => {
    const inGroups = (change = (doc) => doc) => edited((doc) => change(gathered(doc, ["a", "s"], createGroup({ id: "g" }))));
    const host = panel(inGroups());
    expect(rowsOf(host).map(({ row }) => row.id)).toEqual(["artboard", "frame", "photo", "g"]);
    rowProps(host, "g").onToggleOpen();
    host.render();
    expect(rowsOf(host).map(({ row }) => row.id)).toEqual(["artboard", "frame", "photo", "g", "s", "a"]);
    host.render(inGroups((doc) => setLocked(setShown(doc, ["g"], false), ["g"], true)));
    const which = (key) => rowsOf(host).filter((props) => props[key]).map(({ row }) => row.id);
    expect([which("dimmed"), which("locked")]).toEqual([["g", "s", "a"], ["g", "s", "a"]]);
  });

  it("says to a screen reader which one of how many each row is, of those in its parent", () => {
    const host = panel({ ...edited((doc) => gathered(doc, ["s"], createGroup({ id: "g" }))), selectedIds: new Set(["s"]) });
    host.render();
    expect(rowsOf(host).map(({ row, position }) => [row.id, position.at, position.of])).toEqual([
      ["artboard", 1, 1], ["frame", 1, 2], ["photo", 2, 2], ["g", 1, 2], ["s", 1, 1], ["a", 2, 2],
    ]);
  });

  it("⇧ or ⌘ adds a group in place of what is in it that was selected, and one in it in place of the group", () => {
    const onSelectionChange = vi.fn();
    const host = panel({ ...edited((doc) => gathered(doc, ["a", "s"], createGroup({ id: "g" }))), selectedIds: new Set(["s"]), onSelectionChange });
    host.render();
    const after = (id, ...was) => {
      rowProps(host, id).onSelect({ shiftKey: true });
      return onSelectionChange.mock.lastCall[0](new Set(was));
    };
    expect(after("g", "s", "a", "photo")).toEqual(new Set(["photo", "g"]));
    expect(after("a", "g", "frame")).toEqual(new Set(["frame", "a"]));
    expect(after("a", "s")).toEqual(new Set(["s", "a"]));
  });

  it("in the Split tool shows every row locked, its buttons not to be pressed", () => {
    const rows = rowsOf(panel({ frozen: true }));
    expect(rows.every(({ locked, frozen }) => locked && frozen)).toBe(true);
    expect(rowsOf(panel()).some(({ locked }) => locked)).toBe(false);
  });

  // D2: what is selected still changes there, and the right card follows (onPick).
  it("in the Split tool still picks a row clicked, ⇧ clicked or walked to with ↓", () => {
    const onPick = vi.fn();
    const host = panel({ frozen: true, selectedIds: new Set(["a"]), onPick });
    rowProps(host, "s").onSelect({});
    expect(onPick).toHaveBeenLastCalledWith(new Set(["s"]));
    rowProps(host, "frame").onSelect({ shiftKey: true });
    expect(onPick.mock.lastCall[0](new Set(["a"]))).toEqual(new Set(["a", "frame"]));
    const event = pressOnRow(host, "s", "ArrowDown");
    expect(onPick).toHaveBeenLastCalledWith(new Set(["a"]));
    expect([onPick.mock.calls.length, event.preventDefault.mock.calls.length]).toEqual([3, 1]);
  });

  it("shows what is in a template that is locked locked too", () => {
    const host = panel({ ...edited((doc) => setLocked(doc, ["frame"], true)), selectedIds: new Set(["frame/model"]) });
    host.render();
    const elements = rowsOf(host).filter(({ row }) => row.kind === "element");
    expect(elements.length).toBeGreaterThan(0);
    expect(elements.every(({ locked, row }) => locked && row.lockedBy === "frame")).toBe(true);
    expect(rowsOf(host).filter(({ locked }) => locked).map(({ row }) => row.id)).toEqual(["frame", ...elements.map(({ row }) => row.id)]);
  });

  it("says which row the pointer is over, and passes on what its buttons and its own are for", () => {
    const [onHover, onShow, onLock, onCollapse] = [vi.fn(), vi.fn(), vi.fn(), vi.fn()];
    const host = panel({ onHover, onShow, onLock, onCollapse });
    rowProps(host, "s").onHover(true);
    rowProps(host, "s").onShow();
    rowProps(host, "a").onLock();
    click(elementsOf(host.tree).find((el) => el.props["data-testid"] === "layers-panel-collapse"));
    expect([onHover.mock.calls, onShow.mock.calls, onLock.mock.calls, onCollapse.mock.calls.length]).toEqual([[["s", true]], [["s"]], [["a"]], 1]);
  });

  it("collapsed, is only the button that opens it, in the same corner: no rows", () => {
    const onOpen = vi.fn();
    const host = panel({ shown: false, onOpen });
    expect(rowsOf(host)).toEqual([]);
    expect(host.tree.props).toMatchObject({ "data-testid": "layers-panel-open", "aria-label": "layers.expand" });
    expect(host.tree.props.style).toEqual({ left: 8, top: 8 });
    // A button's corners, not the card's.
    expect(host.tree.props.className).toContain("!rounded-md");
    click(host.tree);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("has no rows before the photo's edit has begun", () => {
    expect(rowsOf(panel({ doc: null }))).toEqual([]);
  });
});

// A row's box on the screen, 30 px high from `top`, for a drag over it.
const dragEvent = (clientY, top = 100) => ({
  clientY, preventDefault: vi.fn(), dataTransfer: { setData: vi.fn() }, currentTarget: { getBoundingClientRect: () => ({ top, height: 30 }) },
});

describe("naming a row", () => {
  it("a double click names it; the name typed is the row's, and it is a row again", () => {
    const onRename = vi.fn();
    const host = panel({ onRename });
    rowProps(host, "a").onBeginRename();
    host.render();
    expect(rowsOf(host).filter(({ renaming }) => renaming).map(({ row }) => row.id)).toEqual(["a"]);
    rowProps(host, "a").onRename("Title");
    host.render();
    expect(onRename.mock.calls).toEqual([["a", "Title"]]);
    expect(rowsOf(host).some(({ renaming }) => renaming)).toBe(false);
    rowProps(host, "a").onBeginRename();
    host.render();
    rowProps(host, "a").onCancelRename();
    host.render();
    expect([onRename.mock.calls.length, rowsOf(host).some(({ renaming }) => renaming)]).toEqual([1, false]);
  });

  it("not the artboard, an element of a template, nor any row in the Split tool", () => {
    const host = panel({ selectedIds: new Set(["frame/model"]) });
    host.render();
    for (const id of ["artboard", "frame/model"]) rowProps(host, id).onBeginRename();
    host.render();
    expect(rowsOf(host).some(({ renaming }) => renaming)).toBe(false);
    host.render({ frozen: true });
    rowProps(host, "a").onBeginRename();
    host.render();
    expect(rowsOf(host).some(({ renaming }) => renaming)).toBe(false);
  });

  it("Return on a row the keyboard is on names it", () => {
    const host = panel();
    const event = pressOnRow(host, "s", "F2");
    expect(rowsOf(host).filter(({ renaming }) => renaming).map(({ row }) => row.id)).toEqual(["s"]);
    expect(event.preventDefault).toHaveBeenCalled();
  });
});

describe("the keys on a row", () => {
  afterEach(() => {
    keys.owns = true;
  });

  it("are the tree's: ↓ goes to the next row, and selects it", () => {
    const onSelectionChange = vi.fn();
    const event = pressOnRow(panel({ onSelectionChange }), "s", "ArrowDown");
    expect(onSelectionChange.mock.calls).toEqual([[new Set(["a"])]]);
    expect(event.preventDefault).toHaveBeenCalled();
  });

  // Its menu, opened from the keys, takes no focus: it is still on the row.
  it("are not, while something is open over the editor: the row's menu", () => {
    keys.owns = false;
    const onSelectionChange = vi.fn();
    const host = panel({ onSelectionChange });
    for (const key of ["ArrowDown", "ArrowUp", "F2", "Enter"]) {
      const event = pressOnRow(host, "s", key);
      expect(event.preventDefault).not.toHaveBeenCalled();
    }
    expect(onSelectionChange).not.toHaveBeenCalled();
    expect(rowsOf(host).some(({ renaming }) => renaming)).toBe(false);
  });
});

describe("where the keyboard's focus goes", () => {
  const rows = ["artboard", "frame", "photo", "s", "a"].map((id) => ({ id }));
  const on = (id) => {
    const at = rows.findIndex((row) => row.id === id);
    return { id, below: rows.slice(at + 1).map((row) => row.id), above: rows.slice(0, at).reverse().map((row) => row.id) };
  };
  const without = (...ids) => rows.filter(({ id }) => !ids.includes(id));
  const NONE = new Set();

  it("back to a row a key moved, where it was lost", () => {
    expect(refocusOf(rows, on("s"), true, NONE)).toEqual({ id: "s", select: false });
    expect(refocusOf(rows, on("s"), false, NONE)).toBeNull();
    expect(refocusOf(rows, null, true, NONE)).toBeNull();
  });

  it("from a row deleted to the next one still there, else the one above it, and selects it", () => {
    expect(refocusOf(without("s"), on("s"), true, NONE)).toEqual({ id: "a", select: true });
    expect(refocusOf(without("s", "a"), on("s"), true, NONE)).toEqual({ id: "photo", select: true });
    expect(refocusOf(without("a"), on("a"), true, NONE)).toEqual({ id: "s", select: true });
    expect(refocusOf(without("frame", "s"), on("frame"), true, NONE)).toEqual({ id: "photo", select: true });
    expect(refocusOf([], on("a"), true, NONE)).toBeNull();
  });

  // A row grouped, or a group undone: what is selected is what that made.
  it("from a row that is gone to the first that is selected, selecting nothing; not from one still there", () => {
    const grouped = [...without("s", "a"), { id: "g" }];
    expect(refocusOf(grouped, on("s"), true, new Set(["g"]))).toEqual({ id: "g", select: false });
    expect(refocusOf(rows, { id: "g", below: [], above: ["photo"] }, true, new Set(["a", "s"]))).toEqual({ id: "s", select: false });
    expect(refocusOf(rows, on("a"), true, new Set(["s"]))).toEqual({ id: "a", select: false });
    // Nor one that is not listed, nor where the focus was not lost.
    expect(refocusOf(without("s"), on("s"), true, new Set(["gone"]))).toEqual({ id: "a", select: true });
    expect(refocusOf(grouped, on("s"), false, new Set(["g"]))).toBeNull();
  });
});

describe("a row dragged", () => {
  afterEach(() => vi.unstubAllGlobals());
  const lines = (host) => rowsOf(host).filter(({ dropLine }) => dropLine).map(({ row, dropLine }) => [row.id, dropLine]);
  function dragged(id, over, clientY, props) {
    vi.stubGlobal("window", { addEventListener: vi.fn(), removeEventListener: vi.fn() });
    const onMove = vi.fn();
    const host = panel({ onMove, ...props });
    rowProps(host, id).onDragStart(dragEvent(0));
    const event = dragEvent(clientY);
    rowProps(host, over).onDragOver(event);
    host.render();
    return { host, onMove, event, drop: () => rowProps(host, over).onDrop(dragEvent(clientY)) };
  }

  it("over the upper half of a sibling, goes above it: the line is there, and it is dropped right over that one", () => {
    const { host, onMove, event, drop } = dragged("a", "s", 105);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(lines(host)).toEqual([["s", "above"]]);
    drop();
    host.render();
    expect(onMove.mock.calls).toEqual([[["a"], { parentId: "photo", above: "s" }]]);
    expect(rowsOf(host).some(({ dropLine }) => dropLine)).toBe(false);
  });

  it("where it can't go, or where it would stay, has no line and is not dropped", () => {
    for (const [id, over, y] of [["a", "frame", 105], ["frame", "photo", 125], ["a", "s", 125]]) {
      const { host, onMove, event, drop } = dragged(id, over, y);
      expect([event.preventDefault.mock.calls.length, rowsOf(host).some(({ dropLine }) => dropLine)]).toEqual([0, false]);
      drop();
      expect(onMove).not.toHaveBeenCalled();
    }
  });

  it("an instance dragged under the photo can't go; above the photo is where it is", () => {
    const { onMove, host } = dragged("frame", "photo", 125);
    rowProps(host, "photo").onDrop(dragEvent(125));
    expect(onMove).not.toHaveBeenCalled();
  });

  // Every row over every other, on both halves, where only siblings can go: what they are
  // then, by hand. Anything not here is nowhere.
  it("goes only where it is said it can, above the photo and not under it", () => {
    const { doc, layout } = edited((now) => setBoardChildren(now, [...boardOf(now).children, createTextLayer({ id: "own", text: "own", fontSize: 0.1, place: AT })]));
    const BOARD = "photo own frame";
    const PHOTO = "s a";
    const EXPECTED = {
      "own frame below": BOARD, "own photo above": BOARD, "frame own above": BOARD, "a s above": "s a", "s a below": PHOTO,
      // On top of the artboard's or the photo's own, dropped on its row.
      "frame artboard below": BOARD, "a photo below": PHOTO,
    };
    const rows = ["artboard", "own", "frame", "photo", "s", "a"];
    vi.stubGlobal("window", { addEventListener: vi.fn(), removeEventListener: vi.fn() });
    const onMove = vi.fn();
    const host = panel({ doc, layout, onMove });
    expect(rowsOf(host).map(({ row }) => row.id)).toEqual(rows);
    for (const id of rows) {
      for (const over of rows) {
        for (const [half, y] of [["above", 105], ["below", 125]]) {
          onMove.mockClear();
          rowProps(host, id).onDragStart(dragEvent(0));
          rowProps(host, over).onDrop(dragEvent(y));
          const [ids, to] = onMove.mock.lastCall ?? [];
          const order = to ? childrenOf(moveSiblings(doc, ids, to), to.parentId).map((node) => node.id).join(" ") : null;
          expect(order, `${id} ${over} ${half}`).toBe(EXPECTED[`${id} ${over} ${half}`] ?? null);
        }
      }
    }
  });

  it("one that is selected takes all that is with it, each thing once; one that is not goes alone", () => {
    const inGroups = edited((doc) => gathered(doc, ["s"], createGroup({ id: "g" })));
    const allows = vi.fn(() => true);
    const selectedIds = new Set(["g", "s", "a"]);
    const { onMove, drop } = dragged("a", "frame", 105, { ...inGroups, selectedIds, allows });
    drop();
    expect(onMove.mock.calls).toEqual([[["a", "g"], { parentId: "artboard", above: "frame" }]]);
    const alone = dragged("a", "frame", 105, { ...inGroups, selectedIds: new Set(["g", "s"]), allows });
    alone.drop();
    expect(alone.onMove.mock.calls).toEqual([[["a"], { parentId: "artboard", above: "frame" }]]);
    // All of them, or none: they are not all of one parent.
    const mixed = dragged("a", "s", 105, { selectedIds: new Set(["a", "frame"]) });
    mixed.drop();
    expect([lines(mixed.host), mixed.onMove.mock.calls]).toEqual([[], []]);
  });

  it("over the middle of a group, or anywhere lower than that of the photo or the artboard, goes into it: the whole row says so", () => {
    const inGroups = edited((doc) => gathered(doc, ["s"], createGroup({ id: "g" })));
    const allows = () => true;
    for (const [over, y, line, to] of [
      ["g", 105, "above", { parentId: "photo", above: "g" }], ["g", 115, "into", { parentId: "g", above: "s" }], ["g", 125, "below", { parentId: "photo", above: "a" }],
      ["photo", 105, "above", { parentId: "artboard", above: null }], ["photo", 115, "into", { parentId: "photo", above: "g" }],
      ["photo", 125, "into", { parentId: "photo", above: "g" }], ["artboard", 125, "into", { parentId: "artboard", above: "frame" }],
    ]) {
      const { host, onMove, drop } = dragged("frame", over, y, { ...inGroups, allows });
      expect(lines(host), `${over} ${y}`).toEqual([[over, line]]);
      drop();
      expect(onMove.mock.lastCall, `${over} ${y}`).toEqual([["frame"], to]);
    }
    // Where only siblings can go, what is in a group stays in it, and nothing else goes there.
    expect(lines(dragged("a", "g", 115, inGroups).host)).toEqual([]);
  });

  it("asks whether it can go there once for each part of a row it is over", () => {
    const allows = vi.fn(() => false);
    const { host } = dragged("a", "frame", 105, { allows });
    const over = (y) => {
      rowProps(host, "frame").onDragOver(dragEvent(y));
      host.render();
      return allows.mock.calls.length;
    };
    expect([over(106), over(107), over(125), over(126), over(106)]).toEqual([1, 1, 2, 2, 3]);
  });

  it("a drag that is not of a row is not the panel's", () => {
    const host = panel();
    const event = dragEvent(105);
    rowProps(host, "s").onDragOver(event);
    rowProps(host, "s").onDrop(event);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });
});

describe("the menu on a row", () => {
  const menuOf = (host) => elementsOf(host.tree).find((el) => el.type === LayerMenu);
  const rightClick = (x = 40, y = 50) => ({ clientX: x, clientY: y, currentTarget: { getBoundingClientRect: () => ({ left: 0, bottom: 0 }) } });

  it("on a row not selected, selects it and is for it alone; on a selected one, for what is selected", () => {
    const [onAction, onSelectionChange] = [vi.fn(), vi.fn()];
    const host = panel({ onAction, onSelectionChange, selectedIds: new Set(["a", "s"]), canPaste: () => true });
    rowProps(host, "frame").onMenu(rightClick());
    host.render();
    expect(onSelectionChange).toHaveBeenLastCalledWith(new Set(["frame"]));
    expect(menuOf(host).props).toMatchObject({ x: 40, y: 50 });
    menuOf(host).props.onAction("toggleVisible");
    expect(onAction).toHaveBeenLastCalledWith("toggleVisible", ["frame"]);
    rowProps(host, "a").onMenu(rightClick());
    host.render();
    menuOf(host).props.onAction("delete");
    expect(onAction).toHaveBeenLastCalledWith("delete", ["s", "a"]);
    expect(menuOf(host).props.state.can.paste).toBe(true);
    menuOf(host).props.onClose();
    host.render();
    expect(menuOf(host)).toBeUndefined();
  });

  it("is for what is selected in a group that is closed too", () => {
    const onAction = vi.fn();
    const host = panel({ ...edited((doc) => gathered(doc, ["s"], createGroup({ id: "g" }))), onAction, selectedIds: new Set(["s", "a"]) });
    host.render();
    rowProps(host, "g").onToggleOpen();
    host.render();
    expect(rowProps(host, "s")).toBeUndefined();
    rowProps(host, "a").onMenu(rightClick());
    host.render();
    menuOf(host).props.onAction("delete");
    expect(onAction).toHaveBeenLastCalledWith("delete", ["a", "s"]);
  });

  it("Rename names the row it is on", () => {
    const host = panel({ onAction: vi.fn() });
    rowProps(host, "s").onMenu(rightClick());
    host.render();
    menuOf(host).props.onAction("rename");
    host.render();
    expect(rowsOf(host).filter(({ renaming }) => renaming).map(({ row }) => row.id)).toEqual(["s"]);
  });

  it("from the keys, is by the row", () => {
    const host = panel({ onAction: vi.fn() });
    rowProps(host, "s").onMenu({ clientX: 0, clientY: 0, currentTarget: { getBoundingClientRect: () => ({ left: 10, bottom: 90 }) } });
    host.render();
    expect(menuOf(host).props).toMatchObject({ x: 34, y: 90 });
  });

  it("is none in the Split tool", () => {
    const host = panel({ onAction: vi.fn(), frozen: true });
    rowProps(host, "s").onMenu(rightClick());
    host.render();
    expect(menuOf(host)).toBeUndefined();
  });

  it("says what can be done to these rows", () => {
    const { doc } = edited();
    const canCopy = (ids) => ids.includes("a");
    const stateOf = (now, ids, canPaste = false) => menuStateOf(now, ids, ids[0], canPaste, canCopy, anyAction);
    expect(stateOf(doc, ["a"])).toEqual({
      actions: { group: null, ungroup: null, detach: null }, hides: true, locks: true, can: { rename: true, forward: true, backward: false, copy: true, paste: false, delete: true },
    });
    const locked = setLocked(setShown(doc, ["s"], false), ["s"], true);
    expect(stateOf(locked, ["s"], true)).toMatchObject({ hides: false, locks: false, can: { forward: false, backward: true, copy: false, paste: true } });
    expect(stateOf(doc, ["photo"])).toEqual({
      actions: { group: null, ungroup: null, attach: null }, hides: null, locks: null, can: { rename: true, forward: false, backward: false, copy: false, paste: false, delete: false },
    });
    expect(stateOf(doc, ["artboard"]).can).toMatchObject({ rename: false, delete: false });
    expect(stateOf(doc, ["frame/model"]).can).toMatchObject({ rename: false, delete: true });
    expect(stateOf(doc, ["frame"]).can).toMatchObject({ rename: true, delete: true });
  });

  // Attach and Detach have one place: Detach where all of them are on the photo.
  it("has what its caller says of grouping, and of going over to the photo or off it; Detach Frame on the template's row", () => {
    const { doc } = edited((now) => gathered(now, ["s"], createGroup({ id: "g" })));
    const actionsOf = vi.fn(() => ({ group: null, ungroup: "noGroup", attach: "wash", detach: "none", detachFrame: "camera" }));
    const actions = (ids, id = ids[0]) => menuStateOf(doc, ids, id, false, null, actionsOf).actions;
    const both = { group: null, ungroup: "noGroup" };
    expect(actions(["g", "a"])).toEqual({ ...both, detach: "none" });
    expect(actionsOf.mock.lastCall).toEqual([["g", "a"]]);
    expect(actions(["s"])).toEqual({ ...both, detach: "none" });
    for (const id of ["photo", "artboard", "frame/model"]) expect(actions([id]), id).toEqual({ ...both, attach: "wash" });
    expect(actions(["frame"])).toEqual({ ...both, attach: "wash", detachFrame: "camera" });
    // On both sides: those on the artboard can go over.
    expect(actions(["frame", "a"], "a")).toEqual({ ...both, attach: "wash" });
  });

  it("passes them on to the menu, for all that is selected", () => {
    const actionsOf = vi.fn(() => ({ group: null, ungroup: null, attach: null, detach: "deep", detachFrame: null }));
    const host = panel({ onAction: vi.fn(), actionsOf, selectedIds: new Set(["a", "s"]) });
    rowProps(host, "s").onMenu(rightClick());
    host.render();
    expect(menuOf(host).props.state.actions).toEqual({ group: null, ungroup: null, detach: "deep" });
    expect(actionsOf.mock.lastCall).toEqual([["s", "a"]]);
  });

  it("saves a new version from the photo's row, as its panel says that can be done; not where nothing is saved", () => {
    const onAction = vi.fn();
    const stateOn = (id, props) => {
      const host = panel({ onAction, ...props });
      rowProps(host, id).onMenu(rightClick());
      host.render();
      return { state: menuOf(host).props.state, choose: menuOf(host).props.onAction };
    };
    const newVersion = { onSave() {}, disabled: true, reason: "Nothing to save", busy: false };
    const { state, choose } = stateOn("photo", { newVersion });
    expect(state.newVersion).toBe(newVersion);
    choose("newVersion");
    expect(onAction.mock.calls).toEqual([["newVersion", ["photo"]]]);
    for (const id of ["artboard", "frame", "a"]) expect(stateOn(id, { newVersion }).state, id).not.toHaveProperty("newVersion");
    expect(stateOn("photo").state).not.toHaveProperty("newVersion");
  });

  // One rule, the history's (editHistory.copiesOf): what a Copy would copy nothing of is
  // not offered.
  it("offers Copy where the edit's history copies something: not of an element hidden, nor of the template", () => {
    const h = history();
    const canCopy = (ids) => h.copiesOf(ids).length > 0;
    const copies = (ids) => menuStateOf(h.live.doc, ids, ids[0], false, canCopy, anyAction).can.copy;
    expect([copies(["a"]), copies(["s"]), copies(["frame/model"]), copies(["frame"]), copies(["photo", "artboard"])]).toEqual([true, true, true, false, false]);
    h.command((doc) => setShown(doc, ["frame/model"], false));
    expect([copies(["frame/model"]), copies(["frame/model", "a"])]).toEqual([false, true]);
    // Shown again, in a template that is hidden.
    h.command((doc) => setShown(doc, ["frame/model"], true));
    expect(copies(["frame/model"])).toBe(true);
    h.command((doc) => setShown(doc, ["frame"], false));
    expect(copies(["frame/model"])).toBe(false);
  });

  it("passes on to the menu whether these can be copied", () => {
    const canCopy = vi.fn(() => true);
    const host = panel({ onAction: vi.fn(), canCopy });
    rowProps(host, "s").onMenu(rightClick());
    host.render();
    expect([menuOf(host).props.state.can.copy, canCopy.mock.lastCall]).toEqual([true, [["s"]]]);
  });
});
