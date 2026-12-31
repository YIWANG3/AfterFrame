import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTextLayer } from "../../../../shared/editDocument.mjs";
import { FRAME_TEMPLATES } from "../frameTemplates";
import { lostLogosOf } from "./boardLayers";
import { layOutColoured } from "./boardLayout";
import { addAttached, boardOf, patchBoard, photoOf, setBoardChildren, setNodeFields } from "./commands";
import { applyTemplate, detachElement, detachFrame, detachedIn, frameOf, patchOverride, setHidden, setOverride } from "./frameCommands";
import { resolveArtboard } from "./layout";
import { childrenOf } from "./nodeTree";
import { openBoard, userTemplate } from "./testing/boardEdit";
import { FULL, boardTree, differences, drawn, nodeOf, opened, photoTree, sound, text } from "./testing/groupedEdit";
import { EXIF, SHAPES, envOf, s1Of, stubbedDocument } from "./testing/todaysFrame";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const own = (key) => `own-${key}`;
function whole(doc, blobs, env = FULL, more = {}) {
  return sound(detachFrame(doc, { env, seen: layOutColoured(doc, env), idOf: own, blobs, name: "The frame", groupId: "g", ...more }), env);
}
const partsOf = (doc, env = FULL) => resolveArtboard(doc, env).resolved.frame;

// What is drawn, in the order it is, each called by its element.
function pictureOf(doc, blobs, env, s1) {
  return drawn(doc, blobs, env, s1).map(({ id, layer: { id: _id, ...look } }) => [id.replace(/^(frame\/|own-)/, ""), look]);
}
const isTheSame = (before, after, blobs, env = FULL, s1 = undefined) => {
  const [was, is] = [before, after].map((doc) => pictureOf(doc, blobs, env, s1));
  expect(is.map(([id]) => id)).toEqual(was.map(([id]) => id));
  expect(was.flatMap(([id, look], i) => differences(look, is[i][1], id))).toEqual([]);
  expect(resolveArtboard(after, env).size).toEqual(resolveArtboard(before, env).size);
  return was.length;
};

const NO_CAMERA = FRAME_TEMPLATES.filter(({ canvas }) => !canvas.mockup).map(({ id }) => [id]);
const onFill = (doc, color) => patchBoard(doc, { fill: { kind: "solid", color } });
const MIDDLE = { h: { edge: "center", d: 0 }, v: { edge: "center", d: 0 }, of: "parent" };

describe("detachFrame", () => {
  it.each(NO_CAMERA)("%s is drawn as it was, on every photo, with the camera's data and without", (template) => {
    let most = 0;
    for (const shape of Object.values(SHAPES)) {
      for (const exif of [EXIF["Canon R5"], EXIF.iPhone, {}]) {
        for (const light of [0.1, 0.9]) {
          const env = { ...envOf(exif), version: 1, sampleBase: () => light, marginLight: () => light };
          const s1 = s1Of(shape);
          const { doc, blobs } = opened({ template, exif, s1, nodes: (at) => [at(text("mine"), 0.5, 0.5)] });
          const out = whole(doc, blobs, env);
          most = Math.max(most, isTheSame(doc, out, blobs, env, s1));
          expect(frameOf(out)).toBe(null);
          expect(out.components).toEqual({});
        }
      }
    }
    expect(most).toBeGreaterThan(1);
  });

  it("is without its logo, and no error, where that cannot be had in the colour the background asks for", () => {
    const { doc, blobs } = opened({ template: "bar-id", exif: EXIF.iPhone });
    const black = sound(onFill(doc, "#000000"));
    const isWhite = ({ color }) => color === "#ffffff";
    const picture = FULL.logoImage;
    const env = { ...envOf(EXIF.iPhone), version: 1, logoImage: (need) => (isWhite(need) ? null : picture(need)), logoError: (need) => (isWhite(need) ? new Error("unread") : null) };
    const lostOf = (of, how) => lostLogosOf(layOutColoured(of, how), how.logoError);
    expect(lostOf(black, env)).toEqual(["frame/logo"]);
    const out = whole(black, blobs, env);
    expect(lostOf(out, env)).toEqual([own("logo")]);
    // It is there again once it can be read.
    expect(lostOf(out, { ...env, version: 2, logoImage: picture, logoError: () => null })).toEqual([]);
  });

  it("a template of the user's too, its wash and what it has over the photo", () => {
    const { doc: bare, blobs } = openBoard();
    for (const color of [null, "#101010"]) {
      const put = applyTemplate(bare, userTemplate(), { exif: EXIF["Canon R5"] });
      const doc = sound(color ? onFill(put, color) : put);
      const out = whole(doc, blobs);
      isTheSame(doc, out, blobs);
      expect(photoTree(out)).toEqual(partsOf(doc).filter(({ place }) => !place).map(({ element }) => own(element)));
    }
  });

  it("puts what is in the margins in a group of the template's name, in its place and pinned as it pins them", () => {
    const { doc, blobs } = opened({ template: "bar-full", nodes: (at) => [at(text("over"), 0.5, 0.5)] });
    const under = sound(setBoardChildren(doc, [boardOf(doc).children[0], nodeOf(doc, "over"), frameOf(doc)]));
    for (const [before, tree] of [[doc, (g) => [g, "over"]], [under, (g) => ["over", g]]]) {
      const out = whole(before, blobs);
      const parts = partsOf(before);
      expect(boardTree(out)).toEqual(tree(["g", parts.map(({ element }) => own(element))]));
      expect(photoTree(out)).toEqual([]);
      expect(nodeOf(out, "g")).toMatchObject({ name: "The frame", visible: true, locked: false, opacity: 100 });
      // A camera's logo there is found again, on each photo.
      expect([nodeOf(out, "own-logo").source.kind, nodeOf(out, "own-logo").pixels ?? null]).toEqual(["brand-logo", null]);
      for (const { element, place, bind = null } of parts) expect(nodeOf(out, own(element))).toMatchObject({ place, ...(bind ? { bind } : null) });
      expect(detachedIn(before, out)).toEqual(["g"]);
      // The margins, the background and the photo's style are the document's.
      expect({ ...boardOf(out), children: null }).toEqual({ ...boardOf(before), children: null });
      expect(photoOf(out)).toEqual(photoOf(before));
    }
  });

  it("attaches what is on the photo to it, the wash lowest, under what the user attached and in no group", () => {
    const { doc: flat, blobs } = opened({ template: "overlay-exif" });
    const mine = createTextLayer({ id: "mine", text: "Mine", anchor: { u: 0.5, v: 0.5 }, occlusion: null });
    const doc = sound(addAttached(flat, { layerId: "photo", node: mine }));
    const out = whole(doc, blobs);
    expect([photoTree(out), boardTree(out)]).toEqual([["own-scrim", "own-logo", "own-exif", "mine"], []]);
    expect(detachedIn(doc, out)).toEqual(["own-scrim", "own-logo", "own-exif"]);
    // Nothing finds a logo on the photo a picture: it has the one it was seen with.
    const seen = partsOf(doc).find(({ element }) => element === "logo");
    const { source, pixels } = nodeOf(out, "own-logo");
    expect([source.kind, blobs.get(pixels.sha1)]).toEqual(["brand-logo", seen.src]);
  });

  it("a logo on the photo dragged over the margin has the picture it has there, in that colour", () => {
    const env = envOf(EXIF.iPhone, { version: 1 });
    const { doc: flat, blobs } = opened({ template: "overlay-exif", exif: EXIF.iPhone });
    const wide = patchBoard(onFill(flat, "#ffffff"), { size: { ...boardOf(flat).size, pad: { top: 0.1, right: 0.1, bottom: 0.4, left: 0.1 } } });
    const doc = sound(setOverride(wide, "logo", { anchor: { u: 0.5, v: 1.2 } }));
    const [laid, seen] = [partsOf(doc, env), layOutColoured(doc, env).resolved.frame].map((parts) => parts.find(({ element }) => element === "logo"));
    expect(seen.src).not.toBe(laid.src);
    const out = whole(doc, blobs, env);
    isTheSame(doc, out, blobs, env);
    const { pixels, tint, autoColor } = nodeOf(out, "own-logo");
    expect([blobs.get(pixels.sha1), tint, autoColor]).toEqual([seen.src, seen.tint, false]);
  });

  it("one alone on the artboard is in no group", () => {
    const { doc: flat, blobs } = opened({ template: "bar-id" });
    const [first, ...rest] = partsOf(flat).map(({ element }) => element);
    const doc = sound(rest.reduce((out, key) => setHidden(out, key, true), flat));
    const out = whole(doc, blobs, FULL, { groupId: undefined });
    expect(boardTree(out)).toEqual([own(first)]);
    expect(detachedIn(doc, out)).toEqual([own(first)]);
    // None at all: the margins stay.
    const none = whole(sound(setHidden(doc, first, true)), blobs);
    expect([boardTree(none), boardOf(none).size]).toEqual([[], boardOf(doc).size]);
  });

  it("goes by what was changed of it: what is deleted, detached or without words is none", () => {
    const { doc: flat, blobs } = opened({ template: "bar-full" });
    const alone = detachElement(flat, "lens", { env: FULL, seen: layOutColoured(flat, FULL), id: "mine", blobs });
    const changed = [
      (doc) => setHidden(doc, "exif", true), (doc) => setOverride(doc, "model", { text: "" }),
    ].reduce((doc, change) => change(doc), alone);
    expect(boardTree(whole(sound(changed), blobs))).toEqual(["own-logo", "mine"]);

    const looks = sound(patchOverride(setOverride(setOverride(flat, "model", { fontSize: 0.05, rotation: 13, text: "Mine", place: MIDDLE }), "logo", { opacity: 40 }), "exif", { visible: false, locked: true }));
    const out = whole(looks, blobs);
    isTheSame(looks, out, blobs);
    expect(nodeOf(out, "own-model")).toMatchObject({ text: "Mine", rotation: 13, bind: null });
    expect(nodeOf(out, "own-exif")).toMatchObject({ visible: false, locked: true });
    expect(nodeOf(out, "own-lens")).toMatchObject({ visible: true, locked: false });
  });

  it.each([
    ["a line of the margin on the photo", "model", { place: MIDDLE }], ["a camera's logo in a chosen colour", "logo", { tint: { color: "#141414" } }],
    ["a shadow in a chosen colour", "model", { shadow: true, shadowColor: "#c8102e" }],
  ])("keeps the colours it is seen in, and leaves the others to the app: %s", (_name, key, change) => {
    const { doc: flat, blobs } = opened({ template: "bar-full" });
    const doc = sound(setOverride(onFill(flat, "#101010"), key, change));
    const out = whole(doc, blobs);
    isTheSame(doc, out, blobs);
    const given = childrenOf(out, "g").filter(({ autoColor }) => autoColor === false).map(({ id }) => id);
    expect(given).toEqual([own(key)]);
    // On another background the ones that are the app's to give go by that.
    const before = pictureOf(sound(onFill(doc, "#ffffff")), blobs, FULL);
    const after = pictureOf(sound(onFill(out, "#ffffff")), blobs, FULL);
    before.forEach(([id, look], i) => {
      if (id !== key) expect(differences(look, after[i][1], id)).toEqual([]);
    });
  });

  it("hidden or locked with the instance, each is", () => {
    for (const template of ["bar-full", "overlay-exif"]) {
      const { doc: flat, blobs } = opened({ template });
      const hidden = sound(setNodeFields(flat, "frame", { visible: false }));
      const out = whole(hidden, blobs);
      const nodes = [...photoOf(out).children, ...(childrenOf(out, "g") ?? [])];
      expect(nodes.length).toBeGreaterThan(2);
      expect(nodes.every(({ visible, locked }) => visible === false && !locked)).toBe(true);
      isTheSame(hidden, out, blobs);
      const locked = whole(sound(setNodeFields(flat, "frame", { locked: true })), blobs);
      expect([...photoOf(locked).children, ...(childrenOf(locked, "g") ?? [])].every((node) => node.locked && node.visible)).toBe(true);
    }
  });

  it("the artboard hugs the photo from then on", () => {
    const { doc: flat, blobs } = opened({ template: "bar-full" });
    const doc = sound(patchBoard(flat, { size: { ...boardOf(flat).size, target: "frame" } }));
    const out = whole(doc, blobs);
    expect(boardOf(out).size).toEqual({ ...boardOf(doc).size, target: "photo" });
    isTheSame(doc, out, blobs);
  });

  // A logo is as high as one of the user's own is there (layout.js withLogo), not as the template's.
  it("says another photo's data, and has that camera's logo, as the template did", () => {
    const { doc, blobs } = opened({ template: "bar-full" });
    const sony = { ...envOf(EXIF["Sony α7C II"]), version: 2 };
    const saysIn = (edit) => pictureOf(edit, blobs, sony).map(([id, look]) => [id, look.text ?? look.src]);
    expect(saysIn(whole(doc, blobs))).toEqual(saysIn(doc));
    expect(saysIn(doc).find(([id]) => id === "logo")[1]).toContain("sony");
  });

  it("is the document itself without a template, in a camera, and where nothing is laid out", () => {
    const bare = opened();
    expect(whole(bare.doc, bare.blobs)).toBe(bare.doc);
    const inCamera = opened({ template: "camera-screen" });
    expect(whole(inCamera.doc, inCamera.blobs)).toBe(inCamera.doc);
    const { doc, blobs } = opened({ template: "bar-full" });
    const fixed = patchBoard(doc, { size: { mode: "fixed", aspect: "1:1" } });
    expect(detachFrame(fixed, { env: FULL, seen: layOutColoured(fixed, FULL), idOf: own, blobs, groupId: "g" })).toBe(fixed);
  });

  it("takes ids of their own", () => {
    const { doc, blobs } = opened({ template: "bar-full", nodes: (at) => [at(text("mine"), 0.5, 0.5)] });
    for (const id of ["mine", "photo", "frame/x", ""]) {
      expect(() => whole(doc, blobs, FULL, { idOf: () => id })).toThrow(RangeError);
      expect(() => whole(doc, blobs, FULL, { groupId: id })).toThrow(RangeError);
    }
    expect(() => whole(doc, blobs, FULL, { idOf: () => "one" })).toThrow(RangeError);
    // Asked with those given already, the group's too.
    const asked = [];
    whole(doc, blobs, FULL, { idOf: (key, taken) => { asked.push([...taken]); return own(key); } });
    expect(asked.slice(0, 2)).toEqual([["g"], ["g", own(partsOf(doc)[0].element)]]);
  });
});
