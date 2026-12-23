// The layers panel's keys: where each goes in the tree, and which keys it leaves to the
// editor (a row the pointer focused, a name being typed).

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POINTER_FOCUS_ATTR } from "../../../ui/buttonLike";
import { onTreeKey, treeMove } from "./treeKeys";

const row = (id, fields) => ({ id, kind: "text", parentId: "photo", depth: 2, hasChildren: false, expanded: false, ...fields });
const ARTBOARD = row("artboard", { kind: "artboard", parentId: null, depth: 0, hasChildren: true, expanded: true });
const PHOTO = row("photo", { kind: "image", parentId: "artboard", depth: 1, hasChildren: true, expanded: true });
const instance = (expanded) => row("frame", { kind: "instance", parentId: "artboard", depth: 1, hasChildren: true, expanded });
const ELEMENTS = [row("frame/model", { kind: "element", parentId: "frame" }), row("frame/lens", { kind: "element", parentId: "frame" })];
const opened = [ARTBOARD, instance(true), ...ELEMENTS, PHOTO, row("b"), row("a")];
const closed = [ARTBOARD, instance(false), PHOTO, row("a")];
const group = (expanded, hasChildren = true) => [PHOTO, row("g", { kind: "group", hasChildren, expanded }), ...(expanded ? [row("in", { parentId: "g", depth: 3 })] : [])];

describe("a key on a row", () => {
  it("↑ and ↓ go to the row above and below, and stay at the ends", () => {
    expect(treeMove(opened, "frame/lens", "ArrowDown")).toEqual({ focus: "photo" });
    expect(treeMove(opened, "photo", "ArrowUp")).toEqual({ focus: "frame/lens" });
    expect(treeMove(opened, "artboard", "ArrowUp")).toEqual({ stay: true });
    expect(treeMove(opened, "a", "ArrowDown")).toEqual({ stay: true });
  });

  it("← closes an open instance, and from anything else goes to the row it is in", () => {
    expect(treeMove(opened, "frame", "ArrowLeft")).toEqual({ close: "frame" });
    expect(treeMove(closed, "frame", "ArrowLeft")).toEqual({ focus: "artboard" });
    expect(treeMove(opened, "frame/model", "ArrowLeft")).toEqual({ focus: "frame" });
    expect(treeMove(opened, "a", "ArrowLeft")).toEqual({ focus: "photo" });
    expect(treeMove(opened, "artboard", "ArrowLeft")).toEqual({ stay: true });
  });

  it("→ opens a closed instance, and from an open row goes to the first in it; the photo and the artboard stay open", () => {
    expect(treeMove(closed, "frame", "ArrowRight")).toEqual({ open: "frame" });
    expect(treeMove(opened, "frame", "ArrowRight")).toEqual({ focus: "frame/model" });
    expect(treeMove(opened, "photo", "ArrowRight")).toEqual({ focus: "b" });
    expect(treeMove(opened, "artboard", "ArrowRight")).toEqual({ focus: "frame" });
    expect(treeMove(opened, "a", "ArrowRight")).toEqual({ stay: true });
    expect(treeMove(opened, "photo", "ArrowLeft")).toEqual({ focus: "artboard" });
  });

  it("← and → close and open a group too, one with something in it", () => {
    expect(treeMove(group(false), "g", "ArrowRight")).toEqual({ open: "g" });
    expect(treeMove(group(true), "g", "ArrowRight")).toEqual({ focus: "in" });
    expect(treeMove(group(true), "g", "ArrowLeft")).toEqual({ close: "g" });
    expect(treeMove(group(true), "in", "ArrowLeft")).toEqual({ focus: "g" });
    expect(treeMove(group(false), "g", "ArrowLeft")).toEqual({ focus: "photo" });
    expect(treeMove(group(false, false), "g", "ArrowRight")).toEqual({ stay: true });
  });

  it("Return and F2 name a row that can be named, and are taken on one that can't", () => {
    for (const key of ["Enter", "F2"]) {
      for (const id of ["a", "photo", "frame"]) expect(treeMove(opened, id, key)).toEqual({ rename: id });
      expect(treeMove(group(false), "g", key)).toEqual({ rename: "g" });
      for (const id of ["artboard", "frame/model"]) expect(treeMove(opened, id, key)).toEqual({ stay: true });
    }
  });

  it("Space is taken and does nothing; other keys, and rows that are not there, are not taken", () => {
    expect(treeMove(opened, "a", " ")).toEqual({ stay: true });
    for (const key of ["Delete", "a", "Escape", "Tab"]) expect(treeMove(opened, "a", key)).toBeNull();
    expect(treeMove(opened, "gone", "ArrowDown")).toBeNull();
  });
});

describe("the tree's keydown", () => {
  let active;
  // A row as it is in the page: focused or not, by the pointer or not.
  class Element {
    constructor(attributes = {}, role = "treeitem") {
      this.attributes = { role, ...attributes };
    }
    matches(selector) {
      return selector === '[role="treeitem"]' && this.attributes.role === "treeitem";
    }
    hasAttribute(name) { return name in this.attributes; }
    getAttribute(name) { return this.attributes[name] ?? null; }
  }
  class HTMLElement extends Element {}
  beforeEach(() => {
    vi.stubGlobal("Element", Element);
    vi.stubGlobal("HTMLElement", HTMLElement);
    vi.stubGlobal("document", { get activeElement() { return active; } });
  });
  afterEach(() => vi.unstubAllGlobals());

  const press = (target, key, mods = {}) => {
    const event = { key, target, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...mods };
    const go = vi.fn();
    return { took: onTreeKey(event, opened, go), go, event };
  };
  const focused = (id, attributes = {}) => {
    active = new HTMLElement({ "data-layer-id": id, ...attributes });
    return active;
  };

  it("goes where treeMove says on a row the keyboard focused, and the key goes no further", () => {
    const { took, go, event } = press(focused("a"), "ArrowUp");
    expect(took).toBe(true);
    expect(go).toHaveBeenCalledWith({ focus: "b" });
    expect([event.preventDefault, event.stopPropagation].map((fn) => fn.mock.calls.length)).toEqual([1, 1]);
    const space = press(focused("a"), " ");
    expect([space.took, space.go.mock.calls.length, space.event.stopPropagation.mock.calls.length]).toEqual([true, 0, 1]);
  });

  it("leaves the keys of a row the pointer focused to the editor", () => {
    const { took, go, event } = press(focused("a", { [POINTER_FOCUS_ATTR]: "" }), "ArrowUp");
    expect([took, go.mock.calls.length, event.preventDefault.mock.calls.length]).toEqual([false, 0, 0]);
  });

  it("leaves a row that is not focused any more, a modified key, and keys taken nowhere", () => {
    const row = new HTMLElement({ "data-layer-id": "a" });
    focused("b");
    expect(press(row, "ArrowUp").took).toBe(false);
    for (const mod of ["metaKey", "ctrlKey", "altKey", "shiftKey"]) expect(press(focused("a"), "ArrowUp", { [mod]: true }).took).toBe(false);
    expect(press(focused("a"), "Delete").took).toBe(false);
    // Return names it: not Done in the crop tool.
    const enter = press(focused("a"), "Enter");
    expect([enter.took, enter.go.mock.lastCall[0], enter.event.stopPropagation.mock.calls.length]).toEqual([true, { rename: "a" }, 1]);
  });

  it("leaves the keys of a name being typed in a row: Space and the arrows go into it", () => {
    const field = Object.assign(new HTMLElement({}, "textbox"), { tagName: "INPUT", type: "text", isContentEditable: false });
    active = field;
    for (const key of [" ", "ArrowUp", "ArrowDown"]) {
      const { took, event } = press(field, key);
      expect([took, event.preventDefault.mock.calls.length]).toEqual([false, 0]);
    }
  });
});
