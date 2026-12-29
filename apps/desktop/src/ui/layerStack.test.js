import { describe, expect, it } from "vitest";
import { escapeTarget, insertLayer, isWorking, keyOwner, modalScope, removeLayer } from "./layerStack";

const layer = (options = {}, parent = null) => ({ parent, options });

describe("isWorking", () => {
  it("is a view that is open, with nothing over it but cards of its own", () => {
    const editor = layer({ kind: "surface" });
    const card = layer({ kind: "popover", isOwn: true }, editor);
    expect([[], [editor], [layer(), editor], [editor, card]].map((list) => isWorking(list, editor))).toEqual([false, true, true, true]);
    expect([[editor, layer({ kind: "popover" }, editor)], [editor, card, layer({ kind: "modal" })]].map((list) => isWorking(list, editor))).toEqual([false, false]);
  });
});

describe("insertLayer", () => {
  it("stacks layers in the order they open", () => {
    const a = layer(), b = layer(), c = layer();
    const list = [];
    [a, b, c].forEach((l) => insertLayer(list, l));
    expect(list).toEqual([a, b, c]);
  });

  it("puts a layer under the ones opened inside it in the same commit", () => {
    // React runs the child's effects first: the child registers before its parent.
    const outer = layer({ name: "collage" });
    const inner = layer({ name: "picker" }, outer);
    const innermost = layer({ name: "dropdown" }, inner);
    const list = [];
    insertLayer(list, innermost);
    insertLayer(list, inner);
    insertLayer(list, outer);
    expect(list).toEqual([outer, inner, innermost]);
  });

  it("keeps an unrelated layer that opened later on top", () => {
    const settings = layer();
    const nested = layer({}, settings);
    const confirm = layer();
    const list = [];
    insertLayer(list, settings);
    insertLayer(list, nested);
    insertLayer(list, confirm);
    expect(list).toEqual([settings, nested, confirm]);
  });

  it("puts a layer that paints lower under one already open, whichever opened first", () => {
    // ⌘, over a confirm: Settings paints under the confirm.
    const confirm = layer({ kind: "modal", z: 13000 });
    const settings = layer({ kind: "modal", z: 11200 });
    const list = [];
    insertLayer(list, confirm);
    insertLayer(list, settings);
    expect(list).toEqual([settings, confirm]);
    // The editor opened (an agent's show_in_app) while Settings is up.
    const editor = layer({ kind: "surface", z: 10100 });
    insertLayer(list, editor);
    expect(list).toEqual([editor, settings, confirm]);
  });

  it("keeps a layer inside another with the one it is inside, above what that one is under", () => {
    const editor = layer({ kind: "surface", z: 10100 });
    const settings = layer({ kind: "modal", z: 11200 });
    const picker = layer({ kind: "popover" }, editor);
    const list = [];
    insertLayer(list, editor);
    insertLayer(list, settings);
    insertLayer(list, picker);
    expect(list).toEqual([editor, picker, settings]);
    // A dialog opened in Settings goes over Settings.
    const provider = layer({ kind: "modal", z: 10210 }, settings);
    insertLayer(list, provider);
    expect(list).toEqual([editor, picker, settings, provider]);
  });

  it("re-registering a lower layer (Fast Refresh) puts it back under", () => {
    const editor = layer({ kind: "surface", z: 10100 });
    const settings = layer({ kind: "modal", z: 11200 });
    const list = [];
    insertLayer(list, editor);
    insertLayer(list, settings);
    removeLayer(list, editor);
    insertLayer(list, editor);
    expect(list).toEqual([editor, settings]);
  });

  it("re-opens a layer on top again (StrictMode mounts effects twice)", () => {
    const a = layer(), b = layer();
    const list = [];
    insertLayer(list, a);
    insertLayer(list, b);
    removeLayer(list, a);
    removeLayer(list, b);
    insertLayer(list, a);
    insertLayer(list, b);
    expect(list).toEqual([a, b]);
  });
});

describe("removeLayer", () => {
  it("takes out only that layer, wherever it is", () => {
    const a = layer(), b = layer(), c = layer();
    const list = [a, b, c];
    removeLayer(list, b);
    expect(list).toEqual([a, c]);
    removeLayer(list, b);
    expect(list).toEqual([a, c]);
  });
});

describe("keyOwner", () => {
  it("is nobody with nothing open: the library's views have the keys", () => {
    expect(keyOwner([])).toBe(null);
  });

  it("is the top layer", () => {
    const lightbox = layer({ name: "lightbox" }), menu = layer({ kind: "popover" });
    expect(keyOwner([lightbox])).toBe(lightbox);
    expect(keyOwner([lightbox, menu])).toBe(menu);
  });
});

describe("escapeTarget", () => {
  const close = () => {};

  it("is the top layer that takes Escape", () => {
    const settings = layer({ kind: "modal", onEscape: close });
    const provider = layer({ kind: "modal", onEscape: close }, settings);
    expect(escapeTarget([settings, provider], false)).toBe(provider);
  });

  it("passes over a layer without onEscape", () => {
    const picker = layer({ kind: "modal", onEscape: close });
    const dropdown = layer({ kind: "popover" });
    expect(escapeTarget([picker, dropdown], false)).toBe(picker);
  });

  it("from a text field: the top layer's unless it leaves fields alone, and then nobody's", () => {
    const editor = layer({ onEscape: close, escapeFromFields: false });
    const modal = layer({ kind: "modal", onEscape: close });
    expect(escapeTarget([editor], true)).toBe(null);
    expect(escapeTarget([editor], false)).toBe(editor);
    expect(escapeTarget([editor, modal], true)).toBe(modal);
  });

  it("is nobody with nothing open", () => {
    expect(escapeTarget([], false)).toBe(null);
  });
});

describe("modalScope", () => {
  it("is the top modal and what opened over it", () => {
    const lightbox = layer({ kind: "surface" });
    const settings = layer({ kind: "modal" });
    const menu = layer({ kind: "popover" });
    expect(modalScope([lightbox, settings, menu])).toEqual([settings, menu]);
  });

  it("is null without a modal", () => {
    expect(modalScope([layer({ kind: "surface" }), layer({ kind: "popover" })])).toBe(null);
    expect(modalScope([])).toBe(null);
  });
});
