import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createGroup, createImageLayer, createInstance, createTextLayer, validateDoc } from "../../../../shared/editDocument.mjs";
import { affine, stableHash } from "../../../../shared/editGeometry.mjs";
import { FRAME_TEMPLATES } from "../frameTemplates";
import { bgUsesPhoto } from "../render/frameBackdrop";
import { marginLightOn } from "../render/sampleBase";
import { logoImage, logoNeed } from "./bindings";
import { componentFromBuiltin, componentFromUserTemplate, componentId } from "./components";
import { keepColors, withColors } from "./frameColors";
import { fillOfBg } from "./frameCommands";
import { lostLogosOf } from "./boardLayers";
import { resolveArtboard } from "./layout";
import { PHOTO_ID, photoDoc } from "./photoDoc";
import { logoRefOfPicture } from "./pictures";
import { seenLeaves } from "./seenNodes";
import {
  EXIF, SHAPES, changeLayers, differences, envOf, measure, s1Of, savedTemplate, stubbedDocument, todaysBuiltin, todaysFrameColors,
} from "./testing/todaysFrame";
import { userTemplateFromArtboard } from "./userTemplate";
import { hasFill } from "../textState";

// A canvas that is drawn on a picture knows how light that is where it is taken from:
// `light(x, y)` of the picture, in fractions of it.
const samplingDocument = () => {
  const measuring = stubbedDocument();
  return {
    createElement(tag) {
      const ctx = measuring.createElement(tag).getContext();
      let light = 0;
      return {
        getContext: () => Object.assign(ctx, {
          drawImage: (source, x, y, w, h) => { light = source.light((x + w / 2) / source.width, (y + h / 2) / source.height); },
          getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(Math.round(light * 255)) }),
        }),
      };
    },
  };
};
beforeAll(() => { vi.stubGlobal("document", samplingDocument()); });
afterAll(() => vi.unstubAllGlobals());

const CANON = EXIF["Canon R5"];
const IPHONE = EXIF.iPhone; // whose logo has no colour of its own
const PALETTE = { top: "#e8e0d0", bottom: "#202428" };
// Dark at the bottom and lighter to the top and the left.
const pictureOf = ({ width, height }) => ({ width, height, light: (x, y) => 0.9 - 0.75 * y - 0.1 * x });

// ── In a document ────────────────────────────────────────────────────────────

const envWith = (exif, view, luminance, more) => envOf(exif, {
  sampleBase: () => luminance,
  marginLight: (box, at) => marginLightOn({ content: pictureOf(view), palette: () => PALETTE }, box, at),
  ...more,
});

function framed(tpl, { s1 = s1Of([3, 2]), canvas, instance = {}, children = [], component = componentFromBuiltin(tpl) }) {
  const cid = componentId(component.def);
  return photoDoc({
    s1,
    photo: {},
    artboard: {
      fill: fillOfBg(canvas.bg),
      children: [createInstance({ id: "frame", component: cid, slots: { photo: PHOTO_ID }, params: canvas.mockup ? { mockup: canvas.mockup } : {}, ...instance }), ...children],
    },
    size: { pad: canvas.pad, aspect: canvas.aspect ?? null, target: canvas.mockup ? "frame" : PHOTO_ID },
    components: { [cid]: component },
  });
}

const colorsOfParts = (parts) => Object.fromEntries(parts.filter(({ type }) => type !== "shape").map(({ element, type, fillColor, shadow, shadowColor, tint, src }) => [
  element, type === "text" ? { fillColor, shadow, shadowColor } : { color: tint?.color ?? null, src },
]));

// ── Today ────────────────────────────────────────────────────────────────────

const colorsOfLayers = (layers) => Object.fromEntries(layers.filter(({ type }) => type !== "overlay").map(({ presetKey, type, fillColor, shadow, shadowColor, logoRef, stickerPath }) => [
  presetKey, type === "text" ? { fillColor, shadow, shadowColor } : { color: logoRef.color, src: stickerPath },
]));

// The editor's own colours of today (its adaptFrameColors).
async function adapted(layers, canvas, { view, env }) {
  const changes = await todaysFrameColors(layers, canvas, {
    view, layoutPlain: () => pictureOf(view), palette: () => PALETTE, brandLogoFor: async (ref) => logoImage(logoNeed(ref, env, "s1"), env),
  });
  return changes ? changeLayers(layers, changes) : layers;
}

// ── Backgrounds ──────────────────────────────────────────────────────────────

const FLAT = {
  white: { mode: "solid", color: "#ffffff" },
  cream: { mode: "solid", color: "#e9e4d8" },
  grey: { mode: "solid", color: "#787878" },
  black: { mode: "solid", color: "#000000" },
  dusk: { mode: "gradient", gradient: { from: "#101010", to: "#404040", angle: 180 } },
  dawn: { mode: "gradient", gradient: { angle: 90, stops: [{ pos: 0, color: "#ffffff" }, { pos: 0.5, color: "#eeeeee" }, { pos: 1, color: "#cccccc" }] } },
};
const DERIVED = { palette: { mode: "palette" }, blur: { mode: "blur", blur: 40 } };
const PAD = { top: 0.05, right: 0.05, bottom: 0.3, left: 0.05 };
const CANVASES = { own: {}, "1:1": { aspect: "1:1" }, margins: { pad: PAD }, "margins, 9:16": { pad: PAD, aspect: "9:16" } };

// Every colour of a template that is put on, and then of its document, on a background.
async function compare(tpl, { view, env, luminance, bg, exif = CANON, laidOutOn = tpl.canvas.bg, canvas: more }) {
  const given = { ...tpl, canvas: { ...tpl.canvas, ...more, bg: laidOutOn } };
  const { canvas: { layoutPad: _pad, scrim: _scrim, ...canvas }, layers } = todaysBuiltin(given, { view, base: view, exif, luminance });
  const on = { ...canvas, bg };
  const doc = framed(tpl, { s1: { w: view.width, h: view.height }, canvas: on });
  const layout = withColors(doc, resolveArtboard(doc, env), env);
  return { ours: colorsOfParts(layout.resolved.frame), theirs: colorsOfLayers(await adapted(layers, on, { view, env })) };
}

const isOverlay = (tpl) => tpl.family === "overlay";
const isOnItsOwn = (tpl) => bgUsesPhoto(tpl.canvas.bg);
const named = (templates) => templates.map((tpl) => [tpl.id, tpl]);

async function differencesOn(tpl, backgrounds, options = {}) {
  const wrong = [];
  for (const [shape, exif, luminance] of [["3:2", CANON, 0.1], ["2:3", IPHONE, 0.9], ["1:1", IPHONE, 0.1]]) {
    const s1 = s1Of(SHAPES[shape]);
    const view = { width: s1.w, height: s1.h, crop: null };
    const env = envWith(exif, view, luminance);
    for (const [size, canvas] of Object.entries(CANVASES)) {
      for (const [name, bg] of Object.entries(backgrounds)) {
        const { ours, theirs } = await compare(tpl, { view, env, exif, luminance, canvas, bg, ...(options.anew ? { laidOutOn: bg } : null) });
        wrong.push(...differences(ours, theirs).map((difference) => `${shape}, ${size}, ${name}: ${difference}`));
      }
    }
  }
  return wrong;
}

describe.each(named(FRAME_TEMPLATES.filter((tpl) => !isOverlay(tpl) && !isOnItsOwn(tpl))))("the colours it has today: %s", (_id, tpl) => {
  it("on every background", async () => {
    expect(await differencesOn(tpl, { own: tpl.canvas.bg, ...FLAT, ...DERIVED })).toEqual([]);
  });
  it("laid out on a flat one", async () => {
    expect(await differencesOn(tpl, FLAT, { anew: true })).toEqual([]);
  });
});

describe.each(named(FRAME_TEMPLATES.filter(isOverlay)))("the colours it has today, over the photo and where a flat margin is under it: %s", (_id, tpl) => {
  it("on every flat background", async () => {
    expect(await differencesOn(tpl, FLAT, { anew: true })).toEqual([]);
  });
});

// Where a colour is not the one it has today, and what it is instead.
describe("the colours that are others than today's", () => {
  const view = { width: 3e8, height: 2e8, crop: null };
  const cases = (tpl, backgrounds, options) => Promise.all([0.1, 0.9].flatMap((luminance) => Object.entries(backgrounds).map(async ([name, bg]) => {
    const env = envWith(CANON, view, luminance);
    return { name, luminance, ...(await compare(tpl, { view, env, luminance, bg, ...options(bg) })) };
  })));
  const textsIn = (colors) => Object.fromEntries(Object.entries(colors).filter(([, { fillColor }]) => fillColor));
  const logosIn = (colors) => Object.fromEntries(Object.entries(colors).filter(([, { src }]) => src));
  const bySample = (luminance) => (luminance < 0.55
    ? { fillColor: "#ffffff", shadow: true, shadowColor: "#000000" }
    : { fillColor: "#141414", shadow: true, shadowColor: "#ffffff" });

  // Today they are looked at a second time, as if they were in a margin not made from it.
  it.each([
    ...named(FRAME_TEMPLATES.filter(isOnItsOwn)),
    ...named(FRAME_TEMPLATES.filter(isOverlay)),
  ])("over the photo's pixels on a background made from it, by those alone: %s", async (_id, tpl) => {
    for (const { luminance, ours, theirs } of await cases(tpl, DERIVED, (bg) => ({ laidOutOn: bg, canvas: { pad: PAD } }))) {
      for (const text of Object.values(textsIn(ours))) expect(text).toEqual(bySample(luminance));
      expect(logosIn(ours)).toEqual(logosIn(theirs));
    }
  });

  it("so on the photo's colours, dark below, a line over a light photo is the dark one that was sampled", async () => {
    const tpl = FRAME_TEMPLATES.find(({ id }) => id === "palette-card");
    const env = envWith(CANON, view, 0.9);
    const { ours, theirs } = await compare(tpl, { view, env, luminance: 0.9, bg: DERIVED.palette });
    expect([ours.model.fillColor, theirs.model.fillColor]).toEqual(["#141414", "#f4f4f4"]);
  });

  it.each(named(FRAME_TEMPLATES.filter(isOnItsOwn)))("of a template on the photo's colours on a flat background: by the template's, with its shadow: %s", async (_id, tpl) => {
    for (const { name, ours, theirs } of await cases(tpl, FLAT, () => ({}))) {
      const light = ["white", "cream", "dawn"].includes(name);
      const reads = name === "black" || name === "dusk";
      for (const { fillColor, ...shadow } of Object.values(textsIn(ours))) {
        if (reads) expect(fillColor, name).toBe("#f4f4f4");
        if (light) expect(fillColor, name).toBe("#1a1a1a");
        expect(shadow, name).toEqual({ shadow: true, shadowColor: light ? "#ffffff" : "#000000" });
      }
      expect(logosIn(ours)).toEqual(logosIn(theirs));
    }
    // Laid out on it today, it has none.
    for (const { theirs } of await cases(tpl, FLAT, (bg) => ({ laidOutOn: bg }))) {
      for (const { shadow } of Object.values(textsIn(theirs))) expect(shadow).toBe(false);
    }
  });

  // Today, when the ratio or the camera is changed on it, it is black or white with a shadow.
  it("of a template for a flat background on one made from the photo: as it was before it is laid out on it", async () => {
    for (const { luminance, ours, theirs } of await cases(FRAME_TEMPLATES.find(({ id }) => id === "bar-id"), DERIVED, (bg) => ({ laidOutOn: bg }))) {
      for (const { shadow } of Object.values(textsIn(ours))) expect(shadow).toBe(false);
      for (const { shadow } of Object.values(textsIn(theirs))) expect(shadow).toBe(true);
      expect(Object.keys(textsIn(ours)), luminance).not.toEqual([]);
    }
  });

  it("back on a background they read on, the template's own: today they stay what they were turned to", async () => {
    const tpl = FRAME_TEMPLATES.find(({ id }) => id === "bar-full");
    const env = envWith(CANON, view, 0.5);
    const { canvas: { layoutPad: _pad, ...canvas }, layers } = todaysBuiltin(tpl, { view, base: view, exif: CANON });
    const there = (bg, now) => adapted(now, { ...canvas, bg }, { view, env });
    const first = await there(FLAT.white, layers);
    const back = await there(FLAT.white, await there(FLAT.black, first));
    expect(colorsOfLayers(back)).not.toEqual(colorsOfLayers(first));
    const doc = framed(tpl, { canvas: { ...canvas, bg: FLAT.white } });
    const ours = colorsOfParts(withColors(doc, resolveArtboard(doc, env), env).resolved.frame);
    expect(differences(ours, colorsOfLayers(first))).toEqual([]);
  });
});

// ── The rules, one by one ────────────────────────────────────────────────────

const VIEW = { width: 3e8, height: 2e8, crop: null };
const template = (id) => FRAME_TEMPLATES.find((tpl) => tpl.id === id);
const pin = (h, v) => ({ h, v, of: "parent" });
const UNDER = pin({ edge: "center", d: 0 }, { edge: "bottom", d: 0.05 }); // in the bar
const OVER = pin({ edge: "center", d: 0 }, { edge: "top", d: 0.5 }); // on the photo
const own = (patch) => createTextLayer({ id: "mine", text: "Mine", fontSize: 30, fillColor: "#1a1a1a", autoColor: true, place: UNDER, ...patch });
const ownLogo = (patch) => createImageLayer({
  id: "logo", source: { kind: "brand-logo", logoRef: { variant: "wordmark", kind: null, strict: false }, bind: "driver" }, natural: { w: 300, h: 100 }, height: 0.05, place: UNDER, ...patch,
});

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) Object.values(Object.freeze(value)).forEach(deepFreeze);
  return value;
}

// The layout of a template (the bar's, with its margins, if not said) on a background, with colours.
function colored(id, { bg = FLAT.white, exif = CANON, env: more, luminance = 0.1, canvas: given, change = (doc) => doc, ...rest } = {}) {
  const tpl = typeof id === "string" ? template(id) : id;
  const canvas = tpl.elements ? todaysBuiltin(tpl, { view: VIEW, base: VIEW, exif }).canvas : tpl.canvas;
  const env = envWith(exif, VIEW, luminance, more);
  const doc = deepFreeze(change(framed(tpl, { canvas: { ...canvas, bg, ...given }, ...rest })));
  const plain = resolveArtboard(doc, env);
  const layout = withColors(doc, plain, env);
  const parts = Object.fromEntries((layout.resolved.frame ?? []).map((part) => [part.element, part]));
  return { doc, env, plain, layout, parts, colors: layout.colors };
}
const lostOf = ({ layout, env }) => lostLogosOf(layout, env.logoError);
const isOnPhoto = ({ layout: { boxes, photo: { box } } }, id) => {
  const [x, y] = affine.apply(boxes[id].matrix, [0.5, 0.5]);
  return x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h;
};

const KINDS = [
  ["none", null, 1],
  ...Object.entries({ white: 1, cream: 0.9, grey: 0.47, black: 0, dusk: 0.16, dawn: 0.93 }).map(([name, light]) => [name, FLAT[name], light]),
  ...Object.entries(DERIVED).flatMap(([name, bg]) => [0.1, 0.9].map((light) => [name, bg, light])),
];
describe.each(KINDS)("on a background, %s %o, as light as %d", (_name, bg, light) => {
  const dark = light < 0.55;
  const env = { marginLight: () => light };
  const at = (id, options) => colored(id, { bg, exif: IPHONE, env, canvas: { pad: { ...PAD, bottom: 0.4 } }, ...options });
  const ink = dark ? "#f4f4f4" : "#1a1a1a";
  const plate = dark ? { color: "#ffffff" } : undefined;

  it.each([["in the margin", UNDER], ["on the photo", OVER]])("%s", (where, place) => {
    const onPhoto = place === OVER;
    const builtin = at("bar-id", { instance: { overrides: { model: { place }, logo: { place } } }, children: [own({ place }), ownLogo({ place })] });
    for (const id of ["frame/model", "frame/logo", "mine", "logo"]) expect(isOnPhoto(builtin, id), id).toBe(onPhoto);
    expect([builtin.parts.model.fillColor, builtin.parts.logo.tint]).toEqual([ink, plate]);
    expect(builtin.colors).toEqual(onPhoto || !dark ? {} : { mine: { fillColor: ink }, logo: { tint: plate, src: expect.stringContaining("#ffffff") } });

    const overlay = at("overlay-exif", { instance: { overrides: { exif: { place } } } });
    expect(isOnPhoto(overlay, "frame/exif")).toBe(onPhoto);
    const asSampled = onPhoto || dark || bgUsesPhoto(bg);
    expect(overlay.parts.exif).toMatchObject(asSampled ? { fillColor: "#ffffff", shadowColor: "#000000" } : { fillColor: "#1a1a1a", shadowColor: "#ffffff" });

    const user = savedTemplate();
    const key = `l${user.layers.findIndex(({ type, fillColor }) => type !== "overlay" && fillColor === "#333333")}`;
    const users = at(user, { component: componentFromUserTemplate(user), instance: { overrides: { [key]: { place } } } });
    expect(users.parts[key].fillColor).toBe(onPhoto || !dark ? "#333333" : ink);
  });
});

describe("a built-in template's", () => {
  it("line in a margin goes by the background, also where it was dragged onto the photo", () => {
    for (const place of [null, OVER]) {
      const at = (bg) => colored("bar-id", { bg, exif: IPHONE, instance: { overrides: place ? { model: { place }, logo: { place } } : {} } });
      const [white, black] = [at(FLAT.white), at(FLAT.black)];
      expect(isOnPhoto(black, "frame/model")).toBe(!!place);
      expect([white.parts.model.fillColor, black.parts.model.fillColor]).toEqual(["#1a1a1a", "#f4f4f4"]);
      expect([white.parts.logo.tint, black.parts.logo.tint]).toEqual([undefined, { color: "#ffffff" }]);
      expect(black.parts.logo.src).toContain("#ffffff");
    }
    // And by the photo's colours there, where the background is made of them.
    for (const [id, place] of [["frame/model", null], ["frame/model", OVER]]) {
      const asked = [];
      const marginLight = (box, at) => { asked.push([box, at]); return 0.1; };
      const { parts, plain, doc } = colored("bar-id", { bg: DERIVED.palette, env: { marginLight }, instance: { overrides: place ? { model: { place } } : {} } });
      expect(parts.model).toMatchObject({ fillColor: "#f4f4f4", shadow: false });
      expect(asked.length).toBe(Object.keys(parts).length);
      const [x, y] = affine.apply(plain.boxes[id].matrix, [0.5, 0.5]);
      const middles = asked.map(([box]) => [box.x + box.w / 2, box.y + box.h / 2]);
      expect(middles).toContainEqual([expect.closeTo(x, 9), expect.closeTo(y, 9)]);
      for (const [, at] of asked) expect(at).toEqual({ fill: doc.artboards[0].fill, layout: plain });
    }
  });

  it.each([["overlay-exif", { aspect: "1:1" }], ["overlay-exif", { pad: { ...PAD, bottom: 0.4 } }], ["overlay-stack", { pad: { ...PAD, bottom: 0.4 } }]])("line over the photo is as sampled on it, and goes by a flat margin where that is under it: %s, %o", (id, canvas) => {
    const options = { canvas };
    for (const luminance of [0.1, 0.9]) {
      const sampled = luminance < 0.55 ? ["#ffffff", "#000000"] : ["#141414", "#ffffff"];
      const texts = (more) => {
        const made = colored(id, { luminance, ...more });
        return Object.values(made.parts).filter(({ type }) => type === "text").map((part) => [isOnPhoto(made, part.id), part.fillColor, part.shadowColor, part.shadow]);
      };
      for (const [onPhoto, ...is] of texts({})) expect([onPhoto, ...is]).toEqual([true, ...sampled, true]);
      const onWhite = texts(options);
      expect(onWhite.some(([onPhoto]) => !onPhoto)).toBe(true);
      for (const [onPhoto, ...is] of onWhite) {
        const under = luminance < 0.55 ? ["#1a1a1a", "#ffffff"] : sampled;
        expect(is).toEqual([...(onPhoto ? sampled : under), true]);
      }
      for (const [onPhoto, ...is] of texts({ ...options, bg: FLAT.black })) {
        const under = luminance < 0.55 ? sampled : ["#f4f4f4", "#000000"];
        expect(is).toEqual([...(onPhoto ? sampled : under), true]);
      }
      for (const [, ...is] of texts({ ...options, bg: DERIVED.blur })) expect(is).toEqual([...sampled, true]);
    }
  });

  it("text and logo that the user coloured stay so", () => {
    const kept = (overrides, bg = FLAT.black, id = "bar-id") => colored(id, { bg, instance: { overrides } }).parts;
    expect(kept({ model: { fillColor: "#1a1a1a" }, logo: { tint: { color: "#141414" } } })).toMatchObject({ model: { fillColor: "#1a1a1a" }, logo: { tint: { color: "#141414" } } });
    expect(kept({ model: { autoColor: false } }).model.fillColor).toBe("#1a1a1a");
    // Anything else of theirs, and it is still the app's to colour.
    expect(kept({ model: { text: "Mine", fontSize: 40 } }).model).toMatchObject({ text: "Mine", fillColor: "#f4f4f4" });
    // A shadow of their own: with its colour.
    expect(kept({ model: { shadow: true } }).model).toMatchObject({ fillColor: "#f4f4f4", shadow: true, shadowColor: "#000000" });
    expect(kept({ model: { shadow: true } }, FLAT.white).model).toMatchObject({ fillColor: "#1a1a1a", shadow: true, shadowColor: "#000000" });
    expect(kept({ model: { shadowColor: "#400000" } }, FLAT.white, "palette-card").model).toMatchObject({ fillColor: "#1a1a1a", shadow: true, shadowColor: "#400000" });
    // Another logo for theirs is one of the camera's still, or not.
    const other = { source: { kind: "brand-logo", logoRef: { variant: "wordmark", kind: null, strict: false, scope: "brand" }, bind: "driver" } };
    expect(kept({ logo: other }).logo).toMatchObject({ ...other, tint: { color: "#ffffff" } });
    const mine = { source: { kind: "personal-logo", key: "me" } };
    expect(kept({ logo: mine }).logo.tint).toBeUndefined();
  });

  it("logo is as it was while there is no picture of it in the other colour", () => {
    const logoImage = (need) => (need.color === "#ffffff" ? null : { src: "data:dark", naturalWidth: 300, naturalHeight: 100 });
    const { plain, layout, env, parts } = colored("bar-id", { bg: FLAT.black, exif: IPHONE, env: { logoImage } });
    expect(parts.logo).toBe(plain.resolved.frame.find(({ element }) => element === "logo"));
    expect(parts.logo.src).toBe("data:dark");
    expect(layout.resolved.frame).not.toBe(plain.resolved.frame); // the texts are theirs already
    expect(lostOf({ layout, env })).toEqual([]);
  });

  // Dark on black it would be on the file, and nothing said.
  it("logo stays as it was where the picture of it in the other colour cannot be had, and is told of", () => {
    const env = {
      logoImage: (need) => (need.color === "#ffffff" ? null : { src: "data:dark", naturalWidth: 300, naturalHeight: 100 }),
      logoError: (need) => (need.color === "#ffffff" ? new Error("unread") : null),
    };
    const black = colored("bar-id", { bg: FLAT.black, exif: IPHONE, env });
    expect(black.parts.logo.src).toBe("data:dark");
    expect(lostOf(black)).toEqual(["frame/logo"]);
    const hidden = colored("bar-id", { bg: FLAT.black, exif: IPHONE, env, instance: { overrides: { logo: { visible: false } } } });
    expect(lostOf(hidden)).toEqual([]);
    // On white it is dark, as the template has it.
    expect(lostOf(colored("bar-id", { bg: FLAT.white, exif: IPHONE, env }))).toEqual([]);
    // One the user put there the same: it is told of only where it does not read as it is stored.
    const placed = (bg, patch) => colored("bar-id", { bg, exif: IPHONE, env, instance: { hidden: ["logo"] }, children: [ownLogo({ tint: { color: "#141414" }, ...patch })] });
    const of = (made) => [made.colors, lostOf(made)];
    expect(of(placed(FLAT.black))).toEqual([{}, ["logo"]]);
    expect(lostOf(placed(FLAT.white))).toEqual([]);
    expect(lostOf(placed(FLAT.black, { visible: false }))).toEqual([]);
    // White as it is stored, which can't be had: there is the dark one that is given it on white.
    const white = { tint: { color: "#ffffff" } };
    expect(of(placed(FLAT.black, white))).toEqual([{}, ["logo"]]);
    expect(of(placed(FLAT.white, white))).toMatchObject([{ logo: { src: "data:dark" } }, []]);
  });

  it("logo a template of the user's has in a colour they chose is told of by the one it is to have here", () => {
    // Until one of a chosen colour comes, and where it can't, the last one there was is drawn (useLayoutEnv).
    const was = { naturalWidth: 300, naturalHeight: 100 };
    const lostIn = (bg, failed, src) => {
      const tpl = savedTemplate();
      const env = { logoImage: () => ({ ...was, src }), logoError: (need) => (need.color === failed ? new Error("unread") : null) };
      return lostOf(colored(tpl, { bg, component: componentFromUserTemplate(tpl), exif: IPHONE, env }));
    };
    expect(lostIn(FLAT.black, "#ffffff", "data:dark")).toContain("frame/l4");
    expect(lostIn(FLAT.black, "#141414", "data:white")).not.toContain("frame/l4");
  });
});

describe("a template of the user's", () => {
  it("has its colours on the photo, and goes by the background off it", () => {
    const tpl = savedTemplate();
    const texts = ({ parts }) => Object.entries(parts).filter(([, { type }]) => type === "text");
    const component = componentFromUserTemplate(tpl);
    const at = (bg, instance) => colored(tpl, { bg, component, instance });
    const [white, black] = [at(FLAT.white), at(FLAT.black)];
    expect(texts(white).length).toBeGreaterThan(0);
    const stored = Object.fromEntries(texts(white).map(([key]) => [key, white.plain.resolved.frame.find(({ element }) => element === key).fillColor]));
    for (const [key, { fillColor }] of texts(white)) expect([isOnPhoto(white, `frame/${key}`), fillColor]).toEqual([false, stored[key] === "#333333" ? "#333333" : "#1a1a1a"]);
    for (const [, { fillColor }] of texts(black)) expect(["#f4f4f4", "#ffffff"]).toContain(fillColor);
    const [[first]] = texts(white);
    const onPhoto = at(FLAT.black, { overrides: { [first]: { place: OVER } } });
    expect(isOnPhoto(onPhoto, `frame/${first}`)).toBe(true);
    expect(onPhoto.parts[first].fillColor).toBe(stored[first]);
    const given = at(FLAT.black, { overrides: { [first]: { fillColor: "#101010" } } });
    expect(given.parts[first].fillColor).toBe("#101010");
    const logos = Object.values(black.parts).filter(({ source }) => source?.kind === "brand-logo");
    expect(logos.map(({ tint }) => tint?.color)).toContain("#ffffff");
    expect(Object.values(black.parts).find(({ source }) => source?.kind === "personal-logo").tint).toEqual({ color: "#ffffff" });
  });
});

describe("a hollow text", () => {
  // Ghost's fill was the colour "transparent", which read as black: on a dark margin the letters
  // were given a light one, and filled.
  it("of a template saved before there was a switch stays hollow on a dark background, its colour one that reads there", () => {
    const saved = savedTemplate();
    const ghost = (layer) => ({ ...layer, fillColor: "transparent", strokeEnabled: true, strokeColor: "#ffffff" });
    const tpl = { ...saved, layers: saved.layers.map((layer) => (layer.type === "text" ? ghost(layer) : layer)) };
    const component = componentFromUserTemplate(tpl);
    for (const bg of [FLAT.white, FLAT.black]) {
      const texts = Object.values(colored(tpl, { bg, component }).parts).filter(({ type }) => type === "text");
      expect(texts.length).toBeGreaterThan(0);
      for (const text of texts) expect(hasFill(text)).toBe(false);
      if (bg === FLAT.black) for (const { fillColor } of texts) expect(["#f4f4f4", "#ffffff"]).toContain(fillColor);
    }
  });

  it("of one's own, of the colour \"transparent\", is given none; one turned off is given one, and stays off", () => {
    const colorsOf = (children) => colored("bar-id", { bg: FLAT.black, children }).colors;
    expect(colorsOf([own({ fillColor: "transparent" })])).toEqual({});
    expect(colorsOf([own({ fillEnabled: false })])).toEqual({ mine: { fillColor: "#f4f4f4" } });
  });
});

describe("what is one's own", () => {
  it("goes by the background off the photo if it is said to, and is as stored on it", () => {
    const colorsOf = (children, bg = FLAT.black) => colored("bar-id", { bg, children }).colors;
    expect(colorsOf([own()])).toEqual({ mine: { fillColor: "#f4f4f4" } });
    expect(colorsOf([own({ shadow: true })])).toEqual({ mine: { fillColor: "#f4f4f4", shadowColor: "#000000" } });
    expect(colorsOf([own({ place: OVER })])).toEqual({});
    expect(colorsOf([own({ autoColor: false })])).toEqual({});
    expect(colorsOf([own({ fillColor: "#eeeeee" })])).toEqual({});
    expect(colorsOf([own()], FLAT.white)).toEqual({});
    expect(colorsOf([own(), own({ id: "other", fillColor: "#808080" })], DERIVED.palette)).toEqual({ mine: { fillColor: "#f4f4f4" }, other: { fillColor: "#b8b8b8" } });
    const { place: _place, ...attached } = own();
    const onPhoto = colored("bar-id", { bg: FLAT.black, change: (doc) => {
      const [{ children: [photo] }] = doc.artboards;
      photo.children.push({ ...attached, anchor: { u: 0.5, v: 1.1 }, occlusion: null });
      return doc;
    } });
    expect(isOnPhoto(onPhoto, "mine")).toBe(false);
    expect(onPhoto.colors).toEqual({});
  });

  it("a camera's logo does, in the photo's it is of", () => {
    const { colors } = colored("bar-id", { bg: FLAT.black, exif: IPHONE, children: [ownLogo(), ownLogo({ id: "gold", tint: { color: "#b08d57" } }), ownLogo({ id: "on", place: OVER })] });
    expect(colors).toEqual({ logo: { tint: { color: "#ffffff" }, src: expect.stringMatching(/^data:logo,apple:.*#ffffff/) } });
    const mine = createImageLayer({ ...ownLogo(), source: { kind: "personal-logo", key: "me" }, tint: { color: "#141414" } });
    expect(colored("bar-id", { bg: FLAT.black, children: [mine] }).colors).toEqual({});
    const another = colored("bar-id", {
      bg: FLAT.black, env: { exif: { s1: CANON, s2: EXIF["Sony α7C II"] } },
      children: [createImageLayer({ id: "second", source: { kind: "source", sid: "s2" }, width: 0.2, place: OVER }), ownLogo({ source: { ...ownLogo().source, bind: "second" } })],
      change: (doc) => { doc.sources.s2 = { ...doc.sources.s1 }; return doc; },
    });
    expect(another.colors.logo.src).toMatch(/^data:logo,sony:/);
    expect(another.parts.logo.src).toMatch(/^data:logo,canon:/);
    // Of a camera that has none there is nothing to colour.
    expect(colored("bar-id", { bg: FLAT.black, env: { exif: { s1: { make: "Acme Optics" } } }, children: [ownLogo()] }).colors).toEqual({});
  });

  it("is judged by its box before it was turned", () => {
    const boxes = {};
    for (const rotation of [0, 30, 90]) {
      colored("bar-id", {
        bg: DERIVED.blur, children: [own({ rotation, place: pin({ edge: "center", d: 0 }, { edge: "center", d: 0.6 }) })], instance: { hidden: ["model", "lens", "exif", "logo"] },
        env: { marginLight: (box) => { boxes[rotation] = box; return null; } },
      });
    }
    expect(boxes[0].w).toBeGreaterThan(boxes[0].h);
    for (const box of Object.values(boxes)) {
      for (const [side, value] of Object.entries(box)) expect(value).toBeCloseTo(boxes[0][side], 9);
    }
  });

  it("is found in a group", () => {
    expect(colored("bar-id", { bg: FLAT.black, children: [createGroup({ id: "g", children: [own()] })] }).colors).toEqual({ mine: { fillColor: "#f4f4f4" } });
  });
});

describe("keepColors", () => {
  // The template's line, changed so, and its logo made nodes of one's own, at `place`.
  function made(bg, place, changed) {
    const { layout: seen, parts } = colored("bar-id", { bg, exif: IPHONE, instance: { overrides: { model: { place, ...changed }, logo: { place } } } });
    const instance = { detached: ["model", "logo"] };
    const { doc, env } = colored("bar-id", { bg, exif: IPHONE, instance, children: [own({ place, shadow: false, shadowColor: "#000000", ...changed }), ownLogo({ place })] });
    const out = deepFreeze(keepColors(doc, new Map([["frame/model", "mine"], ["frame/logo", "logo"]]), seen, env));
    expect(validateDoc(out)).toEqual([]);
    return { doc, out, parts, nodes: out.artboards[0].children.slice(2) };
  }

  it("leaves to the app what it goes on giving, and is the document itself then", () => {
    for (const [bg, place] of [[FLAT.white, UNDER], [FLAT.black, UNDER], [FLAT.white, OVER]]) {
      const { doc, out } = made(bg, place);
      expect(out).toBe(doc);
    }
  });

  it("gives a node the colour it was seen in where the app would not, for good", () => {
    const { nodes: [text, logo], doc } = made(FLAT.black, OVER);
    expect(text).toEqual({ ...doc.artboards[0].children[2], fillColor: "#f4f4f4", autoColor: false });
    expect(logo).toEqual({ ...doc.artboards[0].children[3], tint: { color: "#ffffff" }, autoColor: false });
  });

  it("and where the app would give it another", () => {
    const { nodes: [text], parts, doc, out } = made(FLAT.black, UNDER, { shadow: true, shadowColor: "#c8102e" });
    expect(text).toMatchObject({ fillColor: "#f4f4f4", shadowColor: "#c8102e", autoColor: false });
    expect(parts.model).toMatchObject({ fillColor: "#f4f4f4", shadowColor: "#c8102e" });
    expect(out.artboards[0].children[3]).toBe(doc.artboards[0].children[3]);
  });
});

describe("the colours", () => {
  it("are none where a background made from the photo has not been looked at", () => {
    for (const env of [{ marginLight: undefined }, { marginLight: () => null }]) {
      const { plain, layout, colors } = colored("bar-id", { bg: DERIVED.blur, env, children: [own(), ownLogo()] });
      expect(colors).toEqual({});
      expect(layout.resolved.frame).toBe(plain.resolved.frame);
    }
  });

  it("are in no document, and the layout is otherwise the very one", () => {
    const { doc, plain, layout } = colored("bar-id", { bg: FLAT.black, children: [own(), ownLogo()] });
    expect(validateDoc(doc, { forWrite: true })).toEqual([]);
    const { resolved, colors: _colors, ...rest } = layout;
    for (const [field, value] of Object.entries(rest)) expect(value, field).toBe(plain[field]);
    for (const [i, part] of resolved.frame.entries()) {
      const { fillColor: _fill, shadowColor: _shadow, tint: _tint, src: _src, ...same } = part;
      expect(plain.resolved.frame[i]).toMatchObject(same);
    }
    const white = colored("bar-id", { bg: FLAT.white, children: [own()], instance: { hidden: ["lens"] } }); // a grey that does not read on it
    expect(white.layout.resolved).toEqual(white.plain.resolved);
    expect(white.layout.resolved.frame).toBe(white.plain.resolved.frame);
  });

  it("are the layers' of today's editor, and are saved in a template", () => {
    const { doc, layout, parts, plain } = colored("bar-id", { bg: FLAT.black, children: [own(), ownLogo()] });
    const nodes = seenLeaves(doc, layout);
    const inkOf = ({ fillColor, tint }) => fillColor ?? tint?.color;
    const shown = Object.fromEntries(nodes.map((node) => [node.element ?? node.id, inkOf(node)]));
    expect(shown).toMatchObject({ model: "#f4f4f4", logo: "#ffffff", mine: "#f4f4f4" });
    expect(nodes.find(({ element }) => element === "logo").src).toBe(parts.logo.src);
    expect(nodes.filter((node) => !node.element && node.type === "image" && logoRefOfPicture(node)).map(({ src }) => src)).toEqual([layout.colors.logo.src]);

    const options = { id: "user:9", name: "x", measure, exif: CANON };
    const saved = userTemplateFromArtboard(doc, layout, options).template;
    const savedColorOf = ({ fillColor, logoRef }) => fillColor ?? logoRef?.color;
    expect(saved.layers.map(savedColorOf).sort()).toEqual(nodes.filter(({ type }) => type !== "shape").map(inkOf).sort());
    expect(JSON.stringify(saved)).not.toContain("#1a1a1a");
    expect(JSON.stringify(userTemplateFromArtboard(doc, plain, options).template)).toContain("#1a1a1a");
    expect(stableHash(doc)).not.toContain("f4f4f4");
    expect(JSON.stringify(doc.artboards)).not.toContain("#f4f4f4");
  });

  it("are none on an artboard without a photo of its own, whatever is on it", () => {
    const fixed = colored("bar-id", {
      bg: FLAT.black, children: [own(), ownLogo()],
      change: (doc) => { doc.artboards[0].size = { mode: "fixed", aspect: "1:1" }; return doc; },
    });
    expect(fixed.colors).toEqual({});
    // A template that is not there, or that the app does not know.
    const unknown = colored("bar-id", {
      bg: FLAT.black, children: [own()],
      change: (doc) => { doc.components = {}; return doc; },
    });
    expect(unknown.layout.resolved).toEqual({ frame: [] });
    expect(unknown.colors).toEqual({ mine: { fillColor: "#f4f4f4" } });
  });

  // What is nothing in words, as a document may have it.
  const ODD = { toString: 1, valueOf: 1 };
  it.each([
    [null], [{ kind: "solid" }], [{ kind: "solid", color: ODD }], [{ kind: "gradient" }], [{ kind: "gradient", gradient: {} }],
    [{ kind: "gradient", gradient: { from: ODD, to: 5 } }], [{ kind: "gradient", gradient: { stops: "x" } }], [{ kind: "gradient", gradient: { stops: { length: 1 } } }],
    [{ kind: "gradient", gradient: { stops: [null, { color: ODD }] } }],
  ])("go by white where the background says none: %o", (fill) => {
    const { parts, colors } = colored("bar-id", { bg: FLAT.black, children: [own({ fillColor: "#ffffff" })], change: (doc) => { doc.artboards[0].fill = fill; return doc; } });
    expect(parts.model.fillColor).toBe("#1a1a1a");
    expect(colors).toEqual({ mine: { fillColor: "#1a1a1a" } });
  });

  it("are another for a text of no colour, which is drawn black", () => {
    expect(colored("bar-id", { bg: FLAT.black, children: [own({ fillColor: ODD })] }).colors).toEqual({ mine: { fillColor: "#f4f4f4" } });
  });
});
