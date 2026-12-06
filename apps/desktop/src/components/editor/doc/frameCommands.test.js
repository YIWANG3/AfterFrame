import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createGroup, createInstance, createShapeLayer, createTextLayer, deepFreeze, docEquals, validateDoc } from "../../../../shared/editDocument.mjs";
import { makeFrames, mirrorGeometry, turnGeometry } from "../../../../shared/editGeometry.mjs";
import { FRAME_TEMPLATES } from "../frameTemplates";
import { GENERIC_MOCKUPS, MOCKUPS } from "../mockups";
import { templateLayoutUnit } from "../render/frameRender";
import { addAttached, boardOf, patchBoard, patchPhoto, photoOf, setBoardChildren, setGeometry, setNodeFields } from "./commands";
import { componentId } from "./components";
import { canvasToLegacy } from "./legacy";
import {
  addPlaced, applyTemplate, componentOf, frameOf, hasCameraLogo, patchOverride, photoBgPatch, placedOf, removeFrame, replaceOnBoard, setHidden,
  setMockup, setOverride, unitOf, withCameraPad, withUsedComponents,
} from "./frameCommands";
import { PHOTO_ID, photoDoc } from "./photoDoc";
import { builtin, framed, openBoard, ownLogo, ownSticker, ownText, userTemplate } from "./testing/boardEdit";
import { EXIF, SCREEN, stubbedDocument } from "./testing/todaysFrame";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const CANON = { exif: EXIF["Canon R5"] };
const EDGES = ["top", "right", "bottom", "left"];
const NO_MARGINS = { top: 0, right: 0, bottom: 0, left: 0 };

const place = { h: { edge: "left", d: 0.1 }, v: { edge: "top", d: 0.1 }, of: "parent" };
const text = (id, patch) => createTextLayer({ id, text: id, fontSize: 60, place, ...patch });

// Documents, frozen through and through: a command that wrote in one would throw.
const bare = () => openBoard().doc;
const of = (template, doc = bare()) => deepFreeze(applyTemplate(doc, builtin(template), CANON));
const withOwn = (doc, ...ids) => deepFreeze(ids.reduce((out, id) => addPlaced(out, text(id)), doc));
const idsOf = (nodes) => nodes.map(({ id }) => id);
const idsOnBoard = (doc) => idsOf(boardOf(doc).children);

const sound = (doc) => expect(validateDoc(doc, { transition: true })).toEqual([]);
const aspect = (doc) => boardOf(doc).size.aspect;
const padOf = (doc) => boardOf(doc).size.pad;
const styleOf = (doc) => photoOf(doc).style;
const mockupOf = (doc) => frameOf(doc).params.mockup;
const unitIn = (doc) => unitOf(doc, componentOf(doc), mockupOf(doc));
const userAspect = (doc, value) => patchBoard(doc, { size: { ...boardOf(doc).size, aspect: value } });

function closePads(actual, expected, digits = 9) {
  for (const edge of EDGES) expect(actual[edge], edge).toBeCloseTo(expected[edge], digits);
}

describe("what there is of a frame", () => {
  it("is nothing on a photo alone", () => {
    expect([frameOf(bare()), componentOf(bare()), placedOf(bare())]).toEqual([null, null, []]);
  });

  it("is the template's instance, its component, and what is the user's own", () => {
    const doc = withOwn(of("bar-id"), "a", "b");
    expect(frameOf(doc)).toMatchObject({ id: "frame", component: componentId(builtin("bar-id").def), slots: { photo: PHOTO_ID } });
    expect(componentOf(doc)).toEqual(builtin("bar-id"));
    expect(idsOf(placedOf(doc))).toEqual(["a", "b"]);
  });

  it("a template that is pinned is not the user's own", () => {
    const doc = withOwn(of("bar-id"), "a");
    expect(idsOf(placedOf(setNodeFields(doc, "frame", { place })))).toEqual(["a"]);
  });
});

describe("applyTemplate", () => {
  it.each(FRAME_TEMPLATES.map(({ id }) => [id]))("%s is sound, and taken away again it is no edit", (id) => {
    const doc = of(id);
    sound(doc);
    const out = removeFrame(doc, { keepPlaced: true });
    expect(docEquals(out, bare())).toBe(true);
    expect(out.components).toEqual({});
  });

  it("has margins as many of the template's units as it says", () => {
    const doc = of("bar-id");
    const unit = templateLayoutUnit(builtin("bar-id").def, 1.5, 1);
    expect(unitIn(doc)).toBe(unit);
    expect(padOf(doc)).toEqual({ ...NO_MARGINS, bottom: 0.122 * unit });
  });

  it("is put right over the photo, under what is the user's own", () => {
    expect(idsOnBoard(of("bar-id", withOwn(bare(), "a")))).toEqual([PHOTO_ID, "frame", "a"]);
  });

  it("is put where the one before it was", () => {
    const doc = withOwn(of("bar-id"), "a");
    const moved = deepFreeze(setBoardChildren(doc, [...boardOf(doc).children.filter(({ id }) => id !== "frame"), frameOf(doc)]));
    expect(idsOnBoard(of("bar-full", moved))).toEqual([PHOTO_ID, "a", "frame"]);
  });

  it("leaves what is the user's own as it is, the very nodes (N16)", () => {
    const doc = withOwn(of("bar-id"), "a", "b");
    const out = of("camera-screen", doc);
    expect(placedOf(out)).toHaveLength(2);
    placedOf(out).forEach((node, i) => expect(node).toBe(placedOf(doc)[i]));
  });

  it.each(["bar-id", "bar-full"])("%s, over one that was changed, has none of its changes", (id) => {
    const changed = deepFreeze(setHidden(setOverride(of("bar-full"), "model", { fontSize: 90 }), "lens", true));
    const { overrides, hidden } = frameOf(of(id, changed));
    expect([overrides, hidden]).toEqual([{}, []]);
  });

  it("leaves no template in the document that nothing is of", () => {
    const { components } = of("bar-full", of("bar-id"));
    expect(Object.values(components).map(({ id }) => id)).toEqual(["bar-full"]);
  });

  it("is the document itself where that is the template there is, unchanged", () => {
    const doc = of("camera-screen");
    expect(applyTemplate(doc, builtin("camera-screen"), CANON)).toBe(doc);
  });

  describe("the ratio and the photo's style (N14)", () => {
    const put = (doc, component) => deepFreeze(applyTemplate(doc, component, CANON));
    const STYLE = { radius: 0.03, shadow: 0.2 };
    const OWN_STYLE = { radius: 0.5, shadow: 0 };

    it("are what the template says", () => {
      const doc = put(bare(), userTemplate({ aspect: "4:5", photo: STYLE }));
      expect([aspect(doc), styleOf(doc)]).toEqual(["4:5", STYLE]);
    });

    it("are none where it says none", () => {
      const own = patchPhoto(bare(), { style: OWN_STYLE });
      expect(styleOf(put(own, userTemplate({ photo: null })))).toBe(null);
    });

    it("are the user's where it says nothing", () => {
      const own = userAspect(patchPhoto(bare(), { style: OWN_STYLE }), "9:16");
      const doc = put(own, builtin("bar-id"));
      expect([aspect(doc), styleOf(doc)]).toEqual(["9:16", OWN_STYLE]);
    });

    it("are not what the template before said", () => {
      const doc = put(put(bare(), userTemplate({ aspect: "4:5", photo: STYLE })), builtin("bar-id"));
      expect([aspect(doc), styleOf(doc)]).toEqual([null, null]);
    });

    // As a copy of the document, cloneState's, has it.
    it.each([
      ["the style", { photo: STYLE }, (doc) => patchPhoto(doc, { style: { ...STYLE } }), styleOf],
      ["the ratio", { aspect: { w: 4, h: 5 } }, (doc) => userAspect(doc, { w: 4, h: 5 }), aspect],
    ])("are not what the template before said, in another object (%s)", (_what, canvas, copied, read) => {
      const before = deepFreeze(copied(put(bare(), userTemplate(canvas))));
      sound(before);
      expect(read(put(before, builtin("bar-id")))).toBe(null);
    });

    it("are the user's where that is another than the template before said", () => {
      const before = put(bare(), userTemplate({ aspect: "4:5", photo: STYLE }));
      const doc = put(userAspect(patchPhoto(before, { style: OWN_STYLE }), "9:16"), builtin("bar-dark"));
      expect([aspect(doc), styleOf(doc)]).toEqual(["9:16", OWN_STYLE]);
    });
  });

  describe("the background", () => {
    const fillOf = (bg) => boardOf(applyTemplate(bare(), userTemplate({ bg }), CANON)).fill;
    const G = { from: "#102030", to: "#405060", angle: 45 };

    it.each([
      ["a colour alone", { color: "#101010" }, { kind: "solid", color: "#101010" }],
      ["a solid one", { mode: "solid", color: "#101010" }, { kind: "solid", color: "#101010" }],
      // The panel keeps the gradient and the blur there were, for when it is switched back.
      ["a solid one that keeps a gradient and a blur", { mode: "solid", color: "#101010", gradient: G, blur: 12 }, { kind: "solid", color: "#101010", gradient: G, blur: 12 }],
      ["a colour with what is no mode", { type: "solid", color: "#101010" }, { kind: "solid", color: "#101010" }],
      ["a blur", { mode: "blur", blur: 60 }, { kind: "derived", mode: "blur" }],
      ["the photo's colours", { mode: "palette" }, { kind: "derived", mode: "palette" }],
      ["a gradient", { mode: "gradient", gradient: { from: "#000000", to: "#ffffff", angle: 45 } }, { kind: "gradient" }],
    ])("%s", (_what, bg, expected) => expect(fillOf(bg)).toMatchObject(expected));

    it.each([["none", null], ["a mode alone", { mode: "solid" }]])("%s is white", (_what, bg) => {
      expect(fillOf(bg)).toMatchObject({ kind: "solid", color: "#ffffff" });
    });

    it.each([["gradient"], ["solid"]])("is the user's to change: the template's own stays as it is (%s)", (mode) => {
      const component = userTemplate({ bg: { mode, color: "#101010", gradient: G } });
      const { fill } = boardOf(applyTemplate(bare(), component, CANON));
      expect(Object.values(fill)).not.toContain(component.def.canvas.bg.gradient);
    });
  });

  it("keeps what the artboard's size has that this does not know", () => {
    const doc = deepFreeze(patchBoard(bare(), { size: { ...boardOf(bare()).size, later: "kept" } }));
    const on = of("camera-screen", doc);
    expect(boardOf(on).size.later).toBe("kept");
    expect(boardOf(removeFrame(on, { keepPlaced: true })).size.later).toBe("kept");
  });

  it.each([
    ["landscape", { w: 6000, h: 4000 }],
    ["portrait", { w: 4000, h: 6000 }],
  ])("asks for the camera of a photo's shape, without one of its own (%s)", (shape, s1) => {
    const doc = applyTemplate(openBoard({ s1 }).doc, builtin("camera-screen"), { exif: {} });
    expect(mockupOf(doc).id).toBe(GENERIC_MOCKUPS[shape]);
  });

  it.each([
    ["the template's on the artboard", (doc) => setBoardChildren(doc, [...boardOf(doc).children, text("frame")])],
    ["one of its elements' on the artboard", (doc) => setBoardChildren(doc, [...boardOf(doc).children, text("frame/model")])],
    ["one of its elements' on the photo", (doc) => addAttached(doc, {
      layerId: PHOTO_ID, node: createTextLayer({ id: "frame/model", text: "a", fontSize: 60, anchor: { u: 0.5, v: 0.5 } }),
    })],
  ])("is not put on beside a node with %s id", (_what, make) => {
    const doc = deepFreeze(make(bare()));
    sound(doc);
    expect(() => applyTemplate(doc, builtin("bar-full"), CANON)).toThrow(RangeError);
  });
});

describe("removeFrame", () => {
  const doc = () => withOwn(of("camera-screen"), "a", "b");

  it.each([[undefined], [{}], [{ keepPlaced: null }]])("has to be told whether what is the user's own stays (%j)", (options) => {
    expect(() => removeFrame(doc(), options)).toThrow(RangeError);
  });

  it("leaves what is the user's own, the very nodes", () => {
    const before = doc();
    const out = removeFrame(before, { keepPlaced: true });
    expect(idsOnBoard(out)).toEqual([PHOTO_ID, "a", "b"]);
    placedOf(out).forEach((node, i) => expect(node).toBe(placedOf(before)[i]));
    sound(out);
  });

  it("or takes it away too", () => {
    const out = removeFrame(doc(), { keepPlaced: false });
    expect(idsOnBoard(out)).toEqual([PHOTO_ID]);
    sound(out);
  });

  it("takes nothing away that is not pinned to the artboard", () => {
    const others = [createGroup({ id: "g" }), createShapeLayer({ id: "w" })];
    const before = deepFreeze(setBoardChildren(doc(), [...boardOf(doc()).children, ...others]));
    sound(before);
    expect(idsOnBoard(removeFrame(before, { keepPlaced: false }))).toEqual([PHOTO_ID, "g", "w"]);
  });

  it.each([true, false])("takes the margins, the background, the ratio, the style and the camera away (%s)", (keepPlaced) => {
    const styled = userAspect(patchPhoto(doc(), { style: { radius: 0.1, shadow: 0 } }), "4:5");
    const out = removeFrame(styled, { keepPlaced });
    expect(boardOf(out)).toMatchObject({ fill: null, size: { pad: NO_MARGINS, aspect: null, target: PHOTO_ID } });
    expect([styleOf(out), out.components]).toEqual([null, {}]);
  });

  it("takes margins away that are there without a template", () => {
    const padded = patchBoard(bare(), { size: { ...boardOf(bare()).size, pad: { ...NO_MARGINS, bottom: 0.3 } }, fill: { kind: "solid", color: "#ffffff" } });
    expect(docEquals(removeFrame(padded, { keepPlaced: true }), bare())).toBe(true);
  });

  it("is the document itself where there is nothing to take away", () => {
    const own = withOwn(bare(), "a");
    expect(removeFrame(own, { keepPlaced: true })).toBe(own);
    expect(removeFrame(bare(), { keepPlaced: false })).toEqual(bare());
  });

  it("leaves what is attached to the photo, and its edits", () => {
    const edit = framed("bar-id").attach(ownText({ id: "t", x: 0.5, y: 0.5 }));
    const out = removeFrame(edit.doc, { keepPlaced: false });
    expect(photoOf(out).children).toBe(photoOf(edit.doc).children);
  });
});

describe("withUsedComponents", () => {
  const component = builtin("bar-id");
  const instance = (component_, id = "frame") => createInstance({ id, component: component_, slots: { photo: PHOTO_ID } });

  it("leaves those out that nothing is of", () => {
    const doc = photoDoc({ s1: { w: 3, h: 2 }, components: { a: component, b: component }, artboard: { children: [instance("a")] } });
    expect(Object.keys(withUsedComponents(doc).components)).toEqual(["a"]);
  });

  it("keeps what an instance in a group is of", () => {
    const doc = photoDoc({ s1: { w: 3, h: 2 }, components: { a: component }, artboard: { children: [createGroup({ id: "g", children: [instance("a")] })] } });
    expect(withUsedComponents(doc)).toBe(doc);
  });

  it("keeps what is on another artboard", () => {
    const doc = of("bar-id");
    const two = { ...doc, artboards: [...doc.artboards, { ...boardOf(doc), id: "second", children: [instance("other", "second-frame")] }], components: { ...doc.components, other: component } };
    expect(withUsedComponents(two)).toBe(two);
    expect(Object.keys(of("bar-full", two).components)).toContain("other");
    expect(removeFrame(two, { keepPlaced: true }).artboards[1]).toBe(two.artboards[1]);
  });
});

describe("unitOf", () => {
  it("is the template's on this photo, whichever way up and however it is cut", () => {
    const component = builtin("bar-id");
    const cut = (geometry) => setGeometry(bare(), { ...photoOf(bare()).geometry, ...geometry });
    for (const doc of [bare(), cut({ crop: { cx: 0.5, cy: 0.5, w: 0.4, h: 1 } }), cut({ orient: { q: 1, flop: false } })]) {
      const { s3 } = makeFrames(photoOf(doc).geometry, { s1: { w: 1.5, h: 1 } });
      const short = Math.min(s3.w, s3.h);
      expect(unitOf(doc, component, null)).toBe(templateLayoutUnit(component.def, s3.w / short, s3.h / short));
    }
  });

  it("is another around another camera", () => {
    const component = builtin("camera-screen");
    const units = MOCKUPS.slice(0, 4).map(({ id }) => unitOf(bare(), component, { ...SCREEN, id, rotation: 0 }));
    expect(new Set(units).size).toBeGreaterThan(1);
  });

  it("is R itself for a template of the user's, around a camera too", () => {
    expect(unitOf(bare(), userTemplate(), { ...SCREEN, id: MOCKUPS[0].id })).toBe(1);
  });
});

describe("a frame around a camera", () => {
  const CROPS = [[1, 0.5], [1, 0.3], [1, 0.15], [0.2, 1], [0.5, 0.9]].map(([w, h]) => ({ cx: 0.5, cy: 0.5, w, h }));
  const BOTH = [["camera-screen"], ["camera-screen-stack"]];

  it("hugs the camera, which is stored with its id settled", () => {
    const doc = of("camera-screen");
    expect(boardOf(doc).size.target).toBe("frame");
    expect(MOCKUPS.map(({ id }) => id)).toContain(mockupOf(doc).id);
  });

  it("hugs the photo again under a template without one", () => {
    expect(boardOf(of("bar-id", of("camera-screen"))).size.target).toBe(PHOTO_ID);
  });

  it("has the same camera when the photo is turned", () => {
    const edit = framed("camera-screen");
    const { id } = mockupOf(edit.doc);
    edit.geometry(turnGeometry(photoOf(edit.doc).geometry, 1));
    expect(mockupOf(edit.doc).id).toBe(id);
  });

  it.each(BOTH)("%s: its margins are as many of its units on every crop, as if it was put on there", (id) => {
    const edit = framed(id);
    for (const crop of CROPS) {
      edit.crop(crop).commit();
      const fresh = openBoard().crop(crop).template(builtin(id));
      closePads(padOf(edit.doc), padOf(fresh.doc));
    }
  });

  it.each(BOTH)("%s: a crop that is dragged and comes back has the margins it began with, the very ones", (id) => {
    const edit = framed(id);
    const pad = padOf(edit.doc);
    for (let i = 0; i < 12; i += 1) {
      edit.crop({ cx: 0.5, cy: 0.5, w: 0.3 + 0.05 * i, h: 1 - 0.06 * i }).crop({ cx: 0.5, cy: 0.5, w: 1, h: 0.2 + 0.04 * i });
      expect(padOf(edit.doc)).not.toEqual(pad);
      edit.crop(photoOf(edit.head).geometry.crop);
      expect(padOf(edit.doc)).toBe(pad);
    }
    expect(edit.commit().steps).toBe(2);
  });

  it.each([
    ["far from", () => 0.4],
    ["the panel's smallest step from", (heads) => heads + 0.01],
  ])("margins the user gave since the current step, %s the step's, are worked out from what they are", (_what, given) => {
    const edit = framed("camera-screen");
    const { crop } = photoOf(edit.doc).geometry;
    const bottom = given(padOf(edit.doc).bottom);
    edit.set(patchBoard(edit.doc, { size: { ...boardOf(edit.doc).size, pad: { ...padOf(edit.doc), bottom } } }));
    const before = unitIn(edit.doc);
    edit.crop(CROPS[1]);
    expect(padOf(edit.doc).bottom).toBeCloseTo((bottom * unitIn(edit.doc)) / before, 9);
    edit.crop(crop);
    expect(padOf(edit.doc).bottom).toBeCloseTo(bottom, 9);
  });

  it("margins the user gave are as many of its units over a turn and a crop", () => {
    const edit = framed("camera-screen").margins({ bottom: 0.4 });
    const before = unitIn(edit.doc);
    edit.geometry(turnGeometry(photoOf(edit.doc).geometry, 1)).crop(CROPS[1]).commit();
    expect(padOf(edit.doc).bottom).toBeCloseTo((0.4 * unitIn(edit.doc)) / before, 9);
  });

  it("another template since the current step has its own margins when the crop comes back", () => {
    const edit = framed("camera-screen");
    edit.crop(CROPS[1]);
    edit.set(applyTemplate(edit.doc, builtin("camera-screen-stack"), CANON));
    edit.crop(photoOf(edit.head).geometry.crop);
    closePads(padOf(edit.doc), padOf(of("camera-screen-stack")));
  });

  it.each([
    ["a template without one", () => of("bar-id")],
    ["one of the user's, around a camera", () => deepFreeze(applyTemplate(bare(), userTemplate({ mockup: SCREEN }), CANON))],
    ["a photo alone", bare],
  ])("%s keeps its margins, which are lengths", (_what, make) => {
    const doc = make();
    const cut = setGeometry(doc, { ...photoOf(doc).geometry, crop: CROPS[1] });
    expect(withCameraPad(cut, doc, CANON)).toBe(cut);
  });

  it("margins that are others on the same geometry are the user's", () => {
    const doc = of("camera-screen");
    const other = patchBoard(doc, { size: { ...boardOf(doc).size, pad: { ...padOf(doc), bottom: 0.4 } } });
    expect(withCameraPad(other, doc, { ...CANON, head: doc })).toBe(other);
  });

  it("is as if there was no step yet, without one", () => {
    const doc = of("camera-screen");
    const cut = setGeometry(doc, { ...photoOf(doc).geometry, crop: CROPS[1] });
    closePads(padOf(withCameraPad(cut, doc, CANON)), padOf(withCameraPad(cut, doc, { ...CANON, head: doc })), 12);
  });

  // One stored by a version of the app that had it: what is drawn is the photo's own.
  describe("whose camera the app has no more", () => {
    const gone = (doc) => deepFreeze(setNodeFields(doc, "frame", { params: { ...frameOf(doc).params, mockup: { ...mockupOf(doc), id: "gone-camera" } } }));
    const cut = (doc) => withCameraPad(setGeometry(doc, { ...photoOf(doc).geometry, crop: CROPS[1] }), doc, CANON);

    it("keeps its margins where nothing that is drawn is another", () => {
      const doc = gone(of("camera-screen"));
      sound(doc);
      expect(padOf(setMockup(doc, { exposure: 10 }, CANON))).toBe(padOf(doc));
    });

    it("has them as many units of the one that is drawn on a crop", () => {
      const doc = of("camera-screen");
      expect(padOf(cut(doc))).not.toEqual(padOf(doc));
      closePads(padOf(cut(gone(doc))), padOf(cut(doc)));
    });
  });

  describe("setMockup", () => {
    const set = (doc, patch) => deepFreeze(setMockup(doc, patch, CANON));

    it("has the margins as many units of the other camera, and back they are as they were", () => {
      const doc = of("camera-screen");
      const before = unitIn(doc);
      const away = MOCKUPS.filter(({ id }) => id !== mockupOf(doc).id).slice(0, 6).map(({ id }) => {
        const out = set(doc, { id });
        expect(mockupOf(out).id).toBe(id);
        closePads(padOf(out), Object.fromEntries(EDGES.map((edge) => [edge, (padOf(doc)[edge] * unitIn(out)) / before])));
        closePads(padOf(set(out, { id: mockupOf(doc).id })), padOf(doc), 12);
        return Math.abs(unitIn(out) - before);
      });
      expect(Math.max(...away)).toBeGreaterThan(0.01);
    });

    it("goes by the camera alone for a template of the user's: its margins are lengths", () => {
      const doc = deepFreeze(applyTemplate(bare(), userTemplate({ mockup: SCREEN }), CANON));
      const out = set(doc, { layout: "stack" });
      expect(mockupOf(out).layout).toBe("stack");
      expect(padOf(out)).toBe(padOf(doc));
    });

    it("keeps the rest of the spec, what else the instance has of its template and what is changed of the elements", () => {
      const changed = setOverride(of("camera-screen"), "model", { fontSize: 90 });
      const doc = deepFreeze(setNodeFields(changed, "frame", { params: { ...frameOf(changed).params, later: 1 } }));
      const out = set(doc, { reflection: true });
      expect(mockupOf(out)).toEqual({ ...mockupOf(doc), reflection: true });
      expect(frameOf(out).params.later).toBe(1);
      expect(frameOf(out).overrides).toBe(frameOf(doc).overrides);
    });

    it.each([
      ["what it is already", () => of("camera-screen"), { layout: "screen" }],
      ["a frame without one", () => of("bar-id"), { layout: "stack" }],
      ["a photo alone", bare, { layout: "stack" }],
    ])("is the document itself for %s", (_what, make, patch) => {
      const doc = make();
      expect(setMockup(doc, patch, CANON)).toBe(doc);
    });
  });
});

describe("a template's elements", () => {
  it("setOverride has all of what is changed of one, and leaves the others", () => {
    const doc = deepFreeze(setOverride(setOverride(of("bar-full"), "model", { fontSize: 90, tracking: 0.1 }), "lens", { text: "Lens" }));
    const out = setOverride(doc, "model", { fontSize: 80 });
    expect(frameOf(out).overrides).toEqual({ model: { fontSize: 80 }, lens: { text: "Lens" } });
    expect(frameOf(out).overrides.lens).toBe(frameOf(doc).overrides.lens);
  });

  it.each([[null], [undefined], [{}]])("setOverride of nothing (%j) leaves none of it", (nothing) => {
    const doc = deepFreeze(setOverride(of("bar-full"), "model", { fontSize: 90 }));
    expect(setOverride(doc, "model", nothing)).toEqual(of("bar-full"));
    expect(setOverride(of("bar-full"), "model", nothing)).toEqual(of("bar-full"));
  });

  it("setOverride is the document itself where that is what is changed", () => {
    const doc = deepFreeze(setOverride(of("bar-full"), "model", { fontSize: 90 }));
    expect(setOverride(doc, "model", { fontSize: 90 })).toBe(doc);
  });

  it("setHidden deletes one and puts it back", () => {
    const doc = of("bar-full");
    const out = deepFreeze(setHidden(setHidden(doc, "model", true), "lens", true));
    expect(frameOf(out).hidden).toEqual(["model", "lens"]);
    expect(frameOf(setHidden(out, "model", false)).hidden).toEqual(["lens"]);
    expect(setHidden(out, "lens", true)).toBe(out);
    expect(setHidden(doc, "model", false)).toBe(doc);
  });

  // The layers panel's eye and lock on an element (docs/edit-document.md, 8.2): in its
  // override, beside what else is changed of it.
  it("patchOverride adds to what is changed of one, and leaves the rest of it and the others", () => {
    const doc = deepFreeze(setOverride(setOverride(of("bar-full"), "model", { fontSize: 90 }), "lens", { text: "Lens" }));
    const out = deepFreeze(patchOverride(doc, "model", { visible: false }));
    expect(frameOf(out).overrides).toEqual({ model: { fontSize: 90, visible: false }, lens: { text: "Lens" } });
    expect(frameOf(out).overrides.lens).toBe(frameOf(doc).overrides.lens);
    expect(frameOf(patchOverride(out, "model", { locked: true })).overrides.model).toEqual({ fontSize: 90, visible: false, locked: true });
  });

  it("patchOverride of a field back to what it is unchanged takes the field away, and the override with its last one", () => {
    const doc = deepFreeze(patchOverride(patchOverride(of("bar-full"), "model", { visible: false, locked: true }), "lens", { visible: false }));
    expect(frameOf(patchOverride(doc, "model", { visible: true })).overrides.model).toEqual({ locked: true });
    expect(frameOf(patchOverride(doc, "model", { visible: true, locked: false })).overrides).toEqual({ lens: { visible: false } });
    expect(patchOverride(patchOverride(doc, "model", { visible: true, locked: false }), "lens", { visible: true })).toEqual(of("bar-full"));
    expect(frameOf(patchOverride(doc, "lens", { visible: undefined })).overrides).toEqual({ model: { visible: false, locked: true } });
  });

  it("patchOverride is the document itself where nothing is another", () => {
    const doc = deepFreeze(patchOverride(of("bar-full"), "model", { visible: false }));
    expect(patchOverride(doc, "model", { visible: false })).toBe(doc);
    expect(patchOverride(doc, "lens", { visible: true, locked: false })).toBe(doc);
  });

  it("there are none without a template", () => {
    expect(() => setOverride(bare(), "model", { fontSize: 90 })).toThrow(RangeError);
    expect(() => setHidden(bare(), "model", true)).toThrow(RangeError);
    expect(() => patchOverride(bare(), "model", { visible: false })).toThrow(RangeError);
  });
});

// What the Frame panel asks before it puts the camera's logo in a frame that has none: of
// the document, whether or not the camera has a picture for it now.
describe("hasCameraLogo", () => {
  const logo = { source: { kind: "brand-logo", logoRef: { variant: "symbol", kind: null, strict: false }, bind: "driver" } };
  const mine = { source: { kind: "personal-logo", key: "me" } };

  // A hidden template still has its logo, which is there again once it is shown: one put
  // in meanwhile would be one too many then (U1).
  it("is the template's where it has one that is not deleted, shown or not", () => {
    expect(hasCameraLogo(of("bar-id"))).toBe(true);
    expect(hasCameraLogo(setHidden(of("bar-id"), "logo", true))).toBe(false);
    expect(hasCameraLogo(setNodeFields(of("bar-id"), "frame", { visible: false }))).toBe(true);
    expect(hasCameraLogo(patchOverride(of("bar-id"), "logo", { visible: false }))).toBe(true);
    expect([hasCameraLogo(of("text-margin")), hasCameraLogo(bare())]).toEqual([false, false]);
  });

  it("is not one the user gave another picture, and is one the user gave the camera's", () => {
    expect(hasCameraLogo(setOverride(of("bar-id"), "logo", mine))).toBe(false);
    expect(hasCameraLogo(setOverride(of("bar-id"), "logo", logo))).toBe(true);
  });

  it("is one of a template of the user's, even of a camera the logos have nothing of", () => {
    const doc = applyTemplate(openBoard({ exif: EXIF.none }).doc, userTemplate(), { exif: EXIF.none });
    expect(hasCameraLogo(doc)).toBe(true);
    expect(hasCameraLogo(setHidden(setHidden(doc, "l4", true), "l7", true))).toBe(false);
  });

  it("is the user's own camera logo, and no other picture of theirs", () => {
    const edit = openBoard();
    edit.add(ownSticker());
    expect(hasCameraLogo(edit.doc)).toBe(false);
    edit.add(ownLogo());
    expect(hasCameraLogo(edit.doc)).toBe(true);
  });
});

describe("what is the user's own on the artboard", () => {
  it("addPlaced puts it over the others", () => {
    const doc = withOwn(of("bar-id"), "a", "b");
    expect(idsOnBoard(doc)).toEqual([PHOTO_ID, "frame", "a", "b"]);
    sound(doc);
  });

  it.each([
    ["a wash", createShapeLayer({ id: "w", place })],
    ["what is pinned nowhere", createTextLayer({ id: "t", text: "t", fontSize: 60 })],
    ["another template", createInstance({ id: "other", component: "c", place })],
    ["the photo's id", text(PHOTO_ID)],
    ["one that is there", text("a")],
    ["what a template's are called", text("frame/mine")],
    ["no id", text("")],
    ["what is no id", text("constructor")],
  ])("addPlaced takes no node with %s", (_what, node) => {
    expect(() => addPlaced(withOwn(of("bar-id"), "a"), node)).toThrow(RangeError);
  });

  it.each([["frame"], ["frame/model"]])("addPlaced takes no node with what a template's are called, with no template on (%s)", (id) => {
    expect(() => addPlaced(bare(), text(id))).toThrow(RangeError);
  });

  it("replaceOnBoard puts another in its place", () => {
    const doc = withOwn(bare(), "a", "b");
    const other = text("a", { text: "other" });
    expect(placedOf(replaceOnBoard(doc, other))).toEqual([other, placedOf(doc)[1]]);
    expect(replaceOnBoard(doc, placedOf(doc)[0])).toBe(doc);
  });

  it("is the very same over a turn, a mirror, another camera, margins, a template and none", () => {
    const edit = framed("camera-screen").add(ownText({ y: 1.3 }));
    const [node] = placedOf(edit.doc);
    edit.geometry(turnGeometry(photoOf(edit.doc).geometry, 1)).geometry(mirrorGeometry(photoOf(edit.doc).geometry, "h"));
    edit.run((doc) => setMockup(doc, { layout: "stack" }, CANON)).margins({ bottom: 0.5 }).template(builtin("bar-id"));
    edit.run((doc) => removeFrame(doc, { keepPlaced: true }));
    expect(placedOf(edit.doc)).toHaveLength(1);
    expect(placedOf(edit.doc)[0]).toBe(node);
  });
});

describe("photoBgPatch", () => {
  // The canvas as the Frame panel has it (transition.js's state).
  const canvasOf = (doc) => canvasToLegacy(boardOf(doc), photoOf(doc), { mockup: null, scrim: null });
  const BLUR = { mode: "blur", blur: 50 };
  const PALETTE = { mode: "palette" };
  const WHITE = { mode: "solid", color: "#ffffff" };
  const MARGINS = { top: 0.08, right: 0.08, bottom: 0.08, left: 0.08 };
  const STYLE = { radius: 15, shadow: 45 };

  it("gives a background made from the photo a margin, corners and a shadow, where there were none", () => {
    expect(photoBgPatch({ pad: { ...NO_MARGINS }, bg: WHITE, photo: null }, BLUR)).toEqual({ bg: BLUR, pad: MARGINS, photo: STYLE });
    // Nothing on the artboard yet: no background, no style.
    expect(photoBgPatch({ pad: {}, bg: null, photo: null }, PALETTE)).toEqual({ bg: PALETTE, pad: MARGINS, photo: STYLE });
  });

  it("keeps a margin there is, a template's too, and a style there is", () => {
    const bar = { pad: { top: 0, right: 0, bottom: 0.122, left: 0 }, bg: WHITE, photo: null };
    expect(photoBgPatch(bar, BLUR)).toEqual({ bg: BLUR, photo: STYLE });
    expect(photoBgPatch({ ...bar, photo: { radius: 0, shadow: 20 } }, BLUR)).toEqual({ bg: BLUR });
    expect(photoBgPatch({ pad: { ...NO_MARGINS }, bg: WHITE, photo: { radius: 3, shadow: 0 } }, BLUR)).toEqual({ bg: BLUR, pad: MARGINS });
  });

  it("changes only the background from one made from the photo to another, and to a colour", () => {
    const blurred = { pad: { ...NO_MARGINS }, bg: BLUR, photo: null };
    expect(photoBgPatch(blurred, PALETTE)).toEqual({ bg: PALETTE });
    expect(photoBgPatch(blurred, WHITE)).toEqual({ bg: WHITE });
    expect(photoBgPatch({ pad: { ...NO_MARGINS }, bg: WHITE, photo: null }, { mode: "solid", color: "#000000" })).toEqual({ bg: { mode: "solid", color: "#000000" } });
  });

  it("does not count a ratio as a margin", () => {
    const square = canvasOf(userAspect(bare(), "1:1"));
    expect(square.aspect).toBe("1:1");
    expect(photoBgPatch(square, BLUR)).toEqual({ bg: BLUR, pad: MARGINS, photo: STYLE });
  });

  it("is of the canvas the panel has: a template's", () => {
    expect(photoBgPatch(canvasOf(of("overlay-exif")), BLUR)).toEqual({ bg: BLUR, pad: MARGINS, photo: STYLE });
    expect(photoBgPatch(canvasOf(of("bar-id")), BLUR)).toEqual({ bg: BLUR, photo: STYLE });
    expect(photoBgPatch(canvasOf(of("blur-card")), BLUR)).toEqual({ bg: BLUR });
  });
});
