// A row of the layers panel: what it says of its layer, and what its parts do.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import LayerRow from "./LayerRow";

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

  it("can be dragged where the tree says: what is attached, the instance; not an element, the photo or the artboard", () => {
    expect([row(), INSTANCE, ELEMENT, PHOTO, ARTBOARD].map((r) => shown({ row: r }).props.draggable)).toEqual([true, true, false, false, false]);
  });

  it("dragged, gives up the focus its press gave it", () => {
    const blur = vi.fn();
    shown({ row: row() }).props.onDragEnd({ currentTarget: { blur } });
    expect(blur).toHaveBeenCalledTimes(1);
  });

  it("of the artboard and the photo has no buttons, which are neither hidden nor locked; the artboard's says its size", () => {
    for (const r of [ARTBOARD, PHOTO]) {
      const tree = shown({ row: r, size: "6000 × 4000" });
      expect([button(tree, "layer-visibility"), button(tree, "layer-lock")]).toEqual([undefined, undefined]);
    }
    expect(elementsOf(shown({ row: ARTBOARD, size: "6000 × 4000" })).some((el) => el.props.children === "6000 × 4000")).toBe(true);
    expect(button(shown({ row: row() }), "layer-visibility")).toBeDefined();
    expect(button(shown({ row: ELEMENT }), "layer-lock")).toBeDefined();
  });

  it("has its two buttons always there, pressed as it is shown and locked, and out of the Tab order", () => {
    const plain = shown({ row: row() });
    expect(button(plain, "layer-visibility").props).toMatchObject({ "aria-pressed": true, tabIndex: -1, "aria-label": "layers.hide Tokyo" });
    expect(button(plain, "layer-lock").props).toMatchObject({ "aria-pressed": false, tabIndex: -1, "aria-label": "layers.lock Tokyo" });
    const hidden = shown({ row: row({ visible: false, locked: true }) });
    expect(button(hidden, "layer-visibility").props).toMatchObject({ "aria-pressed": false, "aria-label": "layers.show Tokyo" });
    expect(button(hidden, "layer-lock").props).toMatchObject({ "aria-pressed": true, "aria-label": "layers.unlock Tokyo" });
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
  });

  it("of an instance has an arrow that opens and closes it, and selects nothing", () => {
    const onToggleOpen = vi.fn();
    const arrow = (tree) => elementsOf(tree).find((el) => el.type === "button" && el.props["aria-label"]?.startsWith("layers.") && !el.props["data-testid"]);
    const tree = shown({ row: INSTANCE, onToggleOpen });
    expect(tree.props["aria-expanded"]).toBe(false);
    expect(arrow(tree).props["aria-label"]).toBe("layers.expandRow");
    const event = click();
    arrow(tree).props.onClick(event);
    expect([onToggleOpen.mock.calls.length, event.stopPropagation.mock.calls.length]).toEqual([1, 1]);
    expect(arrow(shown({ row: { ...INSTANCE, expanded: true } })).props["aria-label"]).toBe("layers.collapseRow");
    for (const r of [ARTBOARD, PHOTO, row(), ELEMENT]) expect(arrow(shown({ row: r }))).toBeUndefined();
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
});
