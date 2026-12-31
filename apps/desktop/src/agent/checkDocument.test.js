// What the page alone can say of an agent's document (checkDocument.js): its colours, by how
// each is read where it is drawn, and its camera. Which layers are not seen is
// layerDocument.test.js's, on a document that is laid out; but for a logo, which it has none of.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createImageLayer, createShapeLayer, createTextLayer, findNode } from "../../shared/editDocument.mjs";
import { framed } from "../../shared/fixtures/edit-document.json";
import { MOCKUPS } from "../components/editor/mockups";
import { checkDocument, unseenIn } from "./checkDocument";

// The names the page knows, of those used here.
beforeEach(() => vi.stubGlobal("CSS", { supports: (_property, value) => /^(#[0-9a-f]{3}|#[0-9a-f]{6}|white|rgba\(.*\))$/i.test(value) }));
afterEach(() => vi.unstubAllGlobals());

const ANCHOR = { u: 0.5, v: 0.5 };
const example = () => JSON.parse(JSON.stringify(framed));
const boardOf = (doc) => doc.artboards[0];
const photoOf = (doc) => boardOf(doc).children[0];
const instanceOf = (doc) => boardOf(doc).children.find(({ type }) => type === "instance");
const withLayer = (node) => { const doc = example(); photoOf(doc).children = [node]; return doc; };
const why = (doc) => { try { checkDocument(doc); return null; } catch (error) { return error.message; } };
const strange = (at, value) => `The recipe's ${at} is ${JSON.stringify(value)}, and a colour is #rrggbb. Nothing was saved.`;
const LAYER = "artboards[0].children[0].children[0]";

describe("the colours of a document", () => {
  it("of the app's own are all taken", () => {
    expect(why(example())).toBe(null);
  });

  it("of a text are six digits, or none at all, but for its outline's", () => {
    const text = (patch) => withLayer(createTextLayer({ id: "t", text: "x", anchor: ANCHOR, ...patch }));
    for (const patch of [{ fillColor: "#FF8800" }, { fillColor: "ff8800" }, { fillColor: "transparent" }, { strokeColor: "white" }, { strokeColor: "#fff" }]) expect(why(text(patch))).toBe(null);
    for (const [field, value] of [
      ["fillColor", "red"], ["fillColor", "#fff"], ["fillColor", "rgba(1,2,3,0.5)"], ["gradientTo", "blue"], ["bgColor", ""], ["bgGradFrom", 7],
      ["shadowColor", "black"], ["glowColor", "warm"], ["strokeGradFrom", "red"], ["strokeColor", "reddish"],
    ]) expect(why(text({ [field]: value }))).toBe(strange(`${LAYER}.${field}`, value));
  });

  it("of a wash and of the artboard are those of the way they are filled", () => {
    const wash = (patch) => withLayer(createShapeLayer({ id: "w", anchor: null, ...patch }));
    expect(why(wash({ mode: "solid", color: "white", gradient: { from: "none", to: "none" } }))).toBe(null);
    expect(why(wash({ mode: "solid", color: "dark" }))).toBe(strange(`${LAYER}.color`, "dark"));
    expect(why(wash({ mode: "gradient", color: "none", gradient: { from: "#000000", to: "#ffffff" } }))).toBe(null);
    expect(why(wash({ mode: "gradient", gradient: { from: "#000000", to: "white" } }))).toBe(strange(`${LAYER}.gradient.to`, "white"));
    const filled = (fill) => { const doc = example(); boardOf(doc).fill = fill; return doc; };
    expect(why(filled(null))).toBe(null);
    expect(why(filled({ kind: "solid", color: "white" }))).toBe(null);
    expect(why(filled({ kind: "solid", color: "sand" }))).toBe(strange("artboards[0].fill.color", "sand"));
    expect(why(filled({ kind: "gradient", gradient: { angle: 0, stops: [{ pos: 0, color: "#000000" }, { pos: 1, color: "night" }] } })))
      .toBe(strange("artboards[0].fill.gradient.stops[1].color", "night"));
  });

  it("of a logo's tint, of the photo's own edge and of what a frame has otherwise are looked at too", () => {
    expect(why(withLayer(createImageLayer({ id: "l", anchor: ANCHOR, scale: 0.1, tint: { color: "gold leaf" } })))).toBe(strange(`${LAYER}.tint.color`, "gold leaf"));
    const doc = example();
    photoOf(doc).style = { ...photoOf(doc).style, innerBorderColor: "gold" };
    expect(why(doc)).toBe(strange("artboards[0].children[0].style.innerBorderColor", "gold"));
    const other = example();
    instanceOf(other).overrides = { model: { fillColor: "gold" } };
    expect(why(other)).toBe(strange(`${findNode(other, instanceOf(other).id).path}.overrides["model"].fillColor`, "gold"));
  });
});

it("a frame's camera is one there is a picture of, or the photo's own", () => {
  const around = (mockup) => { const doc = example(); instanceOf(doc).params = { ...instanceOf(doc).params, mockup }; return doc; };
  for (const mockup of [undefined, null, {}, { id: "auto" }, { id: MOCKUPS[0].id }]) expect(why(around(mockup))).toBe(null);
  expect(why(around({ id: "no-such-camera" }))).toMatch(/^The recipe's frame is around the camera "no-such-camera", and there is no picture of that: get_editor_capabilities frame_cameras/);
});

it("a camera without a logo leaves a layer with nothing to see; one there is a picture of does not", () => {
  const doc = example();
  boardOf(doc).children.push(...["none", "some"].map((id) => createImageLayer({ id, height: 0.1, source: { kind: "brand-logo", logoRef: {}, bind: "driver" } })));
  const layout = { size: { w: 1, h: 1 }, boxes: {}, texts: {}, logos: { none: null, some: { src: "x", natural: { w: 1, h: 1 }, height: 0.1 } } };
  expect(unseenIn(doc, layout)).toEqual([{ id: "none", why: "noLogo" }]);
  // Nobody knows whether it has one where the list of them could not be read: the save says that.
  expect(unseenIn(doc, { ...layout, wantedLogos: { none: null } })).toEqual([]);
});
