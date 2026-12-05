// The layers panel: its rows, what a click on one selects, which instance is open, and
// the panel collapsed.

import { describe, expect, it, vi } from "vitest";
import { deepFreeze } from "../../../../shared/editDocument.mjs";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import { componentFromBuiltin } from "../doc/components";
import { createEditHistory } from "../doc/editHistory";
import { setShown } from "../doc/layerCommands";
import { EXIF, envOf } from "../doc/testing/todaysFrame";
import { BASE_STATE } from "../state/editorStateModel";
import { createDefaultLayer, createStickerLayer } from "../textState";
import LayerRow from "./LayerRow";
import LayersPanel, { dimmedIds, focusableId, togglesSelection } from "./LayersPanel";
import { layerTreeOf } from "./layerTree";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));

const ENV = { ...envOf(EXIF["Canon R5"]), version: 1 };
const t = (key) => key;

// A photo in a template, a text and a sticker on it.
function edited(change = (doc) => doc) {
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
  const doc = deepFreeze(change(h.live.doc));
  return { doc, layout: h.layoutOf(doc) };
}

function panel(props = {}) {
  return hookHost(LayersPanel, {
    shown: true, ...edited(), selectedIds: new Set(), onSelectionChange: vi.fn(), t, size: "6000 × 4500", ...props,
  });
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

  it("in the Split tool shows every row locked, its buttons not to be pressed", () => {
    const rows = rowsOf(panel({ frozen: true }));
    expect(rows.every(({ locked, frozen }) => locked && frozen)).toBe(true);
    expect(rowsOf(panel()).some(({ locked }) => locked)).toBe(false);
  });

  it("says which row the pointer is over, and passes on what its buttons and its own are for", () => {
    const [onHover, onShow, onLock, onCollapse] = [vi.fn(), vi.fn(), vi.fn(), vi.fn()];
    const host = panel({ onHover, onShow, onLock, onCollapse });
    rowProps(host, "s").onHover(true);
    rowProps(host, "s").onShow();
    rowProps(host, "a").onLock();
    elementsOf(host.tree).find((el) => el.props["data-testid"] === "layers-panel-collapse").props.onClick();
    expect([onHover.mock.calls, onShow.mock.calls, onLock.mock.calls, onCollapse.mock.calls.length]).toEqual([[["s", true]], [["s"]], [["a"]], 1]);
  });

  it("collapsed, is only the button that opens it, in the same corner: no rows", () => {
    const onOpen = vi.fn();
    const host = panel({ shown: false, onOpen });
    expect(rowsOf(host)).toEqual([]);
    expect(host.tree.props).toMatchObject({ "data-testid": "layers-panel-open", "aria-label": "layers.expand" });
    expect(host.tree.props.style).toEqual({ left: 8, top: 8 });
    host.tree.props.onClick();
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("has no rows before the photo's edit has begun", () => {
    expect(rowsOf(panel({ doc: null }))).toEqual([]);
  });
});
