// What of the layers panel's selecting is the user's own pick, which the right card follows
// (U2's question 1): a row clicked, ⇧ or ⌘ clicked, its menu opened, the arrows in the tree.
// The next row the panel selects of itself after a Delete is not.

import { afterEach, describe, expect, it, vi } from "vitest";
import { deepFreeze } from "../../../../shared/editDocument.mjs";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import { createEditHistory } from "../doc/editHistory";
import { deleteNodes } from "../doc/layerCommands";
import { BASE_STATE } from "../state/editorStateModel";
import { createDefaultLayer } from "../textState";
import LayerRow from "./LayerRow";
import LayersPanel from "./LayersPanel";

// The layout effects run on every render while `effects.layout` is so.
const effects = vi.hoisted(() => ({ layout: false }));
vi.mock("react", async (original) => ({
  ...(await original()), ...(await import("../../../testing/hookHost")).hooks,
  useLayoutEffect: (effect) => { if (effects.layout) effect(); },
}));
vi.mock("react-dom", () => ({ createPortal: (element) => element }));
vi.mock("../../../ui/useDismiss", () => ({ default: vi.fn() }));
vi.mock("../../../ui/layers", async (original) => ({ ...(await original()), useOwnsKeys: () => () => true }));
vi.mock("../../../shortcuts/store", () => ({
  useShortcuts: () => 0, shortcutPlatform: () => "darwin", shortcutLabel: (id) => id, formatKeys: (keys) => keys,
}));

const t = (key) => key;

// Two texts on a photo: the rows artboard, photo, b, a.
function edited(change = (doc) => doc) {
  let view = { zoom: 1 };
  const h = createEditHistory({ get: () => view, set: (next) => { view = next; } });
  h.setPhoto({ s1: { w: 3000, h: 2000 }, source: null });
  h.record(BASE_STATE);
  h.commitLayers(["a", "b"].map((id) => createDefaultLayer({ id, text: id, x: 0.5, y: 0.5 })));
  const doc = deepFreeze(change(h.live.doc));
  return { doc, layout: h.layoutOf(doc) };
}

// A row of the tree the keyboard is on (keyboardFocused, ui/layers.js).
class FakeElement {
  constructor(id) { this.id = id; }
  matches() { return true; }
  getAttribute() { return this.id; }
  hasAttribute() { return false; }
}
function keyOnRow(host, id, key) {
  const target = new FakeElement(id);
  vi.stubGlobal("Element", FakeElement);
  vi.stubGlobal("HTMLElement", FakeElement);
  vi.stubGlobal("document", { activeElement: target });
  try {
    elementsOf(host.tree).find((el) => el.props.role === "tree").props.onKeyDown({ key, target, preventDefault() {}, stopPropagation() {} });
  } finally {
    vi.unstubAllGlobals();
  }
}

let picks;
let changes;
function panel(props = {}) {
  [picks, changes] = [vi.fn(), vi.fn()];
  return hookHost(LayersPanel, {
    shown: true, ...edited(), selectedIds: new Set(), onSelectionChange: changes, onPick: picks, t, ...props,
  });
}
const rowOf = (host, id) => elementsOf(host.tree).filter((el) => el.type === LayerRow).map((el) => el.props).find(({ row }) => row.id === id);

afterEach(() => {
  effects.layout = false;
  vi.unstubAllGlobals();
});

describe("a pick of the user's", () => {
  it("is a row clicked, or ⇧ or ⌘ clicked, given as what to make of the selection there is", () => {
    const host = panel({ selectedIds: new Set(["a"]) });
    rowOf(host, "photo").onSelect({});
    rowOf(host, "b").onSelect({ metaKey: true });
    expect(picks.mock.calls[0]).toEqual([new Set(["photo"])]);
    expect(picks.mock.calls[1][0](new Set(["a"]))).toEqual(new Set(["a", "b"]));
    expect(changes).not.toHaveBeenCalled();
  });

  it("is a row's menu opened on a row not selected, and an arrow in the tree", () => {
    const host = panel({ selectedIds: new Set(["a"]), onAction: vi.fn() });
    rowOf(host, "photo").onMenu({ clientX: 10, clientY: 20, currentTarget: {} });
    rowOf(host, "a").onMenu({ clientX: 10, clientY: 20, currentTarget: {} });
    keyOnRow(host, "b", "ArrowUp");
    expect(picks.mock.calls).toEqual([[new Set(["photo"])], [new Set(["photo"])]]);
    expect(changes).not.toHaveBeenCalled();
  });

  it("is the selection's own change where the editor follows none", () => {
    const onSelectionChange = vi.fn();
    const host = hookHost(LayersPanel, { shown: true, ...edited(), selectedIds: new Set(), onSelectionChange, t });
    rowOf(host, "photo").onSelect({});
    expect(onSelectionChange).toHaveBeenCalledWith(new Set(["photo"]));
  });
});

describe("the next row after a Delete from the keys", () => {
  it("is selected as the panel's own doing, no pick", () => {
    const host = panel({ selectedIds: new Set(["b"]) });
    // Delete is the editor's key: the tree only remembers the row it was pressed on.
    keyOnRow(host, "b", "Delete");
    effects.layout = true;
    vi.stubGlobal("document", { activeElement: null, body: {} });
    host.render(edited((doc) => deleteNodes(doc, ["b"])));
    expect(changes).toHaveBeenCalledWith(new Set(["a"]));
    expect(picks).not.toHaveBeenCalled();
  });
});
