// A row of the layers panel: what it says of its layer, and what its parts do.

import { Image, Layers } from "lucide-react";
import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import InlineEdit from "../../InlineEdit";
import LayerRow from "./LayerRow";
import PhotoThumb from "./PhotoThumb";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));

const t = (key, options) => (options?.name ? `${key} ${options.name}` : key);
const NO_MARKS = { lut: false, depth: false, z: null };
const row = (fields) => ({
  id: "a", kind: "text", type: "text", icon: "text", parentId: "photo", depth: 2, name: null, label: "Tokyo",
  visible: true, locked: false, draggable: true, hasChildren: false, expanded: false, marks: NO_MARKS, ...fields,
});
const ARTBOARD = row({ id: "artboard", kind: "artboard", type: null, icon: "artboard", parentId: null, depth: 0, label: "Artboard", draggable: false, hasChildren: true, expanded: true });
const PHOTO = row({ id: "photo", kind: "image", type: "image", icon: "photo", parentId: "artboard", depth: 1, label: "Photo", draggable: false, hasChildren: true, expanded: true });
const INSTANCE = row({ id: "frame", kind: "instance", type: "instance", icon: "frame", parentId: "artboard", depth: 1, label: "Frame · Bar", hasChildren: true });
const GROUP = row({ id: "g", kind: "group", type: "group", icon: "group", parentId: "artboard", depth: 1, label: "Group", auto: "Group", hasChildren: true });
const ELEMENT = row({ id: "frame/model", kind: "element", parentId: "frame", draggable: false, label: "EOS R5" });

const shown = (props) => hookHost(LayerRow, { t, ...props }).tree;
// A row's button as it is drawn (it is a component of its own, which is not rendered here).
const button = (tree, testId) => {
  const element = elementsOf(tree).find((el) => el.props.testId === testId);
  return element && element.type(element.props);
};
const click = () => ({ stopPropagation: vi.fn() });

describe("a row", () => {
  it("is a tree item of its level, selected or not, and the tree's one Tab stop only where it is told", () => {
    const tree = shown({ row: row(), selected: true });
    expect(tree.props).toMatchObject({
      role: "treeitem", "aria-level": 3, "aria-selected": true, tabIndex: -1,
      "data-layer-row": "a", "data-layer-id": "a", "data-layer-kind": "text", "data-layer-depth": 2, "data-layer-parent": "photo",
    });
    expect(tree.props["aria-expanded"]).toBeUndefined();
    expect(shown({ row: row(), focusable: true }).props.tabIndex).toBe(0);
    expect(shown({ row: ARTBOARD }).props).toMatchObject({ "aria-level": 1, "aria-expanded": true, "data-testid": "artboard-row" });
    expect(shown({ row: ARTBOARD }).props["data-layer-parent"]).toBeUndefined();
  });

  // layerTree.js names them. One this has none for would get the layers' own.
  it("has an icon for each thing the tree says a row shows: a picture's and a logo's the photo's", () => {
    const drawn = (icon) => elementsOf(shown({ row: row({ icon }) })).map((el) => el.type);
    for (const icon of ["artboard", "photo", "text", "image", "logo", "overlay", "frame", "group"]) expect(drawn(icon), icon).not.toContain(Layers);
    for (const icon of ["photo", "image", "logo"]) expect(drawn(icon), icon).toContain(Image);
  });

  it("can be dragged where the tree says: what is attached, the instance; not an element, the photo or the artboard", () => {
    expect([row(), INSTANCE, GROUP, ELEMENT, PHOTO, ARTBOARD].map((r) => shown({ row: r }).props.draggable)).toEqual([true, true, true, false, false, false]);
  });

  it("dragged, gives up the focus its press gave it", () => {
    const blur = vi.fn();
    shown({ row: row() }).props.onDragEnd({ currentTarget: { blur } });
    expect(blur).toHaveBeenCalledTimes(1);
  });

  it("of the artboard and the photo has no buttons, which are neither hidden nor locked", () => {
    for (const r of [ARTBOARD, PHOTO]) {
      const tree = shown({ row: r });
      expect([button(tree, "layer-visibility"), button(tree, "layer-lock")]).toEqual([undefined, undefined]);
    }
    expect(button(shown({ row: row() }), "layer-visibility")).toBeDefined();
    expect(button(shown({ row: ELEMENT }), "layer-lock")).toBeDefined();
  });

  // A toggle (Lightbox.jsx too): its name stays, pressed says whether it is on, and only
  // the tooltip says what a click does.
  it("has its two buttons always there, named for what they turn on, pressed as it is hidden and locked, and out of the Tab order", () => {
    const plain = shown({ row: row() });
    expect(button(plain, "layer-visibility").props).toMatchObject({ "aria-pressed": false, tabIndex: -1, "aria-label": "layers.hide Tokyo", title: "layers.hide Tokyo" });
    expect(button(plain, "layer-lock").props).toMatchObject({ "aria-pressed": false, tabIndex: -1, "aria-label": "layers.lock Tokyo", title: "layers.lock Tokyo" });
    const hidden = shown({ row: row({ visible: false, locked: true }) });
    expect(button(hidden, "layer-visibility").props).toMatchObject({ "aria-pressed": true, "aria-label": "layers.hide Tokyo", title: "layers.show Tokyo" });
    expect(button(hidden, "layer-lock").props).toMatchObject({ "aria-pressed": true, "aria-label": "layers.lock Tokyo", title: "layers.unlock Tokyo" });
  });

  // Locked with its template (layerTree's lockedBy): a click would lock it on its own.
  it("in a template that is locked shows it locked, its lock not to be pressed", () => {
    const onLock = vi.fn();
    const tree = shown({ row: { ...ELEMENT, lockedBy: "frame" }, locked: true, onLock });
    expect(button(tree, "layer-lock").props).toMatchObject({ "aria-pressed": true, "aria-disabled": true });
    expect(button(tree, "layer-visibility").props["aria-disabled"]).toBeUndefined();
    button(tree, "layer-lock").props.onClick(click());
    expect(onLock).not.toHaveBeenCalled();
    button(shown({ row: ELEMENT, onLock }), "layer-lock").props.onClick(click());
    expect(onLock).toHaveBeenCalledTimes(1);
  });

  it("a button does what it is for and does not select the row", () => {
    const onShow = vi.fn();
    const onLock = vi.fn();
    const tree = shown({ row: row(), onShow, onLock });
    const event = click();
    button(tree, "layer-visibility").props.onClick(event);
    button(tree, "layer-lock").props.onClick(click());
    expect([onShow.mock.calls.length, onLock.mock.calls.length, event.stopPropagation.mock.calls.length]).toEqual([1, 1, 1]);
  });

  it("in the Split tool is locked, and its buttons can't be pressed", () => {
    const onShow = vi.fn();
    const tree = shown({ row: row(), locked: true, frozen: true, onShow });
    expect(button(tree, "layer-lock").props).toMatchObject({ "aria-pressed": true, "aria-disabled": true });
    expect(button(tree, "layer-visibility").props["aria-disabled"]).toBe(true);
    button(tree, "layer-visibility").props.onClick(click());
    expect(onShow).not.toHaveBeenCalled();
    // Each says why, hidden or shown, locked or not.
    for (const fields of [{}, { visible: false, locked: true }]) {
      const frozen = shown({ row: row(fields), locked: true, frozen: true });
      expect(["layer-visibility", "layer-lock"].map((id) => button(frozen, id).props.title)).toEqual(["layers.lockedInSplit", "layers.lockedInSplit"]);
    }
    // Out of it, what a click does.
    expect(["layer-visibility", "layer-lock"].map((id) => button(shown({ row: row() }), id).props.title)).toEqual(["layers.hide Tokyo", "layers.lock Tokyo"]);
  });

  it("says which one it is of how many in its parent", () => {
    expect(shown({ row: row(), position: { at: 2, of: 5 } }).props).toMatchObject({ "aria-posinset": 2, "aria-setsize": 5 });
  });

  it("of a group is named as one for a screen reader where it has a name of its own, which its icon alone says", () => {
    const unseen = (r) => elementsOf(shown({ row: r })).filter((el) => el.props.className === "sr-only").map((el) => el.props.children);
    expect(unseen({ ...GROUP, label: "Title", name: "Title" })).toEqual(["Group"]);
    for (const r of [GROUP, row({ name: "Title", label: "Title", auto: "Tokyo" })]) expect(unseen(r)).toEqual([]);
  });

  it("starts further in the deeper it is, as far as its name has room", () => {
    const start = (depth) => shown({ row: row({ depth }) }).props.style.paddingLeft;
    expect([0, 1, 2, 6].map(start)).toEqual([6, 20, 34, 90]);
    expect([7, 18].map(start)).toEqual([90, 90]);
    expect(shown({ row: row({ depth: 18 }) }).props["aria-level"]).toBe(19);
  });

  it.each([["an instance", INSTANCE], ["a group", GROUP]])("of %s has an arrow that opens and closes it, and selects nothing", (_what, OPENS) => {
    const onToggleOpen = vi.fn();
    const arrow = (tree) => elementsOf(tree).find((el) => el.type === "button" && el.props["aria-label"]?.startsWith("layers.") && !el.props["data-testid"]);
    const tree = shown({ row: OPENS, onToggleOpen });
    expect(tree.props["aria-expanded"]).toBe(false);
    expect(arrow(tree).props["aria-label"]).toBe("layers.expandRow");
    const event = click();
    arrow(tree).props.onClick(event);
    expect([onToggleOpen.mock.calls.length, event.stopPropagation.mock.calls.length]).toEqual([1, 1]);
    expect(arrow(shown({ row: { ...OPENS, expanded: true } })).props["aria-label"]).toBe("layers.collapseRow");
    for (const r of [ARTBOARD, PHOTO, row(), ELEMENT, { ...OPENS, hasChildren: false }]) expect(arrow(shown({ row: r }))).toBeUndefined();
  });

  it("selects with the click it was given, and says when the pointer is over it", () => {
    const onSelect = vi.fn();
    const onHover = vi.fn();
    const tree = shown({ row: row(), onSelect, onHover });
    const event = { metaKey: true };
    tree.props.onClick(event);
    tree.props.onPointerEnter();
    tree.props.onPointerLeave();
    expect(onSelect).toHaveBeenCalledWith(event);
    expect(onHover.mock.calls).toEqual([[true], [false]]);
  });

  it("marks the photo's LUT and depth, and how deep what is attached goes", () => {
    const words = (tree) => elementsOf(tree).map((el) => el.props.title).filter(Boolean);
    expect(words(shown({ row: { ...PHOTO, marks: { lut: true, depth: true, z: null } } }))).toEqual(expect.arrayContaining(["layers.marks.lut", "layers.marks.depth"]));
    const z = elementsOf(shown({ row: row({ marks: { ...NO_MARKS, z: 0.4 } }) })).find((el) => el.props.title === "layers.marks.z");
    expect(z.props.children).toEqual([40, "%"]);
  });

  it("says which one is the main photo, and of an added picture no such thing", () => {
    const main = (tree) => elementsOf(tree).find((el) => el.props["data-testid"] === "layer-main");
    expect(main(shown({ row: PHOTO })).props).toMatchObject({ children: "layers.marks.main", title: "layers.mainPhotoHint" });
    for (const r of [row(), row({ icon: "image" }), ARTBOARD, ELEMENT]) expect(main(shown({ row: r }))).toBeUndefined();
  });

  // 8.2: the photo's row has a picture of it. Each row keeps 20 px for what it is, so the
  // names line up.
  it("has 20 px for what it is: the photo's picture where it is given, its icon until then; an icon in the middle elsewhere", () => {
    const slot = (tree) => elementsOf(tree).find((el) => el.type === "span" && /(^| )w-5( |$)/.test(el.props.className ?? ""));
    const icon = (el) => expect(el.props.className).toMatch(/^h-3\.5 w-3\.5 flex-none /);
    const thumb = { key: "k", ready: true, make: () => null, onDrawn: vi.fn() };
    const picture = slot(shown({ row: PHOTO, thumb, dimmed: true })).props.children;
    expect(picture.type).toBe(PhotoThumb);
    expect(picture.props).toMatchObject({ source: thumb, onDrawn: thumb.onDrawn, dimmed: true });
    icon(picture.props.fallback);
    for (const [r, given] of [[PHOTO, null], [row(), thumb], [ARTBOARD, null], [ELEMENT, null]]) {
      const shownIcon = slot(shown({ row: r, thumb: given })).props.children;
      expect(shownIcon.type).not.toBe(PhotoThumb);
      icon(shownIcon);
    }
  });

  // Changed of its template: a dot with its name in its title, and no words a row's label
  // would be read with (150's labelOf reads the span that truncates).
  it("marks an element changed, and its instance, with a dot that says so and has no words", () => {
    const dot = (tree) => elementsOf(tree).find((el) => el.props.title === "layers.marks.changed");
    const marked = { ...NO_MARKS, changed: true };
    for (const [r, testId] of [[ELEMENT, "instance-override"], [INSTANCE, "instance-overridden"]]) {
      const shownDot = dot(shown({ row: { ...r, marks: marked } }));
      expect(shownDot.props).toMatchObject({ "data-testid": testId, "aria-label": "layers.marks.changed" });
      expect(shownDot.props.children).toBeUndefined();
      expect(shownDot.props.className).not.toContain("truncate");
      expect(dot(shown({ row: r }))).toBeUndefined();
    }
  });

  it("is named in place: a double click begins it, the field says the name it has and, empty, the one it would have", () => {
    const onBeginRename = vi.fn();
    shown({ row: row(), onBeginRename }).props.onDoubleClick();
    expect(onBeginRename).toHaveBeenCalledTimes(1);
    const [onRename, onCancelRename] = [vi.fn(), vi.fn()];
    const tree = shown({ row: row({ name: "Title", label: "Title", auto: "Tokyo" }), renaming: true, onRename, onCancelRename });
    const field = elementsOf(tree).find((el) => el.type === InlineEdit);
    expect(field.props).toMatchObject({ initial: "Title", placeholder: "Tokyo", allowEmpty: true, onConfirm: onRename, onCancel: onCancelRename });
    expect(elementsOf(tree).some((el) => el.props.children === "Title")).toBe(false);
    // Being named, it is not dragged, and a click in the field is the field's.
    expect(tree.props.draggable).toBe(false);
    const box = elementsOf(tree).find((el) => el.props.children === field);
    for (const name of ["onClick", "onDoubleClick", "onContextMenu"]) {
      const event = click();
      box.props[name](event);
      expect(event.stopPropagation).toHaveBeenCalledTimes(1);
    }
    shown({ row: row(), renaming: true, onBeginRename }).props.onDoubleClick();
    expect(onBeginRename).toHaveBeenCalledTimes(1);
  });

  it("in the Split tool is neither named nor dragged", () => {
    const onBeginRename = vi.fn();
    const tree = shown({ row: row(), frozen: true, onBeginRename });
    tree.props.onDoubleClick();
    expect([onBeginRename.mock.calls.length, tree.props.draggable]).toEqual([0, false]);
  });

  it("a right click opens its menu, not the page's", () => {
    const onMenu = vi.fn();
    const event = { preventDefault: vi.fn(), clientX: 4, clientY: 5 };
    shown({ row: row(), onMenu }).props.onContextMenu(event);
    expect([event.preventDefault.mock.calls.length, onMenu.mock.calls]).toEqual([1, [[event]]]);
  });

  it("draws the line where a row dragged over it goes, above or below it, or into it", () => {
    const line = (tree) => elementsOf(tree).find((el) => el.props["data-layer-drop-line"]);
    expect(line(shown({ row: row() }))).toBeUndefined();
    expect(line(shown({ row: row(), dropLine: "above" })).props.className).toContain("-top-px");
    expect(line(shown({ row: row(), dropLine: "below" })).props).toMatchObject({ "data-layer-drop-line": "below" });
    // It starts where the rows it goes among do; one that goes into this row is all around it.
    expect([PHOTO, row()].map((r) => line(shown({ row: r, dropLine: "above" })).props.style.left)).toEqual([20, 34]);
    expect(line(shown({ row: GROUP, dropLine: "into" })).props.className).toContain("inset-0");
    const handlers = { onDragStart: vi.fn(), onDragOver: vi.fn(), onDragLeave: vi.fn(), onDrop: vi.fn(), onDragEnd: vi.fn() };
    const tree = shown({ row: row(), ...handlers });
    for (const name of ["onDragStart", "onDragOver", "onDragLeave", "onDrop"]) expect(tree.props[name]).toBe(handlers[name]);
    tree.props.onDragEnd({ currentTarget: { blur: vi.fn() } });
    expect(handlers.onDragEnd).toHaveBeenCalledTimes(1);
  });
});
