// A camera's logo in the frame drawn as another of that camera's (logoCommands.js): of one the
// user put in, and of the template's own.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { withBrandLogos } from "../render/frameLogos";
import { boxOf } from "./fieldCommands";
import { frameOf } from "./frameCommands";
import { logoNeed } from "./bindings";
import { cameraLogoAs } from "./logoCommands";
import { placeIn } from "./nodeTree";
import { logoRefOfPicture } from "./pictures";
import { seenNode } from "./seenNodes";
import { framed, openBoard, pictureAt } from "./testing/boardEdit";
import { logoOfNeed, registry, stubbedDocument } from "./testing/todaysFrame";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

// A brand with a compact mark (0.578 of a slot), a wordmark (0.276, picked 0.38) and one of
// several lines (0.519, picked 1.9).
const exif = { make: "Hasselblad", camera_model: "X2D 100C", lens_model: "XCD 55V", focal_length: 55, aperture: 2.5, shutter_speed: 0.01, iso: 64 };
const PICKED = { symbol: 0.578, wordmark: 0.38, christmas: 1.9 };
const refOf = (variant) => ({ variant, kind: null, strict: false, scope: "brand", brandOnly: true });

const ctxOf = ({ board, env }) => (doc) => ({ ...board.contextOf(doc), env, layoutOf: board.layoutOf });
const seenIn = (edit, id) => seenNode(edit.doc, id, edit.board.layoutOf(edit.doc));
const boxIn = (edit, id) => boxOf(id, edit.board.layoutOf(edit.doc));
const markIn = (edit, id) => markOf(edit)(logoRefOfPicture(seenIn(edit, id))).id;
// As useFrameTool.cameraMarkOf.
const markOf = ({ env }) => (ref) => {
  const need = logoNeed(ref, env, "s1");
  return need && { id: need.personal ? null : need.variant.id, mine: need.personal, variant: need.variant };
};
const as = (edit, id, variant) => {
  const ref = refOf(variant);
  return edit.run((doc, head) => cameraLogoAs(doc, id, ref, { contextOf: ctxOf(edit), head, image: logoOfNeed(logoNeed(ref, edit.env, "s1")), markOf: markOf(edit) }));
};
const natural = (variant) => {
  const { naturalWidth: w, naturalHeight: h } = logoOfNeed(logoNeed(refOf(variant), { exif: { s1: exif }, registry }, "s1"));
  return { w, h };
};

describe("one the user put in", () => {
  const put = ({ y = 1.12, margin = 0.6, scale = 0.02, ...look } = {}) => openBoard({ exif }).margins({ bottom: margin }).add(pictureAt(
    "cam", { src: "data:hb", natural: natural("symbol"), name: "Hasselblad", logo: { ...refOf("symbol"), color: "#884400" } }, { x: 0.8, y, scale, ...look },
  ));

  it("is that mark, in the colour it had, in one step", () => {
    const edit = put();
    const { steps } = edit;
    as(edit, "cam", "wordmark");
    expect(edit.steps).toBe(steps + 1);
    expect(markIn(edit, "cam")).toBe("wordmark");
    expect(placeIn(edit.doc, "cam").node).toMatchObject({ source: { kind: "brand-logo", logoRef: { variant: "wordmark" } }, tint: { color: "#884400" }, natural: natural("wordmark") });
  });

  it("is as tall as that mark is beside the one before, and back as tall as it was", () => {
    const edit = put();
    const was = boxIn(edit, "cam");
    for (const variant of ["wordmark", "christmas", "symbol"]) {
      as(edit, "cam", variant);
      const { size } = boxIn(edit, "cam");
      expect(size.h / was.size.h, variant).toBeCloseTo(PICKED[variant] / PICKED.symbol, 6);
      expect(size.w / size.h, variant).toBeCloseTo(natural(variant).w / natural(variant).h, 6);
    }
  });

  it("is where it was: from the edge it is pinned to along the artboard, about its middle up and down", () => {
    const edit = put();
    const { place } = placeIn(edit.doc, "cam").node;
    const was = boxIn(edit, "cam");
    as(edit, "cam", "wordmark");
    expect(placeIn(edit.doc, "cam").node.place.h).toEqual(place.h);
    expect(place.h.edge).toBe("right");
    const now = boxIn(edit, "cam");
    expect(now.middle.x + now.size.w / 2).toBeCloseTo(was.middle.x + was.size.w / 2, 9);
    expect(now.middle.y).toBeCloseTo(was.middle.y, 9);
  });

  it("is no taller than 0.8 of the bar it is in, and in it, but as tall as it was at least", () => {
    const margin = 0.2;
    const edit = put({ margin, y: 1.1, scale: 0.05 });
    const { size: { h: whole } } = edit.board.layoutOf(edit.doc);
    as(edit, "cam", "christmas");
    const { middle, size } = boxIn(edit, "cam");
    expect(size.h).toBeCloseTo(0.8 * margin, 6);
    expect(middle.y - size.h / 2).toBeGreaterThanOrEqual(whole - margin - 1e-9);
    expect(middle.y + size.h / 2).toBeLessThanOrEqual(whole + 1e-9);

    // The user has made it larger than the bar gives one room for.
    const large = put({ margin, y: 1.1, scale: 0.17 });
    const { h } = boxIn(large, "cam").size;
    expect(h).toBeGreaterThan(0.8 * margin);
    as(large, "cam", "christmas");
    expect(boxIn(large, "cam").size.h).toBeCloseTo(h, 6);
  });

  it("is as large as it was where nothing is known of the mark it was", () => {
    const edit = put();
    const { h } = boxIn(edit, "cam").size;
    const ref = refOf("wordmark");
    edit.run((doc, head) => cameraLogoAs(doc, "cam", ref, { contextOf: ctxOf(edit), head, image: logoOfNeed(logoNeed(ref, edit.env, "s1")), markOf: () => null }));
    expect(boxIn(edit, "cam").size.h).toBeCloseTo(h, 6);
  });
});

describe("the template's own", () => {
  const LOGO = "frame/logo";
  const open = (id = "bar-dark") => framed(id, { exif });
  const overrideOf = ({ doc }) => frameOf(doc).overrides.logo;

  it("is that mark in the colour the template has there, and says so of nothing else", () => {
    const edit = open();
    const { tint } = seenIn(edit, LOGO);
    expect([markIn(edit, LOGO), tint]).toEqual(["symbol", { color: expect.stringMatching(/^#f/) }]);
    as(edit, LOGO, "wordmark");
    expect([markIn(edit, LOGO), seenIn(edit, LOGO).tint]).toEqual(["wordmark", tint]);
    expect(Object.keys(overrideOf(edit))).toEqual(["source"]);
  });

  it("is the template's own again with the mark the template has, and no change", () => {
    const edit = open();
    const { doc } = edit;
    as(as(edit, LOGO, "wordmark"), LOGO, "symbol");
    expect(overrideOf(edit)).toBeUndefined();
    expect(edit.doc).toEqual(doc);
  });

  it("keeps the colour chosen for it, with any mark", () => {
    const tint = { color: "#cc0011", own: true };
    const edit = open().change(LOGO, { tint });
    as(edit, LOGO, "wordmark");
    expect([markIn(edit, LOGO), overrideOf(edit).tint]).toEqual(["wordmark", tint]);
    as(edit, LOGO, "symbol");
    expect(overrideOf(edit)).toEqual({ tint });
  });

  it("keeps the size given to it, as much larger or smaller as that mark is, and back it is the one given", () => {
    const edit = open();
    edit.change(LOGO, { width: 0.04 });
    const given = overrideOf(edit).height;
    expect(given).toBeGreaterThan(0);
    as(edit, LOGO, "wordmark");
    expect(overrideOf(edit).height / given).toBeCloseTo(PICKED.wordmark / PICKED.symbol, 6);
    as(edit, LOGO, "symbol");
    expect(overrideOf(edit).height).toBeCloseTo(given, 6);
    expect(overrideOf(edit).source).toBeUndefined();
  });

  it("is the template's own, with one of my logos standing for the camera's, where that one is picked", () => {
    const edit = open();
    edit.surroundings({ registry: withBrandLogos(registry, { hasselblad: "mine" }, [{ id: "mine", name: "Mine", width: 300, height: 100, path: "/m.png", tintable: true }]) });
    const mine = markOf(edit)(refOf("symbol"));
    expect(mine).toMatchObject({ id: null, mine: "mine" });
    as(edit, LOGO, "symbol");
    expect(overrideOf(edit)).toBeUndefined();
  });
});
