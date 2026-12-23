// Where the layers are drawn, of the plan they are placed by (usePlacedLayers.js, R5's C4b,
// audit R5H-10): the same object for a layer drawn the same, and where drawablesOf throws,
// none, `failed`, told of once a photo.

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const drawing = vi.hoisted(() => ({ throws: false }));
vi.mock("../render/drawables", () => ({
  drawablesOf: (plan) => {
    if (drawing.throws) throw new Error("no such node");
    return plan.nodes;
  },
}));

import { usePlacedLayers } from "./usePlacedLayers";

function stubDocument() {
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = { ...on, nodeType: 9 };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document };
}

let root;
let got;
function Host(props) {
  got = usePlacedLayers(props);
  return null;
}
const show = (props) => act(async () => root.render(<Host blobs={null} {...props} />));
const planOf = (...layers) => ({ nodes: layers.map((layer) => ({ id: layer.id, layer })) });

beforeEach(() => {
  root = createRoot(stubDocument());
  drawing.throws = false;
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("usePlacedLayers", () => {
  it("places each layer by id, the same object for as long as it is drawn the same", async () => {
    await show({ plan: planOf({ id: "a", x: 1 }, { id: "b", x: 2 }), item: "p" });
    const first = got.placed;
    expect([...first.keys()]).toEqual(["a", "b"]);
    await show({ plan: planOf({ id: "a", x: 1 }, { id: "b", x: 3 }), item: "p" });
    expect(got.placed.get("a")).toBe(first.get("a"));
    expect(got.placed.get("b")).toEqual({ id: "b", x: 3 });
    expect(got.failed).toBe(false);
    await show({ plan: planOf({ id: "a", x: 1 }), on: false, item: "p" });
    expect(got).toEqual({ placed: null, within: null, failed: false });
  });

  it("says of each that is in groups that are seen through which, and nothing of the others", async () => {
    const groups = [{ id: "g", opacity: 50 }, { id: "h", opacity: 20 }];
    await show({ plan: { nodes: [{ id: "a", layer: { id: "a" } }, { id: "b", layer: { id: "b" }, within: groups }] }, item: "p" });
    expect([...got.within]).toEqual([["b", groups]]);
    // The layer it places is the layer alone: the same object while only its group is another.
    const b = got.placed.get("b");
    expect(b).toEqual({ id: "b" });
    const seenThrough = [{ id: "g", opacity: 40 }];
    await show({ plan: { nodes: [{ id: "a", layer: { id: "a" } }, { id: "b", layer: { id: "b" }, within: seenThrough }] }, item: "p" });
    expect(got.placed.get("b")).toBe(b);
    expect(got.within.get("b")).toEqual(seenThrough);
  });

  it("where the plan's nodes cannot be had, places none, fails, and tells of it once a photo", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    drawing.throws = true;
    await show({ plan: planOf({ id: "a" }), item: "p" });
    expect(got).toEqual({ placed: null, within: null, failed: true });
    await show({ plan: planOf({ id: "a", x: 2 }), item: "p" });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0].join(" ")).toContain("no such node");
    await show({ plan: planOf({ id: "a", x: 3 }), item: "q" });
    expect(warn).toHaveBeenCalledTimes(2);
    drawing.throws = false;
    await show({ plan: planOf({ id: "a", x: 4 }), item: "q" });
    expect(got.failed).toBe(false);
  });
});
