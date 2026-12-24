// What the panel changes of the layers: which fields of which of them, on the ones there
// are by then.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../testing/hookHost";
import { photoOf } from "./doc/commands";
import { createEditHistory } from "./doc/editHistory";
import { groupNodes } from "./doc/groupCommands";
import { setShown } from "./doc/layerCommands";
import { shownView } from "./doc/testing/shownView";
import { addLayers, patchLayers } from "./layerEdits";
import { BASE_STATE } from "./state/editorStateModel";
import { createDefaultLayer, createStickerLayer, PRESETS } from "./textState";
import { layerSources } from "../../../features/index.js";
import HandwritingModal from "./handwriting/HandwritingModal";
import { inspectedOf } from "./inspect/inspected";
import ArtboardInspector from "./inspect/ArtboardInspector";
import SelectionSection from "./inspect/SelectionSection";
import { useSelectionEdits } from "./state/useSelectionEdits";
import { Section } from "./text/controls";
import DepthPositionSection from "./text/DepthPositionSection";
import ToolRow from "./inspect/ToolRow";
import LayerInspector from "./text/LayerInspector";
import PresetStrip from "./text/PresetStrip";
import StickerLayerInspector from "./text/StickerLayerInspector";
import StickerPickerModal from "./text/StickerPickerModal";
import TextPanel from "./TextPanel";
import api from "../../api";
import { SliderRow } from "../../ui";

// Effects run on every render while `effects.run` is so, as if what they depend on changed.
const effects = vi.hoisted(() => ({ run: false }));
vi.mock("react", async (original) => ({
  ...(await original()), ...(await import("../../testing/hookHost")).hooks, useEffectEvent: (fn) => fn,
  useEffect: (effect) => { if (effects.run) effect(); },
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key, options) => (options?.count === undefined ? key : `${key} ${options.count}`) }) }));
vi.mock("../../api", () => ({ default: { platform: "darwin", capabilities: {}, has: () => false, can: () => false } }));

const WHITE = { mode: "solid", color: "#ffffff", opacity: 100 };
const HANDWRITING = {
  ...createStickerLayer(
    { stickerPath: "data:solid,#ffffff,100", naturalWidth: 900, naturalHeight: 600, sourceLabel: "h" },
    { x: 0.4, y: 0.4, scale: 0.2, handwriting: { text: "h", rawPath: "/raw.png", fill: WHITE } },
  ),
  id: "h",
};
const text = (id, patch) => createDefaultLayer({ id, text: id, x: 0.3, y: 0.6, fontSize: 40, ...patch });

// The editor: its layers, in a crop of the photo's right half, and the panel on them.
const view = shownView({ s1: { w: 3000, h: 2000 }, crop: { x: 0.5, y: 0, width: 0.5, height: 1 } });
let edits;
const write = (name, change, ...rest) => {
  const next = change(edits.layers, edits.headLayers);
  if (next !== edits.layers) edits[name](next, ...rest);
};
const panelWrites = () => ({
  onPatch: (patches) => write("commitLayers", (now, head) => patchLayers(now, patches, view, head)),
  onPatchCoalesced: (patches, signature) => write("commitLayersCoalesced", (now, head) => patchLayers(now, patches, view, head), signature),
  onAdd: (shown) => write("commitLayers", (now) => addLayers(now, shown, view)),
});
function panel(selected, props = panelWrites()) {
  const host = hookHost(TextPanel, { layers: view.toDisplay(edits.layers), selectedIds: new Set(selected), onSelectionChange() {}, ...props });
  return (type) => elementsOf(host.tree).find((el) => el.type === type).props;
}
// The inspector the panel shows, rendered in its turn: what is in it, by type.
function inspector(selected, props = panelWrites()) {
  const host = hookHost(LayerInspector, panel(selected, props)(LayerInspector));
  return (type) => elementsOf(host.tree).find((el) => el.type === type).props;
}
const layer = (id) => edits.layers.find((l) => l.id === id);

beforeEach(() => {
  let zoom = 1;
  edits = createEditHistory({ get: () => ({ zoom }), set: (next) => { zoom = next.zoom; } });
  edits.setPhoto({ s1: { w: 3000, h: 2000 }, source: null });
  edits.record(BASE_STATE);
  edits.commitLayers([HANDWRITING, text("a"), text("b", { x: 0.8 })]);
});

describe("a field of the panel", () => {
  it("is of the layer the inspector shows, written as the panel's own are", () => {
    const onPatchCoalesced = vi.fn();
    const { layer: shown, onPatchCoalesced: writes } = panel(["h"], { onPatchCoalesced })(LayerInspector);
    expect([shown, writes]).toEqual([view.toDisplay([HANDWRITING])[0], onPatchCoalesced]);
  });
});

describe("what it adds", () => {
  function opened(selected) {
    const calls = { onAddText: [], onAdd: [], onPatchCoalesced: [], onSelectionChange: [] };
    const writes = Object.fromEntries(Object.entries(calls).map(([name, list]) => [name, (...args) => { list.push(args); }]));
    const host = hookHost(TextPanel, { layers: view.toDisplay(edits.layers), selectedIds: new Set(selected), ...writes });
    // What is in a section's heading too, where the buttons that add are.
    const elements = () => elementsOf(host.tree).flatMap((el) => [el, ...(el.type === Section ? elementsOf(el.props.action) : [])]);
    return {
      calls,
      press(is) { elements().find(is).props.onClick(); host.render(); },
      find: (type) => elements().find((el) => el.type === type).props,
    };
  }
  // One the platform has not got says so after its name.
  const titled = (title) => (el) => el.props.title?.startsWith(title);

  // Where it goes is the editor's to say (useTextTool.addText).
  it("is a text, for the editor to place and select", () => {
    const { calls, press } = opened(["a"]);
    press(titled("text.addTextLayer"));
    expect(calls).toEqual({ onAddText: [[expect.objectContaining({ type: "text", text: "New Text", fontSize: 120 })]], onAdd: [], onPatchCoalesced: [], onSelectionChange: [] });
  });

  it("is a text in the look of a preset, if there is no one layer selected to have it", () => {
    const { name, style } = PRESETS[0];
    for (const selected of [[], ["a", "b"]]) {
      const { calls, find } = opened(selected);
      find(PresetStrip).onPick(PRESETS[0]);
      expect(calls).toEqual({ onAddText: [[expect.objectContaining({ type: "text", text: "New Title", preset: name, ...style })]], onAdd: [], onPatchCoalesced: [], onSelectionChange: [] });
    }
    const { calls, find } = opened(["a"]);
    find(PresetStrip).onPick(PRESETS[0]);
    expect([calls.onAddText, calls.onAdd, calls.onPatchCoalesced]).toEqual([[], [], [[{ a: { ...style, preset: name } }, expect.any(String)]]]);
  });

  it("is a wash, or a sticker in the middle of the output", () => {
    const { calls, press, find } = opened([]);
    press(titled("text.addOverlayLayer"));
    press(titled("text.addHandwriting"));
    find(HandwritingModal).onAdd({ stickerPath: "data:x", naturalWidth: 9, naturalHeight: 6, sourceLabel: "h", handwriting: HANDWRITING.handwriting });
    press(titled(layerSources[0].labelKey));
    find(StickerPickerModal).onPick({ path: "/a.png", width: 9, height: 6, name: "a" });
    const middle = { type: "sticker", x: 0.5, y: 0.5 };
    expect(calls.onAdd.map(([layers]) => layers)).toMatchObject([[{ type: "overlay" }], [{ ...middle, stickerPath: "data:x" }], [{ ...middle, stickerPath: "/a.png" }]]);
    expect(calls.onAddText).toEqual([]);
  });
});

// The family remembered for a next text when the selected one (`id`) is given another, in a
// tool's panel (the Text tool's, or the Frame tool's: the artboard's).
function remembered(Panel, isAttached, id = "a") {
  const stored = new Map();
  vi.stubGlobal("localStorage", { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem() {} });
  effects.run = true;
  try {
    const host = hookHost(Panel, { ...panelWrites(), layers: view.toDisplay(edits.layers), selectedIds: new Set([id]), onSelectionChange() {}, isAttached });
    host.render({ layers: view.toDisplay(edits.layers.map((l) => (l.id === id ? { ...l, fontFamily: "Space Mono" } : l))) });
    return [...stored].filter(([key]) => key.endsWith("text.style")).map(([, value]) => JSON.parse(value).fontFamily);
  } finally {
    effects.run = false;
    vi.unstubAllGlobals();
  }
}

// "+ Text" starts from the look of the text the user last styled (utils/prefs.js).
describe("the look a next text starts with", () => {

  it("is of a text on the photo, in either tool, and not of one on the artboard", () => {
    expect(remembered(TextPanel, () => true)).toEqual(["Space Mono"]);
    expect(remembered(ArtboardInspector, () => true)).toEqual(["Space Mono"]);
    expect(remembered(TextPanel, () => false)).toEqual([]);
    expect(remembered(ArtboardInspector, () => false)).toEqual([]);
  });
});

describe("where a layer is in the photo's depth", () => {
  const depth = { ...panelWrites(), hasSceneDepth: true };
  const onTheArtboard = (...ids) => (id) => !ids.includes(id);
  // Its own inspector's, rendered: the slider's props, or none.
  const slider = (props) => {
    const elements = elementsOf(hookHost(LayerInspector, panel(["a"], props)(LayerInspector)).tree);
    const section = elements.find((el) => el.type === DepthPositionSection);
    return section && { at: elements.filter((el) => el.type === Section || el.type === DepthPositionSection).indexOf(section), ...section.props };
  };

  it("is set for a sticker on the photo, and not for one on the artboard around it", () => {
    expect(inspector(["h"], depth)(StickerLayerInspector).hasSceneDepth).toBe(true);
    expect(inspector(["h"], { ...depth, isAttached: onTheArtboard("h") })(StickerLayerInspector).hasSceneDepth).toBe(false);
  });

  it("is set for a text on the photo, after its words, whatever this version can make", () => {
    // No depth engine here (api.can("depth") is false): a depth loaded is set all the same.
    const [onDepthPosition, onDepthCommit] = [() => {}, () => {}];
    expect(slider({ ...depth, onDepthPosition, onDepthCommit })).toMatchObject({ at: 1, onDepthPosition, onDepthCommit });
    expect(slider({ ...depth, isAttached: onTheArtboard("a") })).toBeUndefined();
    expect(slider({ ...depth, hasSceneDepth: false })).toBeUndefined();
  });
});

// The photo's depth is in Properties' panel of the photo: the Text tool has a row that says
// how it is and takes the user there.
describe("the Text tool's row to the scene depth", () => {
  const row = (props) => elementsOf(hookHost(TextPanel, { ...panelWrites(), layers: view.toDisplay(edits.layers), onSelectionChange() {}, ...props }).tree)
    .find((el) => el.type === ToolRow && el.props.testId === "text-depth-signpost").props;
  const word = (props) => row(props).value;

  it("is the depth's title, and opens it with the button pressed; its controls are not here", () => {
    const onDepthSignpost = () => {};
    expect(row({ onDepthSignpost })).toMatchObject({ label: "text.depth.title", onOpen: onDepthSignpost });
    Object.assign(api, { has: () => true, can: () => true });
    try {
      const elements = elementsOf(hookHost(TextPanel, { ...panelWrites(), layers: [], onSelectionChange() {}, hasSceneDepth: true }).tree);
      expect(elements.some((el) => el.type === SliderRow || (el.type === Section && el.props.label === "text.depth.title"))).toBe(false);
    } finally {
      Object.assign(api, { has: () => false, can: () => false });
    }
  });

  it("says the depth is being made, failed, made, can't be made here, or isn't made yet", () => {
    expect(word({ depthGenerating: true, hasSceneDepth: true, depthError: "x" })).toBe("text.depth.stateGenerating");
    expect(word({ depthError: "x", hasSceneDepth: true })).toBe("text.depth.stateError");
    expect(word({ hasSceneDepth: true })).toBe("text.depth.stateReady");
    expect(word({})).toBe("text.depth.stateLocked");
    Object.assign(api, { has: () => true, can: () => true });
    try {
      expect(word({})).toBe("text.depth.stateNone");
    } finally {
      Object.assign(api, { has: () => false, can: () => false });
    }
  });
});

// What it has for a group and for several, as the editor gives it (state/useSelectionEdits.js).
describe("the align bar and the opacity of several", () => {
  const several = (selected) => hookHost(useSelectionEdits, {
    doc: edits.live.doc, layout: edits.layoutOf(edits.live.doc), ids: new Set(selected), editRef: { get current() { return edits.live; } },
    contextOf: edits.contextOf, crossings: edits.crossings, command: edits.command, commandCoalesced: edits.commandCoalesced, flushLayerCommit: edits.flushLayerCommit,
  }).tree;
  const section = (selected) => panel(selected, { ...panelWrites(), ...several(selected) })(SelectionSection);

  it("moves the selected texts and nothing else of them", () => {
    const bar = elementsOf(SelectionSection(section(["a", "b"])));
    panelWrites().onPatch({ a: { text: "meanwhile" } });
    bar.find((el) => el.props.title === "text.align.left").props.onClick();
    expect(layer("a")).toEqual(text("a", { text: "meanwhile" }));
    expect(layer("b")).toEqual(text("b", { x: expect.closeTo(0.3, 12) }));
    expect(layer("h")).toBe(edits.headLayers[0]);
  });

  it("is with the inspector of none of them: what is typed there would be one's alone", () => {
    for (const selected of [["a", "b"], ["a", "h"]]) expect(panel(selected)(LayerInspector).layer, String(selected)).toBeNull();
  });

  it("so is it of a group and one layer, in the Frame tool as well", () => {
    edits.command((doc) => groupNodes(doc, ["a", "h"], edits.contextOf(doc), { id: "g" }));
    const inspected = (Panel, selected) => elementsOf(hookHost(Panel, {
      ...panelWrites(), ...several(selected), layers: view.toDisplay(edits.layers), selectedIds: new Set(selected), onSelectionChange() {},
    }).tree).find((el) => el.type === LayerInspector)?.props.layer?.id ?? null;
    for (const Panel of [TextPanel, ArtboardInspector]) expect([["b"], ["g"], ["g", "b"]].map((ids) => inspected(Panel, ids)), Panel.name).toEqual(["b", null, null]);
  });
});

// The layers panel selects what is no layer of the Text tool (the photo, the artboard, the
// frame's instance, a hidden text): no other text stands in for it to be typed into.
describe("the text the inspector is of", () => {
  const inspected = (selected) => panel(selected)(LayerInspector).layer?.id ?? null;

  it("with nothing selected, or a text, is a text", () => {
    expect(inspected([])).toBe("b");
    expect(inspected(["a"])).toBe("a");
    expect(inspected(["a", "photo"])).toBe("a");
  });

  it("is none for a row that is no layer here", () => {
    for (const id of ["photo", "artboard", "frame", "nothing"]) expect(inspected([id])).toBeNull();
  });

  // The editor gives it the layer of an id as the document has it (inspectedOf), hidden
  // or not: a text the user hid is still one to edit, in the numbers the panel shows.
  it("is a hidden text, read of the document, with nothing else standing in for it", () => {
    const shown = view.toDisplay(edits.layers).find((l) => l.id === "a");
    edits.command((doc) => setShown(doc, ["a"], false));
    expect(edits.layers.map((l) => l.id)).not.toContain("a");
    const layerOf = (id) => {
      const it = inspectedOf(edits.live.doc, id, edits.live.transition);
      return it && view.toDisplay([it])[0];
    };
    const of = (selected) => panel(selected, { ...panelWrites(), layerOf })(LayerInspector).layer;
    expect(of(["a"])).toEqual(layerOf("a"));
    expect(of(["a"])).toEqual(shown);
    expect(of(["a", "b"])).toBeNull();
    expect(of(["a", "photo"])?.id).toBe("a");
  });
});

// No list in either tool says where a text is any more: what the panel does with one on
// the artboard around the photo goes by isAttached, which the editor gives it.
describe("a text on the artboard around the photo", () => {
  const isAttached = (id) => photoOf(edits.live.doc).children.some((node) => node.id === id);
  const opened = (selected, Panel = TextPanel) => elementsOf(hookHost(Panel, {
    ...panelWrites(), layers: view.toDisplay(edits.layers), selectedIds: new Set(selected), onSelectionChange() {},
    isAttached, hasSceneDepth: true, onCanvasPad() {},
  }).tree);
  const typedInto = (elements) => elements.find((el) => el.type === LayerInspector)?.props.layer?.text ?? null;
  beforeEach(() => {
    edits.commitLayers([...edits.layers, text("own")], { onBoard: ["own"] });
  });

  it("has no place in the depth, is not the look of a next text, and stands in for no selection in the Text tool", () => {
    // Its inspector, rendered: whether it has the depth's slider.
    const inDepth = (elements) => elementsOf(hookHost(LayerInspector, elements.find((el) => el.type === LayerInspector).props).tree)
      .some((el) => el.type === DepthPositionSection);
    expect(inDepth(opened(["own"]))).toBe(false);
    expect(inDepth(opened(["b"]))).toBe(true);
    expect(remembered(TextPanel, isAttached, "own")).toEqual([]);
    expect(remembered(TextPanel, isAttached, "b")).toEqual(["Space Mono"]);
    // With nothing selected the Text tool's inspector is of the top text on the photo; the
    // Frame tool's is of nothing (it shows the artboard's panel alone).
    expect(typedInto(opened([]))).toBe("b");
    expect(typedInto(opened([], ArtboardInspector))).toBeNull();
    expect(typedInto(opened(["own"], ArtboardInspector))).toBe("own");
  });

  it("is listed in neither tool: the layers panel lists it", () => {
    for (const Panel of [TextPanel, ArtboardInspector]) {
      const elements = opened([], Panel);
      expect(elements.some((el) => el.props?.["data-layer-row"]), Panel.name).toBe(false);
    }
    const labels = (Panel) => opened([], Panel).filter((el) => el.type === Section).map((el) => el.props.label);
    expect(labels(TextPanel)).toContain("text.add");
    expect([...labels(TextPanel), ...labels(ArtboardInspector)]).not.toContain("frame.layers");
  });
});
