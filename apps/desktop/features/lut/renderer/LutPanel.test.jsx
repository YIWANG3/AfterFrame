// The panel's cells asking for their thumbnails: the real panel on react-dom,
// with the observers played by the test.

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LutPanel from "./LutPanel";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
vi.mock("../../../src/api", () => ({ default: {} }));
vi.mock("../../../src/ui", () => ({ SliderRow: () => null, Spinner: () => null, TextInput: () => null }));
vi.mock("../../../src/components/FaceMenu", () => ({ default: () => null }));

// Just enough of a document for react-dom to build the panel in.
class FakeNode {
  constructor(tag, document) {
    Object.assign(this, { nodeType: 1, nodeName: tag, tagName: tag, ownerDocument: document, style: {}, attributes: {} });
    this.namespaceURI = "http://www.w3.org/1999/xhtml";
  }

  addEventListener() {}
  removeEventListener() {}
  appendChild() {}
  insertBefore() {}
  removeChild() {}
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this.attributes[name]; }
}
function stubDocument() {
  const document = { nodeType: 9, addEventListener: () => {}, removeEventListener: () => {} };
  Object.assign(document, {
    createElement: (tag) => new FakeNode(tag.toUpperCase(), document),
    createElementNS: (ns, tag) => new FakeNode(tag, document),
    createTextNode: () => ({ nodeType: 3 }),
  });
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { document, addEventListener: () => {}, removeEventListener: () => {}, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return document;
}

// The cells being watched. `see` is an observer's report on one of them: a
// real one's first says whether the cell is in view, either way.
let observers;
class FakeObserver {
  constructor(report) {
    this.report = report;
    observers.add(this);
  }

  observe(el) { this.cell = `${el.attributes["data-lut-group-key"]}:${el.attributes["data-lut-cell"]}`; }
  disconnect() { observers.delete(this); }
}
const see = (cell, isIntersecting) => act(async () => {
  [...observers].find((o) => o.cell === cell).report([{ isIntersecting }]);
});

const entry = { id: "a", name: "A", group: "Pack", source: "library", root: "", favorite: true, recent: -1 };
const favorites = { key: "favorites", special: "favorites", luts: [entry] };
const pack = { key: "library||Pack", title: "Pack", source: "library", root: "", luts: [entry] };
const FAVORITE = "favorites:a";
const IN_PACK = "library||Pack:a"; // further down the list

let root;
let wanting; // how many cells want the LUT's thumbnail, as the hook counts them
const requestThumb = vi.fn(() => { wanting += 1; });
const cancelThumb = vi.fn(() => { wanting -= 1; });
const show = ({ groups = [favorites, pack], thumb } = {}) => act(async () => root.render(
  <LutPanel
    lut={null}
    tool={{
      library: { luts: [entry], folders: [], library: { dir: "", count: 1, bytes: 0 } },
      query: "", groups, errors: {}, cursor: null, view: { filter: "all", hideLog: false, columns: 3 },
      requestThumb, cancelThumb, thumbFor: () => thumb, thumbAspect: 1,
    }}
  />,
));

beforeEach(() => {
  const document = stubDocument();
  observers = new Set();
  vi.stubGlobal("IntersectionObserver", FakeObserver);
  wanting = 0;
  requestThumb.mockClear();
  cancelThumb.mockClear();
  root = createRoot(new FakeNode("DIV", document));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

describe("a LUT shown twice, in Favorites and in its pack", () => {
  it("is still wanted by the cell in view when the other one starts out of view", async () => {
    await show();
    await see(FAVORITE, true);
    await see(IN_PACK, false);
    expect(wanting).toBe(1);
  });

  it("is still wanted by the cell in view when the other one goes without having been seen", async () => {
    await show();
    await see(FAVORITE, true);
    await show({ groups: [favorites] }); // the pack's filtered out
    expect(wanting).toBe(1);
  });

  it("is wanted by each cell while it is in view, and by none once they left, went or have it", async () => {
    await show();
    await see(FAVORITE, true);
    await see(IN_PACK, true); // scrolled to
    expect(wanting).toBe(2);
    await see(FAVORITE, false);
    expect(wanting).toBe(1);
    await see(FAVORITE, true); // and back
    await show({ groups: [favorites] });
    expect(wanting).toBe(1);
    await show({ groups: [favorites], thumb: "data:image/jpeg;base64," });
    expect(wanting).toBe(0);
    expect(observers.size).toBe(0);
    // The picture changed: the cell asks again.
    await show({ groups: [favorites] });
    await see(FAVORITE, true);
    expect(wanting).toBe(1);
    expect(requestThumb).toHaveBeenCalledTimes(4);
    expect(cancelThumb).toHaveBeenCalledTimes(3);
  });
});
