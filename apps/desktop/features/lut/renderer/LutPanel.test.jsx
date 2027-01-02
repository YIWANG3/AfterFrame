// The panel on react-dom, with its tool and the observer of its cells played by the test: the
// cells asking for their thumbnails, what is rendered again and what isn't, the keys, and the
// ways out of the panel.

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LutPanel, { AddLuts } from "./LutPanel";
import en from "./locales/en.json";
import zh from "./locales/zh-CN.json";
import { createThumbStore } from "./lut/thumbStore";

const i18n = vi.hoisted(() => ({ t: (key, values) => (values?.count === undefined ? key : `${key} ${values.count}`) }));
vi.mock("react-i18next", () => ({ useTranslation: () => i18n }));
vi.mock("../../../src/api", () => ({ default: {} }));
const search = vi.hoisted(() => ({ props: null })); // what the search field was given last
vi.mock("../../../src/ui", async () => ({
  Button: (await vi.importActual("../../../src/ui/Button")).default,
  SliderRow: ({ value }) => `${value}%`,
  Spinner: () => null,
  TextInput: (props) => { search.props = props; return null; },
}));
const menu = vi.hoisted(() => ({ items: null })); // what the menu of a cell was given last
vi.mock("../../../src/components/FaceMenu", () => ({ default: ({ items }) => { menu.items = items; return null; } }));

// Just enough of a document for react-dom to build the panel in, and to read it
// back from.
class FakeNode {
  constructor(tag, document) {
    Object.assign(this, { nodeType: 1, nodeName: tag, tagName: tag, ownerDocument: document, style: {}, attributes: {}, childNodes: [], data: "", scrollTop: 0 });
    this.namespaceURI = "http://www.w3.org/1999/xhtml";
  }

  addEventListener() {}
  removeEventListener() {}
  appendChild(child) { this.insertBefore(child, null); }
  insertBefore(child, before) {
    this.removeChild(child);
    this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, child);
  }

  removeChild(child) { this.childNodes = this.childNodes.filter((node) => node !== child); }
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this.attributes[name]; }
  set textContent(text) { this.childNodes = text ? [{ nodeType: 3, data: text }] : []; }
  scrollIntoView() { scrolledTo.push(this.attributes["data-lut-cell"]); }
}
let onKey; // the panel's listener on the window
function stubDocument() {
  const document = { nodeType: 9, addEventListener: () => {}, removeEventListener: () => {} };
  Object.assign(document, {
    createElement: (tag) => new FakeNode(tag.toUpperCase(), document),
    createElementNS: (ns, tag) => new FakeNode(tag, document),
    createTextNode: (data) => ({ nodeType: 3, data, set nodeValue(text) { this.data = text; } }),
  });
  vi.stubGlobal("document", document);
  vi.stubGlobal("HTMLElement", FakeNode);
  vi.stubGlobal("window", {
    document, HTMLIFrameElement: class {},
    addEventListener: (name, listener) => { if (name === "keydown") onKey = listener; },
    removeEventListener: () => {},
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return document;
}

// `see` is the observer's report on some of the cells it watches: a real one's first says of
// each whether it is in view, either way.
let observers;
class FakeObserver {
  constructor(report) {
    this.report = report;
    this.cells = new Map();
    observers.push(this);
  }

  observe(el) { this.cells.set(`${el.attributes["data-lut-group-key"]}:${el.attributes["data-lut-cell"]}`, el); }
  unobserve(el) { for (const [cell, watched] of this.cells) if (watched === el) this.cells.delete(cell); }
  disconnect() { observers = observers.filter((observer) => observer !== this); }
}
const see = (...reports) => act(async () => {
  const [observer] = observers;
  observer.report(reports.map(([cell, isIntersecting]) => ({ target: observer.cells.get(cell), isIntersecting })));
});

const textOf = (node) => (node.nodeType === 3 ? node.data : node.childNodes.map(textOf).join(""));
const all = (node) => (node.nodeType === 3 ? [] : [node, ...node.childNodes.flatMap(all)]);
const propsOf = (node) => node[Object.keys(node).find((key) => key.startsWith("__reactProps$"))];
const byId = (id) => all(container).find((node) => node.attributes["data-testid"] === id);
const press = (node, event = {}) => act(async () => propsOf(node).onClick({ currentTarget: node, ...event }));

let drawn; // the cells rendered, in order
const lutOf = (id, more = {}) => ({
  id, name: id, group: "Pack", source: "library", root: "", favorite: false, recent: -1, ...more,
  // Read by its cell, once.
  get log() {
    drawn.push(id);
    return false;
  },
});
const packOf = (luts, title = "Pack") => ({ key: `library||${title}`, title, source: "library", root: "", luts });

let container;
let root;
let scrolledTo;
let wanting; // how many cells want the LUT's thumbnail, as the hook counts them
let tool;
let given; // the panel's props
const onDone = vi.fn();
const requestThumb = vi.fn(() => { wanting += 1; });
const cancelThumb = vi.fn(() => { wanting -= 1; });
function toolOf(groups) {
  // As the panel has them of the library: not the cells'.
  const luts = [...new Set(groups.flatMap((group) => group.luts))].map(({ id, name, source, root: folder }) => ({ id, name, source, root: folder, group: "Pack", log: false }));
  return {
    library: { luts, folders: [], library: { dir: "", count: luts.length, bytes: 0 } }, loading: false, importing: false,
    query: "", setQuery: vi.fn(), groups, collapsed: new Set(), toggleCollapsed: vi.fn(), scrollTop: { current: 0 }, errors: {}, fault: null,
    select: vi.fn(), browseTo: vi.fn(), cursor: null, view: { filter: "all", hideLog: false, columns: 3 }, setView: vi.fn(),
    toggleFavorite: vi.fn(), setStrength: vi.fn(), importPaths: vi.fn(), addFolder: vi.fn(),
    grading: false, setComparing: vi.fn(), stopComparing: vi.fn(),
    requestThumb, cancelThumb, thumbs: createThumbStore(), thumbAspect: 1,
  };
}
// The editor renders the panel with everything it does; the tool changes only what it says.
const show = (patch = {}, props = {}) => {
  tool = { ...tool, ...patch };
  given = { ...given, ...props };
  return act(async () => root.render(<LutPanel {...given} tool={tool} />));
};
const hide = () => act(async () => root.render(null));

beforeEach(() => {
  const document = stubDocument();
  container = new FakeNode("DIV", document);
  observers = [];
  vi.stubGlobal("IntersectionObserver", FakeObserver);
  [drawn, scrolledTo, wanting] = [[], [], 0];
  onDone.mockClear();
  requestThumb.mockClear();
  cancelThumb.mockClear();
  given = { lut: null, base: null, onDone };
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it("what a LUT grades has the system under it that a saved edit is from, where that renders the RAW otherwise", async () => {
  tool = toolOf([]);
  await show({}, { base: "libraw" });
  expect([textOf(byId("lut-base")), byId("lut-saved-on")]).toEqual(["base.libraw", undefined]);
  await show({}, { savedOn: "mac" });
  expect(textOf(byId("lut-saved-on"))).toBe("savedOn");
  for (const words of [en, zh]) expect([words.savedOn_mac, words.savedOn_windows]).toEqual([expect.stringMatching(/Mac/), expect.stringMatching(/Windows/)]);
});

describe("a LUT shown twice, in Favorites and in its pack", () => {
  const FAVORITE = "favorites:a";
  const IN_PACK = "library||Pack:a"; // further down the list
  let favorites;
  let pack;
  beforeEach(() => {
    const entry = lutOf("a", { favorite: true });
    favorites = { key: "favorites", special: "favorites", luts: [entry] };
    pack = packOf([entry]);
    tool = toolOf([favorites, pack]);
  });

  it("is still wanted by the cell in view when the other one starts out of view", async () => {
    await show();
    await see([FAVORITE, true], [IN_PACK, false]);
    expect(wanting).toBe(1);
  });

  it("is still wanted by the cell in view when the other one goes without having been seen", async () => {
    await show();
    await see([FAVORITE, true]);
    await show({ groups: [favorites] }); // the pack's filtered out
    expect(wanting).toBe(1);
  });

  it("is wanted by each cell while it is in view, and by none once they left, went or have it", async () => {
    await show();
    await see([FAVORITE, true]);
    await see([IN_PACK, true]); // scrolled to
    expect(wanting).toBe(2);
    await see([FAVORITE, false]);
    expect(wanting).toBe(1);
    await see([FAVORITE, true]); // and back
    await show({ groups: [favorites] });
    expect(wanting).toBe(1);
    await act(async () => tool.thumbs.set("a", "data:image/jpeg;base64,"));
    expect(wanting).toBe(0);
    expect(observers).toHaveLength(0);
    // The picture changed: the cell asks again.
    await act(async () => tool.thumbs.drop("a"));
    await see([FAVORITE, true]);
    expect(wanting).toBe(1);
    expect(requestThumb).toHaveBeenCalledTimes(4);
    expect(cancelThumb).toHaveBeenCalledTimes(3);
  });
});

describe("a big library", () => {
  const luts = (count, from = 0) => Array.from({ length: count }, (_, i) => lutOf(`l${from + i}`));

  it("has one observer for all its cells, and renders no cell for a strength, what is typed in the search or an edit", async () => {
    tool = toolOf([packOf(luts(150)), packOf(luts(150, 150), "Other")]);
    const lut = { id: "l7", name: "l7", strength: 1 };
    await show({}, { lut });
    expect([drawn.length, observers.length, observers[0].cells.size]).toEqual([300, 1, 300]);
    expect(all(container).filter((node) => /\banimate-/.test(node.attributes.class)), "of 300 that wait, none moves").toEqual([]);
    drawn = [];
    for (const strength of [0.8, 0.5]) await show({}, { lut: { ...lut, strength } });
    await show({ grading: true, query: "l" }, { canUndo: true, onUndo: () => {} });
    expect(textOf(container)).toContain("50%");
    expect(drawn).toEqual([]);
  });

  it("renders the one cell whose thumbnail is there, and that one waits no more", async () => {
    tool = toolOf([packOf(luts(5))]);
    await show();
    await see(["library||Pack:l2", true], ["library||Pack:l3", true]);
    drawn = [];
    await act(async () => tool.thumbs.set("l2", "data:image/jpeg;base64,"));
    expect(drawn).toEqual(["l2"]);
    expect([wanting, observers[0].cells.size]).toEqual([1, 4]);
    expect(all(container).filter((node) => node.nodeName === "IMG").map((node) => node.attributes.src)).toEqual(["data:image/jpeg;base64,"]);
  });

  it("renders the two cells the choice goes between", async () => {
    tool = toolOf([packOf(luts(5))]);
    await show({}, { lut: { id: "l1", name: "l1", strength: 1 } });
    drawn = [];
    await show({}, { lut: { id: "l4", name: "l4", strength: 1 } });
    expect(drawn).toEqual(["l1", "l4"]);
  });

  it("asks for none again where they are there as it is opened, nor for a file that was found to be no LUT", async () => {
    tool = toolOf([packOf([...luts(2), lutOf("bad", { error: "not_a_cube" })])]);
    for (const id of ["l0", "l1"]) tool.thumbs.set(id, "data:image/jpeg;base64,");
    await show();
    expect([drawn, observers]).toEqual([["l0", "l1", "bad"], []]);
  });
});

describe("the list as it was left", () => {
  const cursorOn = (id) => ({ cursor: { groupKey: "library||Pack", id } });

  it("is scrolled there as it is opened, and the arrows' cell is brought into view once they move it", async () => {
    tool = toolOf([packOf([lutOf("a"), lutOf("b")])]);
    await show(cursorOn("a"));
    const list = byId("lut-list");
    act(() => propsOf(list).onScroll({ currentTarget: { scrollTop: 480 } }));
    await hide();
    await show();
    expect(byId("lut-list")).not.toBe(list);
    expect([byId("lut-list").scrollTop, scrolledTo]).toEqual([480, []]);
    await show(cursorOn("b"));
    expect(scrolledTo).toEqual(["b"]);
  });

  it("has the groups shut that were, and opens and shuts them by the tool", async () => {
    tool = toolOf([packOf([lutOf("a")]), packOf([lutOf("b")], "Other")]);
    await show({ collapsed: new Set(["library||Other"]) });
    expect(drawn).toEqual(["a"]);
    expect(textOf(byId("lut-toggle-all"))).toBe("collapseAll");
    await press(byId("lut-toggle-all"));
    await press(all(container).find((node) => node.attributes["data-lut-group"] === "Other").childNodes[0]);
    expect(tool.toggleCollapsed.mock.calls).toEqual([[], ["library||Other"]]);
    await show({ collapsed: new Set(["library||Other", "library||Pack"]) });
    expect(textOf(byId("lut-toggle-all"))).toBe("expandAll");
  });
});

describe("the arrow keys", () => {
  const arrow = (more = {}) => {
    const event = { key: "ArrowRight", target: null, defaultPrevented: false, preventDefault: vi.fn(), ...more };
    act(() => onKey(event));
    return [tool.browseTo.mock.calls.splice(0).map(([{ id }]) => id), event.preventDefault.mock.calls.length];
  };
  beforeEach(() => {
    tool = toolOf([packOf([lutOf("a"), lutOf("b")])]);
    return show({}, { lut: { id: "a", name: "a", strength: 1 } });
  });

  it("go to the next LUT", () => {
    expect(arrow()).toEqual([["b"], 1]);
  });

  it.each([
    ["with Shift, which moves a layer by ten", { shiftKey: true }],
    ["with a modifier", { metaKey: true }],
    ["that something else has had (a slider)", { defaultPrevented: true }],
    ["typed in a field", { target: Object.assign(new FakeNode("INPUT"), {}) }],
  ])("leave the list alone %s", (_what, more) => {
    expect(arrow(more)).toEqual([[], 0]);
  });
});

describe("as a panel of the editor", () => {
  beforeEach(() => {
    tool = toolOf([packOf([lutOf("a"), lutOf("b")])]);
  });

  it("Escape in the search closes it, but not one an IME has, one held down from before, nor another key", async () => {
    await show();
    const typed = (key, { isComposing = false, repeat = false } = {}) => {
      const event = { key, repeat, nativeEvent: { isComposing }, preventDefault: vi.fn() };
      search.props.onKeyDown(event);
      return [onDone.mock.calls.length, event.preventDefault.mock.calls.length];
    };
    expect([typed("a"), typed("Escape", { isComposing: true }), typed("Escape", { repeat: true }), typed("Escape")])
      .toEqual([[0, 0], [0, 0], [0, 0], [1, 1]]);
  });

  it("has the library's folder and Done at its foot, and leaves its title and Add LUTs to the row over it", async () => {
    await show({}, { lut: { id: "a", name: "a", strength: 1 } });
    const foot = byId("lut-panel").childNodes.at(-1);
    expect(all(foot).filter(({ nodeName }) => nodeName === "BUTTON")).toEqual([byId("lut-library-footer"), byId("panel-done")]);
    const button = byId("panel-done");
    await press(button);
    expect(onDone.mock.calls).toEqual([[button]]);
    expect(tool.select).not.toHaveBeenCalled(); // the LUT stays on
    expect([byId("lut-add"), textOf(container).includes("title")]).toEqual([undefined, false]);
  });

  it("has no strip over the list where nothing is to be said in it, before the library is read", async () => {
    tool = { ...toolOf([]), library: null, loading: true };
    await show();
    const [head] = byId("lut-panel").childNodes;
    expect([head.childNodes, head.attributes.class.split(" ").includes("empty:hidden")]).toEqual([[], true]);
    expect(textOf(byId("lut-list"))).toBe("loading");
  });

  it("says a built-in LUT in the app's language, and offers nothing of a file for it", async () => {
    const mono = { ...lutOf("builtin:mono"), name: "Mono", group: "mono", source: "builtin", path: "/app/mono.cube", lutSize: 33, log: false };
    tool = toolOf([packOf([mono], "builtIn.groups.mono")]);
    tool.library = { ...tool.library, luts: [mono], library: { dir: "/luts", count: 0, bytes: 0 } };
    await show({}, { lut: { id: mono.id, name: "Mono", strength: 1 } });
    const [cell] = all(container).filter((node) => node.attributes["data-lut-cell"]);
    expect([textOf(cell), cell.attributes.title, textOf(byId("lut-selected-name"))]).toEqual(Array(3).fill("builtIn.names.mono"));
    expect([textOf(byId("lut-info")), byId("lut-info").attributes.title, byId("lut-info-reveal")]).toEqual(["33³ · infoBuiltIn", undefined, undefined]);
    await act(async () => propsOf(cell).onContextMenu({ preventDefault() {}, clientX: 0, clientY: 0 }));
    expect(menu.items.map(({ key }) => key)).toEqual(["fav"]);
    // No LUT of the user's: no library folder to open.
    expect(byId("lut-library-footer")).toBe(undefined);
  });

  it("a file and a folder are added from the row over it", async () => {
    await act(async () => root.render(<AddLuts tool={tool} />));
    for (const id of ["lut-import", "lut-add-folder"]) {
      await press(byId("lut-add"));
      await press(byId(id));
      expect(byId("lut-add-menu")).toBe(undefined);
    }
    expect([tool.importPaths.mock.calls, tool.addFolder.mock.calls.length]).toEqual([[[null]], 1]);
    await act(async () => root.render(<AddLuts tool={{ ...tool, importing: true }} />));
    expect(propsOf(byId("lut-add")).disabled).toBe(true);
  });
});

it("Compare is held by its button, and let go of however the press ends", async () => {
  tool = toolOf([packOf([lutOf("a")])]);
  await show({}, { lut: { id: "a", name: "a", strength: 1 } });
  const button = propsOf(byId("lut-compare"));
  button.onPointerDown({ pointerId: 1, currentTarget: {} });
  expect(tool.setComparing.mock.calls).toEqual([[true]]);
  for (const end of ["onPointerUp", "onPointerCancel", "onLostPointerCapture"]) button[end]({});
  expect(tool.stopComparing).toHaveBeenCalledTimes(3);
});
