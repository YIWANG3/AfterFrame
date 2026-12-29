// The fields a panel, the words typed and an agent write (fieldCommands.js): of what is
// attached to the photo, of the user's own on the artboard and of a template's elements.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createGroup, docEquals, valueEquals } from "../../../../shared/editDocument.mjs";
import { affine } from "../../../../shared/editGeometry.mjs";
import { PRESETS } from "../textState";
import { boardOf, patchBoard, photoOf, setNodeFields, setOcclusion } from "./commands";
import { setFields, setLook, setWords } from "./fieldCommands";
import { applyTemplate, frameOf, patchOverride, setHidden, setMockup } from "./frameCommands";
import { deleteNodes } from "./layerCommands";
import { resolveArtboard } from "./layout";
import { newWash } from "./newNodes";
import { gathered, placeIn } from "./nodeTree";
import { inkFields, logoPicture } from "./pictures";
import { near } from "./same";
import { shownNode } from "./seenNodes";
import {
  CANON, UNKNOWN_CAMERA, builtin, framed, openBoard, ownLogo, ownSticker, ownText, pictureAt, textAt, userTemplate,
} from "./testing/boardEdit";
import { placedOf } from "./testing/edit";
import { EXIF, stubbedDocument } from "./testing/todaysFrame";
import { asOne, startGesture, transformed } from "./transformNodes";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

// ── An edit, and what is written of it ───────────────────────────────────────

const ctxOf = ({ board, env, doc }) => ({ ...board.contextOf(doc), env, layoutOf: board.layoutOf });
const optionsOf = (edit, more) => ({ ctx: ctxOf(edit), head: edit.head, ...more });
/** In the node's own units. */
const put = (edit, id, fields, more) => edit.set(setFields(edit.doc, id, fields, optionsOf(edit, more)));
/** In the numbers a panel shows. */
const look = (edit, id, patch) => edit.set(setLook(edit.doc, id, patch, optionsOf(edit)));
const type = (edit, id, text) => edit.set(setWords(edit.doc, id, text, optionsOf(edit)));
const shown = (edit, id) => shownNode(edit.doc, id, ctxOf(edit));
function move(edit, id, by) {
  const gesture = startGesture(edit.doc, [id], ctxOf(edit));
  return edit.set(transformed(edit.doc, gesture, asOne(gesture, by), { judges: false }));
}

const nodeOf = (edit, id) => placeIn(edit.doc, id).node;
const overrides = (edit) => frameOf(edit.doc).overrides;
const pointOf = (edit, id, x = 0.5, y = 0.5) => affine.apply(edit.board.layoutOf(edit.doc).boxes[id].matrix, [x, y]);
const heightOf = (edit, id) => {
  const [, b, , , d] = edit.board.layoutOf(edit.doc).boxes[id].matrix;
  return Math.hypot(b, d);
};
const expectAt = (actual, expected) => actual.forEach((n, i) => expect(n).toBeCloseTo(expected[i], 12));

// Nothing has come of it: no step, and what is there are the step's own nodes.
function expectNoStep(edit, steps) {
  edit.commit();
  expect(edit.steps).toBe(steps);
  expect(docEquals(edit.doc, edit.head)).toBe(true);
  for (const [now, was] of [[boardOf(edit.doc), boardOf(edit.head)], [photoOf(edit.doc), photoOf(edit.head)]]) {
    now.children.forEach((node, i) => expect(node === was.children[i] || node.id === photoOf(edit.doc).id, node.id).toBe(true));
  }
}
function thereAndBack(edit, id, patch) {
  const { steps, doc } = edit;
  const was = shown(edit, id);
  look(edit, id, patch);
  expect(docEquals(edit.doc, doc)).toBe(false);
  look(edit, id, Object.fromEntries(Object.keys(patch).map((key) => [key, was[key]])));
  expectNoStep(edit, steps);
}

// The photo upright, turned, cut, straightened.
const GEOMETRIES = [
  ["upright", {}],
  ["turned and mirrored", { orient: { q: 1, flop: true } }],
  ["cut", { crop: { cx: 0.4, cy: 0.55, w: 0.5, h: 0.6 } }],
  ["straightened", { orient: { q: 3, flop: false }, angle: 7, crop: { cx: 0.47, cy: 0.51, w: 0.5, h: 0.5 } }],
];
const on = (geometry, edit = openBoard()) => edit.geometry({ ...photoOf(edit.doc).geometry, ...geometry });
const framedOn = (geometry, id = "bar-full", options) => on(geometry, openBoard(options)).template(builtin(id));
const FILL = { mode: "solid", color: "#ffffff" };
const text = (more) => textAt("t", { text: "Text", x: 0.31, y: 0.62, fontSize: 220, strokeWidth: 2.5, shadowX: -3, glowBlur: 31, rotation: 12, ...more });
const sticker = (more) => pictureAt("s", { src: "data:cat", natural: { w: 900, h: 600 }, name: "Cat" }, { x: 0.7, y: 0.35, scale: 0.18, rotation: -8, ...more });
const wash = () => newWash({ edge: "left", coverage: 0.4, opacity: 70 }, { id: "w" });
const MODEL = { content: "{camera_model}" };

// ── Of what is attached to the photo ─────────────────────────────────────────

describe("a field of what is attached to the photo", () => {
  const attached = (geometry = {}) => on(geometry).attach(text()).attach(sticker()).attach(wash());

  it("is written of the node it is for, and nothing else is another", () => {
    const edit = attached();
    const [t, s, w] = photoOf(edit.doc).children;
    put(edit, "t", { text: "Kyoto", fontSize: 100 });
    expect(photoOf(edit.doc).children).toEqual([{ ...t, text: "Kyoto", fontSize: 100, bind: null }, s, w]);
    put(edit, "s", { scale: 0.2 });
    expect(nodeOf(edit, "s")).toEqual({ ...s, scale: 0.2 });
    expect(nodeOf(edit, "w")).toBe(w);
  });

  it("that is as it is seen, of what is no more, or none: the same document", () => {
    const edit = attached(GEOMETRIES[2][1]);
    const { doc } = edit;
    const { width, ...rest } = shown(edit, "s");
    for (const [id, patch] of [
      ["t", {}], ["t", shown(edit, "t")], ["s", { width }], ["s", rest], ["t", { never: undefined }],
      ["gone", { opacity: 3 }], ["gone", () => ({ opacity: 3 })], ["t", () => null], ["t", () => ({})],
    ]) expect(look(edit, id, patch).doc, id).toBe(doc);
    for (const id of ["gone", photoOf(doc).id, doc.artboards[0].id, "frame/model"]) expect(put(edit, id, { opacity: 3 }).doc, id).toBe(doc);
    const grouped = attached().run((now) => gathered(now, ["t", "s"], createGroup({ id: "g" })));
    expect(put(grouped, "g", { opacity: 3 }).doc).toBe(grouped.head);
  });

  it("that is as it is seen but for its last digits is not another", () => {
    const edit = attached().template(builtin("bar-full")).add(ownText());
    const { doc } = edit;
    for (const id of ["t", "mine", "frame/model"]) {
      const { fontSize } = shown(edit, id);
      expect(setLook(doc, id, { fontSize: fontSize * (1 + 1e-14) }, { ctx: ctxOf(edit) }), id).toBe(doc);
    }
  });

  it("that is undefined is taken off, and one it never had is added", () => {
    const edit = attached();
    const { bgColor: _bgColor, ...rest } = nodeOf(edit, "t");
    look(edit, "t", { bgColor: undefined, preset: "Noir" });
    expect(nodeOf(edit, "t")).toStrictEqual({ ...rest, preset: "Noir" });
  });

  it("leaves what else the node has, as whether it is locked", () => {
    const edit = attached().run((doc) => setNodeFields(doc, "t", { locked: true, name: "Mine" }));
    look(edit, "t", { opacity: 12 });
    expect(nodeOf(edit, "t")).toMatchObject({ locked: true, name: "Mine", opacity: 12 });
  });

  it("given by a function is of the node as it is shown by then, and of the pixels there are", () => {
    const edit = attached(GEOMETRIES[2][1]);
    const patch = vi.fn(({ fontSize, text: words }) => ({ fontSize: fontSize * 2, text: `${words}!` }));
    const was = shown(edit, "t");
    look(edit, "t", patch);
    expect(patch.mock.calls).toEqual([[was, edit.blobs]]);
    expect(shown(edit, "t")).toMatchObject({ text: "Text!", fontSize: expect.closeTo(was.fontSize * 2, 9) });
  });

  it("is no size it never had, unless that is what is changed", () => {
    for (const [, geometry] of GEOMETRIES) {
      const edit = attached(geometry).run((doc) => setNodeFields(doc, "t", { glowBlur: undefined }));
      const times = shown(edit, "t").fontSize / nodeOf(edit, "t").fontSize;
      const { glowBlur } = shown(edit, "t");
      expect(glowBlur ?? 24).toBeCloseTo(24 * times, 9);
      // One that is shown is what it is drawn with, and given again it is no other. Where the
      // numbers shown are the stored ones it shows none, and the same number is one.
      const { doc } = edit;
      if (glowBlur === undefined) expect(nodeOf(look(edit, "t", { glowBlur: 24 }), "t").glowBlur).toBe(24);
      else expect(look(edit, "t", { glowBlur }).doc).toBe(doc);
      edit.set(doc);
      look(edit, "t", { text: "Kyoto" });
      expect(nodeOf(edit, "t")).not.toHaveProperty("glowBlur");
      look(edit, "t", { glowBlur: 10 });
      expect(shown(edit, "t").glowBlur).toBeCloseTo(10, 9);
    }
  });

  it.each(GEOMETRIES)("is the number it was given when it is read, on a photo that is %s", (_name, geometry) => {
    const edit = attached(geometry);
    const part = (i, k) => (i * k) % 1;
    for (let i = 1; i <= 40; i += 1) {
      const [fontSize, shadowX, width] = [20 + 200 * part(i, 0.324717957244), 20 * part(i, 0.569840290998), 0.01 + part(i, 0.819172513396)];
      look(look(edit, "t", { fontSize, shadowX }), "s", { width });
      expect(near([shown(edit, "t").fontSize, shown(edit, "t").shadowX, shown(edit, "s").width], [fontSize, shadowX, width])).toBe(true);
    }
  });

  it.each(GEOMETRIES)("changed and changed back is the head's node, on a photo that is %s", (_name, geometry) => {
    for (const [id, patch] of [
      ["t", { fontSize: 33.3, rotation: 5, opacity: 12, text: "Other" }], ["t", { fillColor: "#ff0000", glowBlur: 7 }],
      ["s", { width: 0.4, rotation: 0 }], ["s", { name: null }], ["w", { opacity: 12, coverage: 1 }],
    ]) thereAndBack(attached(geometry), id, patch);
  });

  it("changed on another geometry than the head's, and back there, is the head's node too", () => {
    for (const [, geometry] of GEOMETRIES) {
      const edit = attached();
      const { head } = edit;
      const { fontSize } = shown(on(geometry, edit), "t");
      const { doc } = edit;
      const at = (from, patch) => setLook(from, "t", patch, { ctx: ctxOf(edit), head });
      const away = edit.set(at(doc, { fontSize: fontSize * 1.7, opacity: 3 })).doc;
      const back = at(away, { fontSize, opacity: 100 });
      expect(placeIn(back, "t").node).toBe(placeIn(head, "t").node);
    }
  });

  it("words that are typed are bound to nothing, and what it is bound to goes by the words it has", () => {
    const edit = openBoard().attach(text({ bind: MODEL }));
    expect(nodeOf(edit, "t").bind).toMatchObject(MODEL);
    type(edit, "t", "Mine");
    expect(nodeOf(edit, "t")).toMatchObject({ text: "Mine", bind: null });
    // The words it was bound to, typed, are the user's like any.
    type(edit, "t", "Canon EOS R5");
    expect(nodeOf(edit, "t")).toMatchObject({ text: "Canon EOS R5", bind: null });
    look(edit, "t", { text: "RF50", bind: { content: "{lens_model}", from: "driver", resolved: "RF50" } });
    expect(nodeOf(edit, "t").bind).toMatchObject({ content: "{lens_model}" });
  });

  it("words that are bound to nothing any more are those that were seen, and not the ones last stored", () => {
    const edit = openBoard().template(userTemplate()).attach(text({ text: "stale", bind: MODEL })).add(ownText({ text: "stale", bind: MODEL }));
    for (const id of ["t", "mine", "frame/l1"]) {
      expect(shown(edit, id).text).toBe("Canon EOS R5");
      put(edit, id, { bind: null });
      expect(shown(edit, id).text, id).toBe("Canon EOS R5");
      expect(shown(edit, id).bind ?? null, id).toBeNull();
    }
    expect(overrides(edit)).toEqual({ l1: { text: "Canon EOS R5" } });
  });

  it("of one that was put there since the current step, is written of it", () => {
    const edit = openBoard();
    const { head } = edit;
    edit.attach(text()).template(builtin("bar-full")).add(ownText());
    for (const [id, fields] of [["t", { opacity: 3 }], ["mine", { opacity: 3, fontSize: 90 }], ["frame/model", { opacity: 3 }]]) {
      edit.set(setFields(edit.doc, id, fields, { ctx: ctxOf(edit), head }));
      expect(shown(edit, id), id).toMatchObject({ opacity: 3 });
    }
  });

  // Once it is shown it says what was typed, and not the camera's name again.
  it("of a text that is bound and hidden: the words typed for it stay", () => {
    const edit = openBoard().attach(text({ bind: MODEL })).run((doc) => setNodeFields(doc, "t", { visible: false }));
    type(edit, "t", "Mine").commit();
    expect(nodeOf(edit, "t")).toMatchObject({ text: "Mine", bind: null, visible: false });
    edit.run((doc) => setNodeFields(doc, "t", { visible: true }));
    expect(shown(edit, "t").text).toBe("Mine");
  });
});

// ── Of a template's element ──────────────────────────────────────────────────

describe("a field of a template's element", () => {
  const changed = (edit, key, fields) => overrides(put(edit, `frame/${key}`, fields))[key];
  const ofBar = (key, fields) => changed(framed("bar-full"), key, fields);
  const ofUser = (key, fields) => changed(openBoard().template(userTemplate()), key, fields);

  it("is nothing where nothing is another", () => {
    const edit = framed("bar-full");
    const { doc } = edit;
    for (const id of ["frame/model", "frame/logo"]) expect(look(edit, id, shown(edit, id)).doc).toBe(doc);
    expect(put(edit, "frame/logo", { height: heightOf(edit, "frame/logo") }).doc).toBe(doc);
  });

  it.each([
    ["grown, pinned to a side", { fontSize: 90 }, "bar-full", "model", ["h"]],
    ["grown, in the middle", { fontSize: 90 }, "text-margin", "model", null],
    ["turned", { rotation: 5 }, "bar-full", "model", ["h"]],
    ["made another colour", { fillColor: "#ff0000" }, "bar-full", "model", null],
    ["a line on the photo, grown", { fontSize: 90 }, "overlay-exif", "exif", ["h", "v"]],
  ])("%s, is only of the pins that changed", (_what, fields, template, key, axes) => {
    const { place, ...rest } = overrides(put(framed(template), `frame/${key}`, fields, { head: null }))[key];
    expect(rest).toEqual(fields);
    expect(place ? Object.keys(place).filter((axis) => axis !== "of").sort() : null).toEqual(axes);
    expect(place?.of).toBe(place && "parent");
  });

  // It is about its middle there as it is, so it has the pins of the current step: none.
  it("a line on the photo that is where the current step has it says nothing of a place", () => {
    expect(changed(framed("overlay-exif"), "exif", { fontSize: 90 })).toEqual({ fontSize: 90 });
    expect(changed(framed("overlay-exif"), "exif", { rotation: 5 })).toEqual({ rotation: 5 });
  });

  it("has its sizes in R, also one on the photo", () => {
    for (const [template, id] of [["bar-full", "frame/model"], ["overlay-exif", "frame/exif"]]) {
      const edit = look(framed(template), id, { shadowBlur: 10 });
      const { size } = edit.board.layoutOf(edit.doc);
      expect(overrides(edit)[id.slice(6)].shadowBlur).toBeCloseTo(10 * size.w, 9);
      expect(shown(edit, id).shadowBlur).toBe(10);
    }
    expect(ofBar("model", { tracking: 0.2 })).toEqual({ tracking: 0.2 });
  });

  it("words that are typed are in place of those it was bound to", () => {
    expect(ofUser("l1", { text: "Mine" })).toEqual({ text: "Mine" });
    expect(ofUser("l2", { text: "" })).toEqual({ text: "" });
    const edit = openBoard().template(userTemplate());
    type(edit, "frame/l1", "Mine");
    expect(shown(edit, "frame/l1")).toMatchObject({ text: "Mine" });
    expect(shown(edit, "frame/l1").bind ?? null).toBeNull();
  });

  it("and what it is bound to is in place of those", () => {
    const bind = { content: "{lens_model}", from: "driver", resolved: "RF50" };
    const edit = openBoard().template(userTemplate());
    const typed = edit.texts.find(({ text: words }) => words === "typed α").id;
    put(edit, typed, { text: "RF50", bind });
    expect(overrides(edit)[typed.slice(6)]).toEqual({ bind });
    expect(shown(edit, typed).text).toBe("RF50mm F1.2 L USM");
    edit.surroundings({ exif: { s1: EXIF["Sony α7C II"] } });
    expect(shown(edit, typed).text).toBe("FE 35mm F1.8");
    // And typed over again, it has the words alone.
    type(edit, typed, "Mine");
    expect(overrides(edit)[typed.slice(6)]).toEqual({ text: "Mine" });
  });

  it("bound to something else are that, and typed over again they are the user's", () => {
    const edit = openBoard().template(userTemplate());
    const { id } = edit.texts.find(({ bind }) => bind?.content === MODEL.content);
    put(edit, id, { text: "RF50mm F1.2 L USM", bind: { content: "{lens_model}", from: "driver", resolved: "RF50mm F1.2 L USM" } }).commit();
    expect(shown(edit, id)).toMatchObject({ text: "RF50mm F1.2 L USM", bind: { content: "{lens_model}" } });
    edit.surroundings({ exif: { s1: EXIF["Sony α7C II"] } });
    expect(shown(edit, id).text).toBe("FE 35mm F1.8");
    type(edit, id, "Mine").commit();
    expect(shown(edit, id).text).toBe("Mine");
    expect(shown(edit, id).bind ?? null).toBe(null);
  });

  it("which logo it is, is the user's, and which colour that has", () => {
    const color = { color: "#cc0011" };
    expect(ofBar("logo", { tint: color })).toEqual({ tint: color }); // it is the template's still
    const personal = logoPicture({ source: "personal", id: "me", color: "#ffffff" });
    expect(ofBar("logo", personal)).toEqual({ source: { kind: "personal-logo", key: "me" }, tint: { color: "#ffffff" } });
  });

  it("a logo that is another has no colour of the one before", () => {
    const edit = put(framed("bar-full"), "frame/logo", { tint: { color: "#cc0011" } });
    put(edit, "frame/logo", { source: logoPicture({ source: "personal", id: "me" }).source });
    expect(overrides(edit).logo).toEqual({ source: { kind: "personal-logo", key: "me" } });
  });

  it("a logo whose colour is taken off has the template's again", () => {
    const edit = openBoard().template(userTemplate());
    const { doc } = edit;
    const { tint } = shown(edit, "frame/l4");
    expect(tint).toBeTruthy();
    put(edit, "frame/l4", { tint: { color: "#cc0011" } });
    expect(shown(edit, "frame/l4").tint).toEqual({ color: "#cc0011" });
    put(edit, "frame/l4", { tint: undefined });
    expect(shown(edit, "frame/l4").tint).toEqual(tint);
    expect(overrides(edit).l4).toEqual(frameOf(doc).overrides.l4);
  });

  it("which picture a sticker has is the template's to say", () => {
    const edit = openBoard().template(userTemplate());
    const { doc } = edit;
    const dog = { source: { kind: "file", path: "/dog.png" }, natural: { w: 10, h: 10 } };
    expect(put(edit, "frame/l6", dog).doc).toBe(doc);
    put(edit, "frame/l6", { ...dog, opacity: 50 });
    expect(overrides(edit).l6).toEqual({ opacity: 50 });
  });

  it("made bigger, a picture has a height", () => {
    const edit = framed("bar-full");
    const [{ width }, was] = [shown(edit, "frame/logo"), heightOf(edit, "frame/logo")];
    look(edit, "frame/logo", { width: width * 2 });
    expect(Object.keys(overrides(edit).logo).sort()).toEqual(["height", "place"]);
    expect(overrides(edit).logo.height).toBeCloseTo(was * 2, 12);
    expect(shown(edit, "frame/logo").width).toBeCloseTo(width * 2, 12);
  });

  it("a wash of it has its own and no place, and a name is one of them", () => {
    expect(changed(framed("overlay-exif"), "scrim", { opacity: 30, color: "#112233" })).toEqual({ opacity: 30, color: "#112233" });
    expect(changed(framed("overlay-exif"), "scrim", { rotation: 5 })).toBe(undefined);
    expect(ofUser("l6", { name: "Dog" })).toEqual({ name: "Dog" });
  });

  it("another field of it leaves what was changed before", () => {
    const edit = move(framed("bar-full"), "frame/model", { dx: 0.02, dy: 0 }).commit();
    const { place } = overrides(edit).model;
    put(edit, "frame/model", { fillColor: "#ff0000" });
    expect(overrides(edit).model).toEqual({ place, fillColor: "#ff0000" });
  });

  it("grown, it keeps the pin it was given along the other axis than the one that changes", () => {
    const v = { edge: "center", d: 0.01 };
    const edit = framed("bar-full").run((doc) => patchOverride(doc, "model", { place: { v, of: "parent" } }));
    put(edit, "frame/model", { fontSize: 90 });
    expect(overrides(edit).model).toEqual({ fontSize: 90, place: { h: { edge: "left", d: expect.any(Number) }, v, of: "parent" } });
  });

  it("is the template's own again once it is as the current step has it", () => {
    const edit = framed("bar-full");
    const { fillColor } = shown(edit, "frame/model");
    look(look(edit, "frame/model", { fillColor: "#ff0000" }), "frame/model", { fillColor });
    expect(overrides(edit)).toEqual({});
  });

  it("that another template since the current step has, is all that template's and what is changed", () => {
    const edit = put(framed("bar-full"), "frame/model", { fillColor: "#ff0000" }).commit();
    edit.set(applyTemplate(edit.doc, builtin("bar-id"), { exif: EXIF["Canon R5"] }));
    put(edit, "frame/model", { fillColor: "#ff0000" });
    expect(overrides(edit)).toEqual({ model: { fillColor: "#ff0000" } });
  });

  it("that is deleted, detached, or in no template there is, is none", () => {
    const edit = framed("bar-full");
    const write = (id) => {
      const { doc } = edit;
      expect(put(edit, id, { opacity: 3 }).doc, id).toBe(doc);
      expect(look(edit, id, { opacity: 3 }).doc, id).toBe(doc);
    };
    ["frame/none", "other/model", "frame"].forEach(write);
    edit.run((doc) => setHidden(doc, "model", true));
    write("frame/model");
    edit.run((doc) => setHidden(setNodeFields(doc, "frame", { detached: ["model"] }), "model", false));
    write("frame/model");
    // Nor is a line the photo has no words for.
    const bare = framed("bar-full", { exif: EXIF.none });
    expect(put(bare, "frame/model", { opacity: 3 }).doc).toBe(bare.head);
  });
});

describe("the words of a template's line", () => {
  const ofUser = () => openBoard().template(userTemplate());

  it("typed and typed back over its own are no step", () => {
    const edit = ofUser();
    const { id } = edit.texts.find(({ text: words }) => words === "typed α");
    type(type(edit, id, "typed"), id, "typed α");
    expectNoStep(edit, 2);
  });

  it("typed over the photo's are the user's, though they are the same", () => {
    const edit = ofUser();
    const { id, text: words } = edit.texts.find(({ bind }) => bind);
    type(type(edit, id, ""), id, words).commit();
    expect(edit.steps).toBe(3);
    expect(shown(edit, id).text).toBe(words);
    expect(shown(edit, id).bind ?? null).toBeNull();
  });

  it("typed, then bound again, are the photo's and no step", () => {
    const edit = ofUser();
    const { id } = edit.texts.find(({ bind }) => bind);
    const { text: words, bind } = shown(edit, id);
    put(type(edit, id, "Mine"), id, { text: words, bind });
    expectNoStep(edit, 2);
  });

  it.each([["the app's", () => framed("bar-id")], ["the user's", ofUser]])("all deleted, the line stays and the next words are its (%s)", (_what, make) => {
    const edit = make();
    const words = () => edit.texts.map(({ id, text: own }) => [id, own]);
    const before = words();
    const [[id]] = before;
    type(edit, id, "Leica").commit();
    const places = edit.seen.map(({ id: one }) => [one, pointOf(edit, one)]);
    type(edit.undo(), id, "").commit();
    expect(words()).toEqual([[id, ""], ...before.slice(1)]);
    type(edit, id, "Leica").commit();
    expect(words()).toEqual([[id, "Leica"], ...before.slice(1)]);
    expect(edit.seen.map(({ id: one }) => [one, pointOf(edit, one)])).toEqual(places);
  });
});

// ── Of what the user put on the artboard ─────────────────────────────────────

describe("a field of what the user put on the artboard", () => {
  const withAll = () => framed("bar-full").add(ownText(), ownSticker(), ownLogo());

  it.each(["mine", "cat", "cam"])("is nothing of %s where nothing is another", (id) => {
    const edit = withAll();
    const { doc } = edit;
    expect(look(edit, id, shown(edit, id)).doc).toBe(doc);
  });

  it("is written alone, in R", () => {
    const edit = withAll();
    const before = nodeOf(edit, "mine");
    put(edit, "mine", { glowBlur: 8 });
    expect(nodeOf(edit, "mine")).toEqual({ ...before, glowBlur: 8 });
    look(edit, "mine", { glowBlur: 8 });
    expect(nodeOf(edit, "mine").glowBlur).toBeCloseTo(8 * edit.board.layoutOf(edit.doc).size.w, 9);
  });

  it("a colour that is chosen goes by no background, and taken back it does again", () => {
    const edit = withAll();
    put(edit, "mine", { fillColor: "#ff0000" });
    expect(nodeOf(edit, "mine")).toMatchObject({ fillColor: "#ff0000", autoColor: false });
    put(edit, "mine", { fillColor: "#1a1a1a" });
    expect(nodeOf(edit, "mine")).toBe(placedOf(edit.head)[0]);
  });

  it("words that are typed are bound to nothing; a binding goes by the words it is seen in", () => {
    const edit = framed("bar-full").add(ownText({ bind: MODEL, text: "Canon EOS R5" }));
    type(edit, "mine", "Mine");
    expect(nodeOf(edit, "mine")).toMatchObject({ text: "Mine", bind: null });
    const bind = { content: "{lens_model}", from: "driver", resolved: "RF50" };
    put(edit, "mine", { text: "RF50", bind });
    expect(nodeOf(edit, "mine")).toMatchObject({ text: "RF50", bind });
  });

  it("words of a binding that are stored otherwise are not written by another field", () => {
    const edit = framed("bar-full").add(ownText({ bind: MODEL, text: "x" }));
    const { text: words, bind } = nodeOf(edit, "mine");
    look(edit, "mine", { opacity: 20, fontSize: 40 });
    expect(nodeOf(edit, "mine")).toMatchObject({ text: words, bind, opacity: 20 });
    expect(shown(edit, "mine").text).toBe("Canon EOS R5");
  });

  it.each([
    ["left", "h", { x: -0.05, y: 0.5 }],
    ["right", "h", { x: 1.05, y: 0.5 }],
    ["top", "v", { x: 0.5, y: -0.05 }],
    ["bottom", "v", { x: 0.5, y: 1.1 }],
  ])("grown, it stays about its middle and at the edge it is pinned to (%s)", (edge, axis, at) => {
    const edit = openBoard().margins({ top: 0.3, right: 0.3, bottom: 0.3, left: 0.3 }).add(ownText(at));
    const [middle, { place: before }] = [pointOf(edit, "mine"), nodeOf(edit, "mine")];
    put(edit, "mine", { fontSize: 50 });
    expect(nodeOf(edit, "mine").place[axis]).toEqual({ ...before[axis], d: expect.any(Number) });
    expect(before[axis].edge).toBe(edge);
    expectAt(pointOf(edit, "mine"), middle);
  });

  it("grown in the middle, it keeps the pin it has there", () => {
    const edit = framed("bar-full").add(ownText());
    const { place: before } = nodeOf(edit, "mine");
    put(edit, "mine", { fontSize: 150 });
    const { place: after } = nodeOf(edit, "mine");
    expect(before.h.edge).toBe("center");
    expect(after.h).toBe(before.h);
    expect(after.v).not.toEqual(before.v);
  });

  it("made bigger, a picture has a height, and no width that would be in its place", () => {
    const edit = withAll().run((doc) => setNodeFields(doc, "cat", { width: 0.15, height: undefined }));
    const [{ width }, middle] = [shown(edit, "cat"), pointOf(edit, "cat")];
    const { doc } = edit;
    expect(put(edit, "cat", { height: heightOf(edit, "cat") }).doc).toBe(doc);
    look(edit, "cat", { width: width * 2 });
    expect(nodeOf(edit, "cat").height).toBeCloseTo(0.1, 12);
    expect(nodeOf(edit, "cat")).not.toHaveProperty("width");
    expect(shown(edit, "cat").width).toBeCloseTo(width * 2, 12);
    expectAt(pointOf(edit, "cat"), middle);
  });

  // A library sticker's entry says 900 × 300 and its file, outline and all, is 924 × 324.
  it("a picture of another shape than it says has the height of its file's shape", () => {
    const edit = framed("bar-full", { env: { pictureSize: () => ({ w: 924, h: 324 }) } }).add(ownSticker());
    look(edit, "cat", { width: 0.08 });
    expect(shown(edit, "cat").width).toBeCloseTo(0.08, 12);
    const wide = nodeOf(edit, "cat").height * (924 / 324);
    expect(wide / edit.board.layoutOf(edit.doc).size.w).toBeCloseTo(0.08, 12);
  });

  // A camera's logo is the size its own shape says, whatever its picture was drawn as.
  it("a logo has the height of its own shape", () => {
    const edit = framed("bar-full", { env: { pictureSize: () => ({ w: 924, h: 324 }) } }).add(ownLogo());
    look(edit, "cam", { width: 0.08 });
    expect(shown(edit, "cam").width).toBeCloseTo(0.08, 12);
  });

  it("another picture keeps the height there was, and given a width it is that wide", () => {
    const dog = { source: { kind: "file", path: "/dog.png" }, natural: { w: 300, h: 300 } };
    const edit = withAll();
    const [{ doc }, height, middle] = [edit, heightOf(edit, "cat"), pointOf(edit, "cat")];
    look(edit, "cat", dog);
    expect(heightOf(edit, "cat")).toBeCloseTo(height, 12);
    look(edit.set(doc), "cat", { ...dog, width: 0.07 });
    expect(shown(edit, "cat").width).toBeCloseTo(0.07, 12);
    expectAt(pointOf(edit, "cat"), middle);
  });

  // It is drawn of the ink cut out of the file it was generated as, in whose shape it is.
  it("handwriting has the height of its ink's shape, and ink of another is as wide as the ink before it", () => {
    const raw = (source) => (source?.path === "/gen/raw.png" ? { w: 1024, h: 1024 } : null);
    for (const at of [{ x: 0.3, y: 1.06 }, { x: 0.9, y: 1.08 }, { x: 0.12, y: 1.05, rotation: 30 }]) {
      const edit = framed("bar-full", { env: { pictureSize: raw } }).add(
        pictureAt("hw", { src: "data:ink", natural: { w: 600, h: 180 }, handwriting: { rawPath: "/gen/raw.png", text: "hi", fill: FILL } }, { scale: 0.05, ...at }),
      );
      look(edit, "hw", { width: 0.08 }).commit();
      expect(shown(edit, "hw").width).toBeCloseTo(0.08, 12);
      const { w } = edit.board.layoutOf(edit.doc).size;
      expect(nodeOf(edit, "hw").height).toBeCloseTo((0.08 * w * 180) / 600, 12);

      const middle = pointOf(edit, "hw");
      const tint = { fill: { mode: "solid", color: "#ff0000" } };
      put(edit, "hw", { pixels: { kind: "blob", sha1: edit.blobs.put("data:ink900") }, natural: { w: 900, h: 300 }, tint });
      expect(shown(edit, "hw")).toMatchObject({ width: expect.closeTo(0.08, 12), tint });
      expect(nodeOf(edit, "hw").height).toBeCloseTo((0.08 * w) / 3, 12);
      expectAt(pointOf(edit, "hw"), middle);
    }
  });

  it("a handwriting that is drawn anew is not the one it was", () => {
    const edit = framed("bar-full").add(ownSticker());
    const inked = (dataUrl) => inkFields({ dataUrl, natural: { w: 900, h: 300 }, handwriting: { rawPath: "/raw.png", text: "東", fill: FILL } }, edit.blobs);
    for (const dataUrl of ["data:ink", "data:ink2"]) {
      put(edit, "cat", inked(dataUrl)).commit();
      expect(edit.blobs.get(nodeOf(edit, "cat").pixels.sha1)).toBe(dataUrl);
    }
    expect(edit.steps).toBe(5);
  });

  it("another picture is all of that one", () => {
    const edit = framed("bar-full").add(
      pictureAt("cat", { src: "data:ink", natural: { w: 900, h: 300 }, handwriting: { rawPath: "/raw.png", text: "東", fill: FILL } }, { x: 0.2, y: 1.06, scale: 0.05 }),
    );
    expect(nodeOf(edit, "cat")).toMatchObject({ generation: { kind: "handwriting" }, pixels: { kind: "blob" } });
    const source = { kind: "file", path: "/dog.png" };
    put(edit, "cat", { source });
    expect(nodeOf(edit, "cat").source).toEqual(source);
    for (const key of ["tint", "matte", "generation", "pixels"]) expect(nodeOf(edit, "cat")[key] ?? null, key).toBeNull();
  });

  // What the layout gives the logo there was says nothing of the one that is given.
  it("another logo has the colour and the shape it is given, though they are those the one before is seen in", () => {
    const [white, wide] = [{ color: "#f4f4f4" }, { w: 1200, h: 200 }];
    const layOut = (doc, env) => ({ ...resolveArtboard(doc, env), colors: { cam: { tint: white } } });
    const edit = framed("text-margin", { layOut }).add(ownLogo()).surroundings({ logoImage: () => ({ src: "data:wide", naturalWidth: wide.w, naturalHeight: wide.h }) });
    expect(shown(edit, "cam")).toMatchObject({ tint: white, natural: wide });
    expect(nodeOf(edit, "cam")).toMatchObject({ tint: { color: "#141414" }, natural: { w: 480, h: 400 } });
    const { source } = logoPicture({ source: "personal", id: "me" });
    put(edit, "cam", { source, tint: white, natural: wide });
    expect(nodeOf(edit, "cam")).toMatchObject({ source, tint: white, natural: wide });
  });

  it("a logo that has no colour of its own any more has none", () => {
    const edit = withAll();
    expect(nodeOf(edit, "cam").tint).toBeTruthy();
    put(edit, "cam", { tint: undefined });
    expect(nodeOf(edit, "cam").tint ?? null).toBeNull();
  });
});

describe("the field of a camera's logo that is another than it was put there as", () => {
  const WIDE = { src: "data:wide", naturalWidth: 1200, naturalHeight: 200 };
  const shownAs = (image, options) => framed("text-margin", { env: { logoImage: () => CANON }, ...options }).add(ownLogo()).surroundings({ logoImage: () => image });

  it.each([
    ["made bigger", ({ width }) => ({ width: width * 1.5 }), 1.5],
    ["turned", { rotation: 5 }, 1],
    ["recoloured", { tint: { color: "#cc0011" } }, 1],
  ])("%s, is that one from here on, with its height, where it was", (what, patch, times) => {
    const edit = shownAs(WIDE);
    const [{ width }, height, middle] = [shown(edit, "cam"), heightOf(edit, "cam"), pointOf(edit, "cam")];
    look(edit, "cam", patch);
    const node = nodeOf(edit, "cam");
    expect(node).toMatchObject({ natural: { w: 1200, h: 200 }, pixels: { kind: "blob" }, tint: { color: what === "recoloured" ? "#cc0011" : "#141414" } });
    expect(edit.blobs.get(node.pixels.sha1)).toBe(WIDE.src);
    expect(node.height).toBeCloseTo(height * times, 12);
    expect(shown(edit, "cam").width).toBeCloseTo(width * times, 12);
    expectAt(pointOf(edit, "cam"), middle);
  });

  it("made bigger, is that much bigger as either", () => {
    const edit = framed("text-margin", { env: { logoImage: () => CANON } }).add(ownLogo());
    const { width } = shown(edit, "cam");
    edit.surroundings({ logoImage: () => WIDE });
    look(edit, "cam", (node) => ({ width: node.width * 1.5 })).commit();
    expect(shown(edit.surroundings({ logoImage: () => CANON }), "cam").width).toBeCloseTo(width * 1.5, 9);
  });

  it("has no colour it is only seen in", () => {
    const layOut = (doc, env) => ({ ...resolveArtboard(doc, env), colors: { cam: { tint: { color: "#f4f4f4" } } } });
    const edit = shownAs(WIDE, { layOut });
    expect(shown(edit, "cam").tint.color).toBe("#f4f4f4");
    look(edit, "cam", { rotation: 5 });
    expect(nodeOf(edit, "cam")).toMatchObject({ tint: { color: "#141414" }, natural: { w: 1200, h: 200 } });
  });

  it("has only what is changed where that is only its look, where it is of the same shape, and while it is not loaded", () => {
    for (const [image, patch] of [[WIDE, { opacity: 40 }], [{ ...CANON, src: "data:other" }, { rotation: 5 }], [null, { rotation: 5 }]]) {
      const edit = shownAs(image);
      const { place: _place, ...before } = nodeOf(edit, "cam");
      const { place: _now, ...after } = nodeOf(put(edit, "cam", patch), "cam");
      expect(after).toEqual({ ...before, ...patch });
    }
  });

  it("changed and changed back is no step, its size too, also in a colour the layout gives it", () => {
    const layOut = (doc, env) => ({ ...resolveArtboard(doc, env), colors: { cam: { tint: { color: "#f4f4f4" } } } });
    for (const options of [undefined, { layOut }]) {
      for (const patch of [{ width: 0.2 }, { rotation: 30 }, { opacity: 10 }, { width: 0.02, rotation: 3 }]) thereAndBack(shownAs(WIDE, options), "cam", patch);
    }
  });
});

describe("colours the layout gives", () => {
  // In the dark of the margin, as it is stored on the photo.
  const layOut = (doc, env) => {
    const layout = resolveArtboard(doc, env);
    const { box } = layout.photo;
    const isOff = ({ id }) => layout.boxes[id] && affine.apply(layout.boxes[id].matrix, [0.5, 0.5])[1] > box.y + box.h;
    return { ...layout, colors: Object.fromEntries(placedOf(doc).filter(({ autoColor }) => autoColor).filter(isOff).map(({ id, shadow }) => [id, { fillColor: "#f4f4f4", ...(shadow ? { shadowColor: "#222222" } : null) }])) };
  };
  const open = () => framed("bar-full", { layOut }).add(ownText());

  it("are not written by what changes something else", () => {
    const edit = look(open(), "mine", { fontSize: 33 });
    expect(shown(edit, "mine").fillColor).toBe("#f4f4f4");
    expect(nodeOf(edit, "mine")).toMatchObject({ fillColor: "#1a1a1a", autoColor: true });
  });

  it("the picker to red, and back to the colour that is seen, is the head's node", () => {
    const edit = open();
    look(edit, "mine", { fillColor: "#ff0000" });
    expect(nodeOf(edit, "mine")).toMatchObject({ fillColor: "#ff0000", autoColor: false });
    look(edit, "mine", { fillColor: "#f4f4f4" });
    expect(nodeOf(edit, "mine")).toBe(placedOf(edit.head)[0]);
  });

  // The app gives a shadow's colour for as long as it gives the letters theirs.
  it("a shadow's that is picked is the text's, and is seen once the app gives none", () => {
    const edit = framed("bar-full", { layOut }).add(ownText({ shadow: true, shadowColor: "#000000" }));
    const { steps, doc } = edit;
    look(edit, "mine", { shadowColor: "#f8672f" });
    expect(nodeOf(edit, "mine")).toMatchObject({ shadowColor: "#f8672f", autoColor: true });
    expect(shown(edit, "mine").shadowColor).toBe("#222222");
    look(edit, "mine", { shadowColor: "#000000" });
    expectNoStep(edit, steps);
    expect(nodeOf(edit, "mine")).toBe(placedOf(doc)[0]);
    look(edit, "mine", { shadowColor: "#f8672f" }).commit();
    expect(edit.steps).toBe(steps + 1);
    look(edit, "mine", { opacity: 20 });
    look(edit, "mine", { opacity: 100 });
    expect(nodeOf(edit, "mine")).toBe(placedOf(edit.head)[0]);
    look(edit, "mine", { fillColor: "#00ff00" });
    expect(shown(edit, "mine")).toMatchObject({ fillColor: "#00ff00", shadowColor: "#f8672f" });
  });

  it("one the user chose is written, though it is the one that would be seen", () => {
    const edit = open();
    look(edit, "mine", { fillColor: "#ff0000" }).commit();
    look(edit, "mine", { fillColor: "#f4f4f4" }).commit();
    expect(nodeOf(edit, "mine")).toMatchObject({ fillColor: "#f4f4f4", autoColor: false });
  });

  it("are not in the way of the pins of one that is back about its middle", () => {
    for (let i = 0; i < 12; i += 1) {
      const edit = framedOn(GEOMETRIES[3][1], "bar-full", { layOut }).add(ownText({ x: 0.43 + 0.011 * i, y: 0.71 + 0.0137 * i, fontSize: 17.3 + i, rotation: 11 + i }));
      const { place } = nodeOf(edit, "mine");
      look(look(edit, "mine", { rotation: 80, opacity: 5 }), "mine", { rotation: 11 + i });
      expect(nodeOf(edit, "mine").place).toEqual(place);
    }
  });
});

// ── Where it is, once its size is another ────────────────────────────────────

// A size typed in the inspector, and a style preset, keep a text's pins (`keepsPins`): it grows
// from them, as it does when its words get longer. A corner that is dragged does not.
describe("a text given another size that keeps its pins", () => {
  const AT = { left: 0, top: 0, center: 0.5, right: 1, bottom: 1 };
  const pinned = (h, v) => framed("bar-full").add(ownText({ fontSize: 26 }))
    .run((doc) => setNodeFields(doc, "mine", { fontSize: 40, place: { h: { edge: h, d: 0.03 }, v: { edge: v, d: 0.02 }, of: "parent" } }));
  const pinOf = (edit, id, h, v) => pointOf(edit, id, AT[h], AT[v]);
  const keepsPins = { keepsPins: true };

  it.each([["left", "top"], ["right", "bottom"], ["left", "bottom"], ["right", "top"], ["center", "center"]])("at the %s and the %s, stays there", (h, v) => {
    const edit = pinned(h, v);
    const [pin, { place }] = [pinOf(edit, "mine", h, v), nodeOf(edit, "mine")];
    put(edit, "mine", { fontSize: 120 }, keepsPins);
    expect(nodeOf(edit, "mine")).toMatchObject({ fontSize: 120, place });
    expectAt(pinOf(edit, "mine", h, v), pin);
  });

  it("not told to, stays where its middle is, and its pins are others", () => {
    const edit = pinned("left", "bottom");
    const [middle, { place }] = [pointOf(edit, "mine"), nodeOf(edit, "mine")];
    put(edit, "mine", { fontSize: 120 });
    expectAt(pointOf(edit, "mine"), middle);
    expect(nodeOf(edit, "mine").place).not.toEqual(place);
  });

  it("a template's element, has its size changed and nothing else, and back it is no step", () => {
    const edit = framed("bar-full");
    const [[x], { fontSize }] = [pinOf(edit, "frame/model", "left", "bottom"), shown(edit, "frame/model")];
    look(edit, "frame/model", { fontSize: fontSize * 2 });
    expect(Object.keys(overrides(edit).model)).toEqual(["fontSize"]);
    expect(pinOf(edit, "frame/model", "left", "bottom")[0]).toBeCloseTo(x, 12);
    look(edit, "frame/model", { fontSize });
    expectNoStep(edit, edit.steps);
  });

  it("turned with it, is turned about its middle, as one that is only turned", () => {
    const edit = pinned("left", "bottom");
    const middle = pointOf(edit, "mine");
    put(edit, "mine", { fontSize: 120, rotation: 20 }, keepsPins);
    expectAt(pointOf(edit, "mine"), middle);
  });

  // A font, a weight, a size and a turn in one: the middle stays by the words as they will be.
  it("by a preset with a turn, stays about its middle, whatever it is pinned to, and back it is no step", () => {
    const { style } = PRESETS.find(({ name }) => name === "Scribble");
    expect(style).toMatchObject({ rotation: expect.any(Number), fontFamily: expect.any(String) });
    const own = [["left", "top"], ["right", "bottom"], ["center", "center"]].map(([h, v]) => [pinned(h, v), "mine"]);
    const ofTemplate = [["bar-full", "model"], ["text-margin", "model"], ["overlay-exif", "exif"]].map(([template, key]) => [framed(template), `frame/${key}`]);
    for (const [edit, id] of [...own, ...ofTemplate]) {
      const { steps } = edit;
      const [middle, was] = [pointOf(edit, id), shown(edit, id)];
      look(edit, id, { ...style, preset: "Scribble" });
      expect(shown(edit, id)).toMatchObject({ rotation: style.rotation, fontFamily: style.fontFamily });
      expectAt(pointOf(edit, id), middle);
      look(edit, id, Object.fromEntries([...Object.keys(style), "preset"].map((key) => [key, was[key]])));
      expectNoStep(edit, steps);
    }
    const edit = openBoard().attach(text({ rotation: 0 }));
    const { anchor } = nodeOf(edit, "t");
    look(edit, "t", { ...style, preset: "Scribble" });
    expect(nodeOf(edit, "t")).toMatchObject({ anchor, rotation: style.rotation });
  });
});

// Each of a slider's moves is a write, and an artboard with a camera is much to lay out.
describe("what a write lays out", () => {
  it("is two artboards at most, its own and the head's, of any text of them; none of what is on the photo", () => {
    const edit = framed("camera-screen").add(ownText({ x: 0.8, y: 1.05 })).attach(text());
    for (const [id, most] of [["frame/model", 2], ["mine", 2], ["t", 0]]) {
      const { fontSize } = shown(edit, id);
      for (let i = 1; i <= 4; i += 1) {
        // What there is by now is laid out, as the stage has it.
        const options = optionsOf(edit);
        const { layouts } = edit;
        const next = setLook(edit.doc, id, { fontSize: fontSize * (1 + i / 10) }, options);
        expect(edit.layouts - layouts, id).toBeLessThanOrEqual(most);
        edit.set(next);
      }
      edit.commit();
    }
  });

  // The head's nodes on what there is by now, a camera that is turned and a group, are laid out once.
  it("is one artboard for each but the first of a run of edits, and none where it is as it was", () => {
    const edit = framed("camera-screen").add(ownText({ x: 0.8, y: 1.05 }), ownText({ id: "two", x: 0.2, y: 1.05 }))
      .run((doc) => gathered(doc, ["two"], createGroup({ id: "g" })));
    for (const change of [null, (doc) => setMockup(doc, { rotation: 90 }, { exif: EXIF["Canon R5"] })]) {
      if (change) edit.set(change(edit.doc));
      for (const id of ["mine", "two", "frame/model"]) {
        const laid = (opacity) => {
          const options = optionsOf(edit);
          const { layouts } = edit;
          const next = setLook(edit.doc, id, { opacity, rotation: opacity }, options);
          const count = edit.layouts - layouts;
          edit.set(next);
          return count;
        };
        const { doc } = edit;
        laid(1);
        for (let i = 2; i <= 12; i += 1) expect(laid(i), id).toBeLessThanOrEqual(1);
        edit.set(doc);
      }
    }
    look(edit.set(edit.head), "two", { opacity: 3 });
    const { layouts } = edit;
    look(edit, "two", { opacity: 100 });
    expect(edit.layouts).toBe(layouts);
    expect(nodeOf(edit, "two")).toBe(placeIn(edit.head, "two").node);
  });
});

describe("changed and changed back", () => {
  const THERE = [
    ["grown", { fontSize: 60 }],
    ["turned", { rotation: 5 }],
    ["set wider", { tracking: 0.2 }],
    ["in another font", { fontFamily: "Inter", bold: true, textCase: "upper" }],
    ["made another colour", { fillColor: "#ff0000" }],
    ["given a name", { name: "Name" }],
    ["all of that", { fontSize: 60, rotation: 5, tracking: 0.2, fontFamily: "Inter", fillColor: "#ff0000" }],
  ];
  const FIRST = { tracking: 0.07, fillColor: "#112233" };

  describe.each(THERE)("%s", (_what, patch) => {
    it("an element", () => thereAndBack(framed("bar-full"), "frame/model", patch));
    it("an element there was a change of", () => thereAndBack(move(look(framed("bar-full"), "frame/model", FIRST), "frame/model", { dx: 0.03, dy: 0 }).commit(), "frame/model", patch));
    it("one's own", () => thereAndBack(framed("bar-full").add(ownText({ fontSize: 23.7 })), "mine", patch));
    it("one's own on a photo at an angle", () => thereAndBack(framedOn(GEOMETRIES[3][1]).add(ownText({ fontSize: 23.7 })), "mine", patch));
  });

  it.each([
    ["words", "mine", { text: "Other" }],
    ["a picture's size", "cat", { width: 0.09 }],
    ["a picture", "cat", { source: { kind: "file", path: "/dog.png" }, natural: { w: 300, h: 300 } }],
    ["a logo's colour", "cam", { tint: { color: "#ff0000" } }],
  ])("one's own: %s", (_what, id, patch) => thereAndBack(framed("bar-full").add(ownText(), ownSticker(), ownLogo()), id, patch));

  it.each([
    ["a template's logo: its size", "bar-full", "frame/logo", { width: 0.2 }],
    ["a template's logo: its colour", "bar-full", "frame/logo", { tint: { color: "#ff0000" } }],
    ["a line on the photo: its size", "overlay-exif", "frame/exif", { fontSize: 50 }],
    ["a wash: its softness", "overlay-exif", "frame/scrim", { opacity: 12 }],
  ])("%s", (_what, template, id, patch) => thereAndBack(framed(template), id, patch));

  // What an "overlay" template has on the photo: a size of it is in R, and it has no place.
  it.each([["whole", {}], ...GEOMETRIES.slice(1)])("an element on a photo that is %s: its size, stroke and shadow, and a logo's size", (_name, geometry) => {
    for (const patch of [{ fontSize: 77 }, { strokeWidth: 4 }, { shadowX: 3, shadowY: 5, shadowBlur: 9 }]) thereAndBack(framedOn(geometry, "overlay-exif"), "frame/exif", patch);
    const edit = framedOn(geometry, "overlay-exif");
    const { fontSize } = shown(look(edit, "frame/exif", { fontSize: 77 }), "frame/exif");
    expect(fontSize).toBeCloseTo(77, 9);
    const logo = framedOn(geometry, "overlay-exif");
    expect(shown(logo, "frame/logo").side).toBe("photo");
    thereAndBack(logo, "frame/logo", { width: shown(logo, "frame/logo").width * 1.7 });
  });

  // What is set wider grows from where it is pinned.
  it.each([
    ["an element", "frame/model", 0],
    ["one's own", "mine", 0],
    ["an element at an angle", "frame/model", 30],
    ["one's own at an angle", "mine", 30],
  ])("%s set wider, grown, and back in the other order, is no step", (_what, id, rotation) => {
    for (let i = 0; i < 4; i += 1) {
      const edit = framed("bar-full").add(ownText({ x: 0.55 + i * 0.014, fontSize: 23.7 + i * 0.26 }));
      if (rotation) look(edit, id, { rotation }).commit();
      const { steps } = edit;
      const { fontSize, tracking } = shown(edit, id);
      look(edit, id, { tracking: 0.2 });
      look(edit, id, { fontSize: fontSize * 1.3 + i * 0.01 });
      look(look(edit, id, { fontSize }), id, { tracking });
      expectNoStep(edit, steps);
    }
  });

  // The number shown is worked out of the one stored, and back it is another in its last digit.
  it.each(GEOMETRIES)("one field of two is the very number the current step has, on a photo that is %s", (_name, geometry) => {
    for (let i = 0; i < 12; i += 1) {
      const sizes = { fontSize: 23.7 + i * 1.37, shadowBlur: 3.1 + i * 0.77 };
      const edit = framedOn(geometry).attach(text(sizes)).add(ownText({ x: 0.43 + 0.011 * i, ...sizes }))
        .run((doc) => patchOverride(doc, "model", { fontSize: 31.3 + i * 1.9, shadowBlur: 2.9 + i * 0.7 }))
        .run((doc) => setNodeFields(setNodeFields(doc, "t", { glowBlur: undefined }), "mine", { glowBlur: undefined }));
      const stored = (doc, id) => placeIn(doc, id)?.node ?? frameOf(doc).overrides.model;
      for (const id of ["t", "mine", "frame/model"]) {
        const was = shown(edit, id);
        look(edit, id, { fontSize: was.fontSize * 1.7, shadowBlur: 1, glowBlur: 77, opacity: 5, rotation: 40 });
        look(edit, id, { fontSize: was.fontSize, shadowBlur: was.shadowBlur, glowBlur: was.glowBlur, rotation: was.rotation });
        const [now, head] = [edit.doc, edit.head].map((doc) => stored(doc, id));
        expect(now, id).toStrictEqual({ ...head, opacity: 5 });
      }
    }
  });

  // What is moved and not dropped yet is no step, and only a colour is changed back.
  it("is where it was moved to meanwhile, and across from there where the current step has it", () => {
    for (let i = 0; i < 12; i += 1) {
      const edit = framed("bar-full").add(ownText({ x: 0.13 + 0.011 * i, y: 1.031 + 0.0037 * i, fontSize: 17.3 + i, rotation: 11 + i }))
        .run((doc) => patchOverride(doc, "model", { rotation: 11 + i, place: { h: { edge: "left", d: 0.0531 + 0.0037 * i }, v: { edge: "bottom", d: 0.0313 + 0.0021 * i }, of: "parent" } }));
      const placeOf = (doc, id) => (placeIn(doc, id)?.node ?? frameOf(doc).overrides.model).place;
      for (const id of ["mine", "frame/model"]) {
        move(edit, id, { dx: 0, dy: 0.01 });
        const { v } = placeOf(edit.doc, id);
        expect(v, id).not.toEqual(placeOf(edit.head, id).v);
        look(look(edit, id, { fillColor: "#ff0000" }), id, { fillColor: "#1a1a1a" });
        expect(placeOf(edit.doc, id).v, id).toEqual(v);
        const { fontSize, rotation } = shown(edit, id);
        look(look(edit, id, { fontSize: fontSize * 1.7, rotation: 80 }), id, { fontSize, rotation });
        expect(placeOf(edit.doc, id).h, id).toEqual(placeOf(edit.head, id).h);
        expect(near(placeOf(edit.doc, id).v, v), id).toBe(true);
      }
    }
  });

  it("is no step either where the photo was cut, or the margins were others, meanwhile", () => {
    const edit = framedOn(GEOMETRIES[2][1]).add(ownText());
    const { steps } = edit;
    const { crop } = photoOf(edit.doc).geometry;
    const { size } = boardOf(edit.doc);
    for (const id of ["frame/model", "mine"]) {
      for (const [away, back] of [
        [() => edit.crop({ cx: 0.5, cy: 0.5, w: 1, h: 0.4 }), () => edit.crop(crop)],
        [() => edit.set(patchBoard(edit.doc, { size: { ...size, pad: { ...size.pad, top: 0.2, bottom: 0.5 } } })), () => edit.set(patchBoard(edit.doc, { size }))],
      ]) {
        away();
        const { fontSize, rotation } = shown(edit, id);
        look(look(edit, id, { fontSize: fontSize * 2, rotation: 40 }), id, { fontSize, rotation });
        back();
      }
    }
    expectNoStep(edit, steps);
  });

  // The camera's size and whether it is shown size the artboard the user's own are pinned to.
  const camera = (patch) => (doc) => setMockup(doc, patch, { exif: EXIF["Canon R5"] });
  const hidden = (doc) => setNodeFields(doc, frameOf(doc).id, { visible: false });
  it.each([
    ["turned", [camera({ rotation: 90 })], ["frame/model", "mine"]],
    ["hidden", [hidden], ["mine"]],
    ["turned, and then hidden", [camera({ rotation: 90 }), hidden], ["mine"]],
  ])("nor where the camera was %s meanwhile", (_what, changes, ids) => {
    const edit = framed("camera-screen").add(ownText({ x: 0.8, y: 1.05 }));
    const { doc } = edit;
    for (const change of changes) {
      edit.set(change(edit.doc));
      for (const id of ids) {
        const { fontSize, rotation } = shown(edit, id);
        look(look(edit, id, { fontSize: fontSize * 2, rotation: 40 }), id, { fontSize, rotation });
      }
      expect(nodeOf(edit, "mine")).toBe(placedOf(doc)[0]);
      expect(overrides(edit)).toEqual(frameOf(doc).overrides);
    }
  });

  it("a logo of the template's in another colour has the name it had, and another one none: back it has the one it had", () => {
    const edit = openBoard().template(userTemplate());
    const { source, tint, name } = shown(edit, "frame/l5");
    expect(name).toBe("Me");
    look(edit, "frame/l5", { tint: { color: "#ff0000" }, rotation: 9 });
    expect(shown(edit, "frame/l5").name).toBe(name);
    look(edit, "frame/l5", { tint, rotation: 0 });
    expectNoStep(edit, 2);
    look(edit, "frame/l5", logoPicture({ source: "personal", id: "another" }));
    expect(shown(edit, "frame/l5").name).not.toBe(name);
    look(edit, "frame/l5", { source, tint });
    expect(shown(edit, "frame/l5").name).toBe(name);
  });

  it("a field that is none is the same as one that is left out", () => {
    const edit = framed("bar-full").add(ownText({ textCase: null }));
    const { doc } = edit;
    expect(valueEquals(put(edit, "mine", { textCase: undefined }).doc, doc)).toBe(true);
  });
});

// ── Of what is in a group ────────────────────────────────────────────────────

describe("a field of what is in a group", () => {
  // On the photo `a`, `g` with `b` and in `h` in it `c`, and `d`; on the artboard a camera, `e`,
  // `k` with `f`, and `i`. `g` and `k` say more of themselves than a group that was just made.
  const LEAVES = ["a", "b", "c", "d", "e", "f", "i"];
  const GROUPS = [[["c"], { id: "h" }], [["b", "h"], { id: "g", name: "Sky", opacity: 40 }], [["f"], { id: "k", opacity: 50, locked: true }]];
  const TREES = [["a", ["g", ["b", ["h", ["c"]]]], "d"], ["frame", "e", ["k", ["f"]], "i"]];
  const flat = () => framed("camera-screen").attach(text({ id: "a" })).attach(sticker({ id: "b" })).attach(text({ id: "c" })).run((doc) => setOcclusion(doc, "c", 0.4)).attach(text({ id: "d" }))
    .add(ownText({ id: "e" }), ownText({ id: "f" }), ownText({ id: "i" }));
  const grouped = (edit = flat()) => edit.run((doc) => GROUPS.reduce((out, [ids, group]) => gathered(out, ids, createGroup(group)), doc));
  const treeOf = (nodes) => nodes.map(({ id, type: kind, children }) => (kind === "group" ? [id, treeOf(children)] : id));
  const treesOf = ({ doc }) => [photoOf(doc).children, boardOf(doc).children.filter(({ id }) => id !== photoOf(doc).id)].map(treeOf);
  const groupIn = (edit, id) => ({ ...nodeOf(edit, id), children: null });

  it("is written where it is, with what else is there left alone", () => {
    for (const id of ["b", "c", "f"]) {
      const edit = flat();
      put(edit, id, { rotation: 30, opacity: 7 }).commit();
      const loose = nodeOf(edit, id);
      grouped(edit.undo());
      expect(treesOf(edit)).toEqual(TREES);
      const { head } = edit;
      const was = Object.fromEntries([...LEAVES, "g", "h", "k"].map((one) => [one, placeIn(head, one).node]));
      put(edit, id, { rotation: 30, opacity: 7 });
      expect(treesOf(edit)).toEqual(TREES);
      // What it is out of the group, the same write makes it.
      expect(nodeOf(edit, id)).toEqual(loose);
      expect(loose).toMatchObject({ rotation: 30, opacity: 7 });
      for (const other of LEAVES.filter((one) => one !== id)) expect(nodeOf(edit, other), other).toBe(was[other]);
      for (const group of ["g", "h", "k"]) expect(groupIn(edit, group)).toEqual({ ...was[group], children: null });
    }
  });

  it("is the head's own again, there and back", () => {
    for (const id of ["b", "c", "f"]) {
      const edit = grouped();
      const { steps, doc: head } = edit;
      const { rotation, opacity } = nodeOf(edit, id);
      put(edit, id, { rotation: 5, opacity: 1 });
      expect(nodeOf(edit, id)).not.toBe(placeIn(head, id).node);
      put(edit, id, { rotation, opacity });
      expect(nodeOf(edit, id)).toBe(placeIn(head, id).node);
      expect(docEquals(edit.doc, head)).toBe(true);
      expect(edit.commit().steps).toBe(steps);
    }
  });
});

// ── Beside a logo this photo's camera has none of ────────────────────────────

describe("a camera's logo of one's own on a camera that has none", () => {
  const without = (...own) => framed("text-margin", { env: { logoImage: () => CANON } }).add(...own).surroundings({ exif: { s1: UNKNOWN_CAMERA } });
  const orderOf = (edit) => placedOf(edit.doc).map(({ id }) => id);

  it("is not there, and is left in the document by what the tools write without it", () => {
    const edit = without(ownLogo(), ownText());
    const node = nodeOf(edit, "cam");
    expect(shown(edit, "cam")).toBe(null);
    type(edit, "mine", "Other").commit();
    expect(orderOf(edit)).toEqual(["cam", "mine"]);
    expect(nodeOf(edit, "cam")).toBe(node);
    edit.surroundings({ exif: { s1: EXIF["Canon R5"] } });
    expect(shown(edit, "cam")).toMatchObject({ src: CANON.src });
  });

  it("what a tool has of it from before is nothing", () => {
    const edit = without(ownText({ id: "a" }), ownLogo(), ownText({ id: "b" }));
    const { doc } = edit;
    for (const fields of [{ opacity: 3 }, { rotation: 20 }, { height: 0.2 }]) {
      expect(put(edit, "cam", fields).doc).toBe(doc);
      expect(look(edit, "cam", fields).doc).toBe(doc);
    }
  });

  it("stays above what is left of those it was above", () => {
    const edit = without(ownText({ id: "a" }), ownText({ id: "b" }), ownLogo(), ownText({ id: "c" }));
    const node = nodeOf(edit, "cam");
    edit.run((doc) => deleteNodes(doc, ["b"]));
    expect(orderOf(edit)).toEqual(["a", "cam", "c"]);
    expect(nodeOf(edit, "cam")).toBe(node);
  });
});

// ── Of what is hidden ────────────────────────────────────────────────────────

describe("a field of what is hidden", () => {
  const eye = (visible) => (doc) => setNodeFields(setNodeFields(doc, "t", { visible }), "mine", { visible });
  const element = (visible) => (doc) => patchOverride(doc, "model", { visible });
  const template = (visible) => (doc) => setNodeFields(doc, "frame", { visible });
  const inGroup = (visible) => (doc) => setNodeFields(doc, "g", { visible });
  const open = (id = "bar-full") => framedOn(GEOMETRIES[2][1], id).attach(text()).add(ownText(), ownText({ id: "two" }))
    .run((doc) => gathered(doc, ["two"], createGroup({ id: "g" })));
  // Without its eye the one says what the other does; an element's is the template's own to say.
  const unseen = (doc) => JSON.stringify(doc, (key, value) => (key === "visible" ? undefined : value));

  it.each([
    ["attached to the photo", "t", eye],
    ["on the artboard", "mine", eye],
    ["in a hidden group", "two", inGroup],
    ["a template's element", "frame/model", element],
    ["an element of a hidden template", "frame/lens", template],
  ])("%s: is what is written of it shown, and it stays hidden", (_kind, id, eyes) => {
    for (const patch of [{ fontSize: 80, fillColor: "#ff0000" }, ({ fontSize }) => ({ fontSize: fontSize * 1.5 }), { rotation: 5 }, { text: "Typed" }]) {
      const [seen, not] = [open().run(eyes(true)), open().run(eyes(false))];
      expect(shown(not, id)).toMatchObject({ fontSize: shown(seen, id).fontSize, rotation: shown(seen, id).rotation, side: shown(seen, id).side });
      const was = not.doc;
      look(seen, id, patch);
      look(not, id, patch);
      expect(not.doc).not.toBe(was);
      expect(unseen(not.doc)).toBe(unseen(seen.doc));
      expect(not.seen.map((leaf) => leaf.id)).not.toContain(id);
      // And back it is the current step's own again.
      const { fontSize, fillColor, rotation } = shownNode(was, id, ctxOf({ ...not, doc: was }));
      if (patch.text) continue;
      look(not, id, { fontSize, fillColor, rotation });
      expect(docEquals(not.doc, was)).toBe(true);
    }
  });

  // The artboard goes round no camera that is hidden: its line is written where it is once shown.
  it("a line of a camera that is hidden is written as it is seen with the camera shown", () => {
    const [seen, not] = [framed("camera-screen"), framed("camera-screen").run(template(false))];
    for (const patch of [{ fontSize: 1.5 }, { rotation: 5 }]) {
      const { ctx } = optionsOf(not);
      expect(ctx.layout.size).not.toEqual(seen.board.layoutOf(seen.doc).size);
      put(seen, "frame/model", patch.rotation ? patch : { fontSize: shown(seen, "frame/model").fontSize * 100 });
      put(not, "frame/model", patch.rotation ? patch : { fontSize: overrides(seen).model.fontSize });
      expect(unseen(not.doc)).toBe(unseen(seen.doc));
    }
  });

  // Typed, "24" is 2 on its way, and a scrub goes past it and back.
  it("the glow such a line says nothing of is 24 wide: there and back is that again, and no step", () => {
    for (const change of [null, { fillColor: "#ff0000" }]) {
      const edit = framed("camera-screen").run(template(false));
      if (change) look(edit, "frame/model", change).commit();
      const { doc, steps } = edit;
      const { glowBlur } = shown(edit, "frame/model");
      expect([glowBlur, overrides(edit).model?.glowBlur]).toEqual([24, undefined]);
      expect(look(edit, "frame/model", { glowBlur }).doc).toBe(doc);
      expect(setLook(doc, "frame/model", { glowBlur }, { ctx: ctxOf(edit) }), "with no step to go by").toBe(doc);
      look(edit, "frame/model", { glowBlur: 2 });
      expect(overrides(edit).model.glowBlur).toBeCloseTo(2 * edit.board.layoutOf(edit.doc).size.w, 9);
      look(edit, "frame/model", { glowBlur });
      expect(overrides(edit).model?.glowBlur).toBe(undefined);
      expectNoStep(edit, steps);
    }
  });

  it("and 24 where the step has a glow of its own is a number like any other", () => {
    const edit = framed("camera-screen").run(template(false));
    look(edit, "frame/model", { glowBlur: 40 }).commit();
    look(edit, "frame/model", { glowBlur: 24 });
    expect(overrides(edit).model.glowBlur).toBeCloseTo(24 * edit.board.layoutOf(edit.doc).size.w, 9);
    expect(shown(edit, "frame/model").glowBlur).toBe(24);
    look(edit, "frame/model", { glowBlur: 40 });
    expect(docEquals(edit.doc, edit.head)).toBe(true);
  });
});
