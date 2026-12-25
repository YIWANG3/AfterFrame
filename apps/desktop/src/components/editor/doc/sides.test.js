import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createGroup, createShapeLayer, createTextLayer, deepFreeze, validateDoc } from "../../../../shared/editDocument.mjs";
import { affine, geometryFromLegacy } from "../../../../shared/editGeometry.mjs";
import { checkStoredDoc, storedDoc } from "../../../../shared/editRecipe.mjs";
import { drawablesOf } from "../render/drawables";
import { planDocument } from "../render/renderPlan";
import { createDefaultLayer, createStickerLayer } from "../textState";
import { logoImage, logoNeed } from "./bindings";
import { layOutColoured } from "./boardLayout";
import { boxAbout } from "./boxes";
import { addAttached, boardOf, patchBoard, photoOf, removeNode, setBoardChildren, setGeometry, setNodeFields, setOcclusion } from "./commands";
import { createCrossings } from "./crossings";
import { addPlaced, applyTemplate } from "./frameCommands";
import { resolveArtboard } from "./layout";
import { placedAt } from "./legacyLayers";
import { childrenOf, gathered, placeIn, withoutEmptyGroups } from "./nodeTree";
import { canConvert, convertNode, firstRefusal, placeOnBoard, placeOnPhoto, putConverted, waitsForEnv } from "./sides";
import { CANON, builtin, openBoard } from "./testing/boardEdit";
import { EXIF, envOf, measure, stubbedDocument } from "./testing/todaysFrame";
import { createTransition } from "./transition";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const S1 = { w: 6000, h: 4000 };
const R5 = EXIF["Canon R5"];
// A background made from the photo is dark, for the colours there to be the app's.
const FULL = Object.freeze({ ...envOf(R5), version: 1, marginLight: () => 0.1 });
// What there is while the photo is alone on the artboard: a text's width, as on the page.
const BARE = Object.freeze({ measure, version: "page-0" });
const MARGINS = { top: 0.2, right: 0.2, bottom: 0.4, left: 0.2 };
const WORDMARK = { variant: "wordmark", kind: null, strict: false, color: "#141414", scope: "brand" };

function contextOf(doc, blobs, { env = FULL, crossings = createCrossings() } = {}) {
  return { ...createTransition({ s1: S1, blobs, env: () => env }).contextOf(doc), env, crossings };
}

// A photo with margins, in a template or not, and `nodes(at)` on the artboard, `at(layer, x, y)`
// one with its middle at a fraction of it.
function opened({ template = null, fill = null, geometry = null, nodes = () => [], exif = R5 } = {}) {
  const { doc: bare, blobs } = openBoard({ s1: S1, exif });
  let doc = template ? applyTemplate(bare, builtin(template), { exif }) : patchBoard(bare, { size: { ...boardOf(bare).size, pad: MARGINS } });
  if (fill) doc = patchBoard(doc, { fill });
  if (geometry) doc = setGeometry(doc, geometryFromLegacy(geometry));
  const { size } = resolveArtboard(doc, FULL);
  const at = (layer, x, y) => placedAt(layer, { x: size.w * x, y: size.h * y }, size, { measure, blobs });
  for (const node of nodes(at)) doc = addPlaced(doc, node);
  expect(validateDoc(doc)).toEqual([]);
  return { doc: deepFreeze(doc), blobs, at };
}

const text = (id, more) => createDefaultLayer({ id, text: id, fontSize: 40, ...more });
const cat = (more) => createStickerLayer({ stickerPath: "data:cat", naturalWidth: 900, naturalHeight: 300, sourceLabel: "Cat" }, { id: "cat", scale: 0.2, ...more });
const mine = (more) => createStickerLayer({ stickerPath: "data:mine", naturalWidth: 300, naturalHeight: 100, sourceLabel: "Me" }, { id: "me", scale: 0.2, logoRef: { source: "personal", id: "k1", color: "#ff0000" }, ...more });
const camera = ({ src, naturalWidth, naturalHeight } = CANON, more) => createStickerLayer(
  { stickerPath: src, naturalWidth, naturalHeight, sourceLabel: "Canon" }, { id: "cam", scale: 0.2, logoRef: WORDMARK, ...more },
);

// One of each that goes: a text, words of the EXIF, a sticker, a logo of the user's and the
// camera's. On the photo's middle, and in the margin under it.
const EACH = (at) => [0.4, 0.93].flatMap((y, i) => [
  { ...at(text(`plain${i}`, { fillColor: "#202020", shadow: true, strokeWidth: 3, tracking: 0.1 }), 0.3, y), autoColor: true },
  at(text(`model${i}`, { tokenSource: { content: "{camera_model}" }, textCase: "upper", strokeWidth: 2 }), 0.4, y),
  { ...at(text(`shot${i}`, { tokenSource: { exif: { fields: ["focal", "iso"], separator: " · " } }, rotation: 12, fontSize: 30 }), 0.5, y), autoColor: true },
  at(cat({ id: `cat${i}`, rotation: -20, shadowX: 4, shadowBlur: 9 }), 0.6, y),
  at(mine({ id: `me${i}` }), 0.7, y),
  at(camera(CANON, { id: `cam${i}`, rotation: 5, opacity: 60 }), 0.8, y),
]);
const EACH_ID = [0, 1].flatMap((i) => ["plain", "model", "shot", "cat", "me", "cam"].map((name) => `${name}${i}`));

const idsOf = (nodes) => nodes.map(({ id }) => id);
const nodeOf = (doc, id) => placeIn(doc, id).node;

// Every document a command makes is sound, can be laid out, and nothing writes in it.
function sound(doc, env = FULL) {
  expect(validateDoc(doc, { forWrite: true })).toEqual([]);
  resolveArtboard(doc, env);
  return deepFreeze(doc);
}

/** `doc` with this one on the other side, where such a thing goes, or `to`. */
function across(doc, id, side, ctx, to = null) {
  const { node, depths } = convertNode(nodeOf(doc, id), side, ctx);
  const without = withoutEmptyGroups(removeNode(doc, id), doc);
  return sound(putConverted(without, node, to ?? (side === "photo" ? placeOnPhoto : placeOnBoard)(without), depths), ctx.env);
}

// It can be saved to be edited again, and a tool that writes the layers it read changes nothing.
function kept(doc, blobs) {
  const file = { kind: "asset", sha1: "c".repeat(40), ext: "png" };
  // The photo's own file, and which logo is the camera's, stay as they are.
  const keep = (ref) => ({ blob: file, "personal-logo": { ...ref, asset: file } })[ref.kind];
  const source = { assetId: "a", path: "/a.jpg", rendition: "original", fingerprint: null, orientation: 1 };
  expect(checkStoredDoc(storedDoc(doc, { sources: { s1: source }, keep }))).toBe(null);
  const t = createTransition({ s1: S1, blobs, env: () => FULL });
  expect(t.writeLayers(doc, t.layers(doc).map((layer) => ({ ...layer })))).toBe(doc);
}

// How each is drawn in the file, by its id.
function drawn(doc, blobs, env = FULL) {
  const plan = planDocument(doc, layOutColoured(doc, env), { kind: "export" }, { sources: { s1: { ...S1, downsampled: false } }, measure, blobs });
  return new Map(drawablesOf(plan, { blobs }).map(({ id, layer }) => [id, layer]));
}
// What the two are drawn otherwise. Of a picture's own size only its shape is.
function differences(a, b, path = "") {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a)) ? [] : [`${path}: ${a}, ${b}`];
  if (a && b && typeof a === "object" && typeof b === "object") return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((key) => differences(a[key], b[key], `${path}.${key}`));
  return (a ?? null) === (b ?? null) ? [] : [`${path}: ${a}, ${b}`];
}
const shapeOf = ({ naturalWidth, naturalHeight, ...layer }) => ({ ...layer, ...(naturalWidth ? { shape: naturalWidth / naturalHeight } : null) });

// ─────────────────────────────────────────────────────────────────────────────

describe.each([
  ["a photo with margins", {}],
  ["a template", { template: "bar-full" }],
  ["a background made from the photo", { template: "palette-45" }],
  ["a black background", { fill: { kind: "solid", color: "#101010" } }],
  ["a photo turned, mirrored and cropped", { geometry: { quarterTurns: 1, flipX: true, normalizedCrop: { x: 0.1, y: 0.2, width: 0.7, height: 0.5 } } }],
  ["a photo straightened", { template: "bar-id", geometry: { freeAngle: 4, normalizedCrop: { x: 0.2, y: 0.2, width: 0.6, height: 0.6 } } }],
])("on the other side, on %s", (_name, options) => {
  it("is drawn as it was: what was on the artboard, on the photo, and on the artboard again", () => {
    const { doc, blobs } = opened({ ...options, nodes: EACH });
    const before = drawn(doc, blobs);
    const compare = (out) => EACH_ID.flatMap((id) => differences(shapeOf(before.get(id)), shapeOf(drawn(out, blobs).get(id) ?? {}), id));

    let out = doc;
    for (const id of EACH_ID) {
      const ctx = contextOf(out, blobs);
      expect(canConvert(out, id, "photo", ctx)).toBe(null);
      out = across(out, id, "photo", ctx);
      expect(placeIn(out, id).side).toBe("photo");
      expect(nodeOf(out, id)).not.toHaveProperty("place");
    }
    expect(compare(out)).toEqual([]);
    kept(out, blobs);

    for (const id of EACH_ID) {
      const ctx = contextOf(out, blobs);
      expect(canConvert(out, id, "board", ctx)).toBe(null);
      out = across(out, id, "board", ctx, { parentId: boardOf(out).id, above: boardOf(out).children.at(-1).id });
      const node = nodeOf(out, id);
      expect(placeIn(out, id).side).toBe("board");
      for (const field of ["anchor", "occlusion", "scale"]) expect(node).not.toHaveProperty(field);
      if (node.type === "image") expect(node.children).toEqual([]);
    }
    expect(compare(out)).toEqual([]);
    kept(out, blobs);
  });
});

describe("on the photo", () => {
  it("has the colours it was seen in, for good", () => {
    const { doc, blobs } = opened({ fill: { kind: "solid", color: "#101010" }, nodes: EACH });
    const ctx = contextOf(doc, blobs);
    const { fillColor } = ctx.layout.colors.plain1;
    const out = across(doc, "plain1", "photo", ctx);
    expect(nodeOf(out, "plain1")).toMatchObject({ autoColor: false, fillColor });
    expect(fillColor).not.toBe(nodeOf(doc, "plain1").fillColor);
    // Over the photo it had its own.
    expect(nodeOf(across(doc, "plain0", "photo", ctx), "plain0")).toMatchObject({ autoColor: false, fillColor: "#202020" });
  });

  it("has the logo in the colour it was seen in", () => {
    const exif = EXIF["Sony α7C II"]; // Canon's is red on any background
    const env = { ...envOf(exif), version: 1 };
    const { doc, blobs } = opened({ exif, fill: { kind: "solid", color: "#101010" }, nodes: (at) => [at(camera(), 0.5, 0.93)] });
    const ctx = contextOf(doc, blobs, { env });
    const { src } = ctx.layout.colors.cam;
    expect(src).not.toBe(ctx.layout.logos.cam.src);
    const out = across(doc, "cam", "photo", ctx);
    expect(blobs.get(nodeOf(out, "cam").pixels.sha1)).toBe(src);
    expect(nodeOf(out, "cam").tint).toEqual({ color: "#ffffff" });
  });

  it("says the words it said, and is bound to the photo as before", () => {
    const { doc, blobs } = opened({ nodes: (at) => [at(text("t", { text: "NIKON Z 9", tokenSource: { content: "{camera_model}" } }), 0.4, 0.4)] });
    const out = across(doc, "t", "photo", contextOf(doc, blobs));
    expect(nodeOf(out, "t")).toMatchObject({ text: "Canon EOS R5", bind: { content: "{camera_model}", from: "driver", resolved: "Canon EOS R5" } });
  });

  it("is as far behind the subject as it was when it left, and in front where it was never on it", () => {
    const { doc, blobs } = opened({ nodes: (at) => [at(text("a"), 0.4, 0.4), at(text("b"), 0.5, 0.5), at(text("c"), 0.5, 0.6)] });
    const depths = { a: 0.4, b: null };
    const ctx = { ...contextOf(doc, blobs), crossings: { depthOf: (id) => depths[id] } };
    expect(convertNode(nodeOf(doc, "a"), "photo", ctx).depths).toEqual([["a", 0.4]]);
    expect(convertNode(nodeOf(doc, "a"), "photo", ctx).node.occlusion).toBe(null);
    const out = ["a", "b", "c"].reduce((now, id) => across(now, id, "photo", ctx), doc);
    expect(["a", "b", "c"].map((id) => nodeOf(out, id).occlusion?.z ?? null)).toEqual([0.4, null, null]);
    expect(photoOf(out).masks).toHaveLength(1);
    expect(photoOf(across(doc, "b", "photo", ctx)).masks).toEqual([]);
  });

  it("is where the layout has it, and as wide", () => {
    const { doc, blobs } = opened({ nodes: (at) => [at(cat(), 0.4, 0.4), at(text("t"), 0.3, 0.3)] });
    const ctx = contextOf(doc, blobs);
    const photo = ctx.layout.photo.box;
    const box = boxAbout({ x: photo.x + photo.w / 4, y: photo.y + photo.h / 2 }, { w: photo.w / 2, h: photo.w / 6 }, 30);
    const laidOut = { ...ctx, layout: { ...ctx.layout, boxes: { cat: box, t: box } } };
    const [node, words] = ["cat", "t"].map((id) => convertNode(nodeOf(doc, id), "photo", laidOut).node);
    expect(node.anchor).toEqual({ u: expect.closeTo(0.25, 12), v: expect.closeTo(0.5, 12) });
    expect(node.scale).toBeCloseTo(0.5, 12);
    expect(words).toMatchObject({ anchor: node.anchor, fontSize: expect.closeTo(nodeOf(doc, "t").fontSize / ctx.layout.photo.unit, 9), occlusion: null });
  });
});

describe("off the photo", () => {
  it("a text is where its words were, as they are read of this photo, and keeps its colour", () => {
    // Pasted from another photo's edit, with that one's words still in it.
    const { doc: bare, blobs } = opened({ fill: { kind: "solid", color: "#101010" } });
    const node = createTextLayer({
      id: "t", text: "NIKON Z 9", bind: { content: "{camera_model}", from: "driver", resolved: "NIKON Z 9" },
      fontSize: 40, fillColor: "#202020", autoColor: true, anchor: { u: 0.4, v: 0.5 }, occlusion: null,
    });
    const doc = deepFreeze(addAttached(bare, { layerId: "photo", node }));
    const [before] = [resolveArtboard(doc, FULL).boxes.t.quad].map(affine.bbox);
    const out = across(doc, "t", "board", contextOf(doc, blobs));
    expect(differences(affine.bbox(resolveArtboard(out, FULL).boxes.t.quad), before)).toEqual([]);
    expect(nodeOf(out, "t")).toMatchObject({ autoColor: false, fillColor: "#202020", place: { h: { edge: "left", d: expect.closeTo(before.x, 9) } } });
    // In a group too.
    const grouped = deepFreeze(gathered(doc, ["t"], createGroup({ id: "g" })));
    const ctx = contextOf(grouped, blobs);
    expect(ctx.layout.texts).toEqual({ t: "Canon EOS R5" });
    expect(nodeOf(across(grouped, "g", "board", ctx), "t").place).toEqual(nodeOf(out, "t").place);
  });

  // An agent's document can have one turned or cut by itself.
  it.each([
    ["turned by itself", { orient: { q: 1, flop: false } }], ["cropped", { crop: { cx: 0.5, cy: 0.5, w: 0.25, h: 1 } }],
    ["both", { orient: { q: 3, flop: false }, crop: { cx: 0.5, cy: 0.5, w: 1, h: 0.4 } }],
  ])("a picture %s is as large as it was, there and back", (_name, geometry) => {
    const { doc: bare, blobs } = opened({ nodes: (at) => [at(cat(), 0.5, 0.5)] });
    const doc = sound(setNodeFields(bare, "cat", { geometry: { ...nodeOf(bare, "cat").geometry, ...geometry } }));
    const before = resolveArtboard(doc, FULL).boxes.cat.quad;
    const onPhoto = across(doc, "cat", "photo", contextOf(doc, blobs));
    const back = across(onPhoto, "cat", "board", contextOf(onPhoto, blobs));
    for (const out of [onPhoto, back]) expect(differences(resolveArtboard(out, FULL).boxes.cat.quad, before)).toEqual([]);
    expect(nodeOf(back, "cat").height).toBeCloseTo(nodeOf(doc, "cat").height, 9);
  });
});

describe("a camera's logo off the photo", () => {
  it.each(Object.entries(EXIF))("is the artboard's own where it is this camera's, else the picture it was: %s", (_name, exif) => {
    const env = { ...envOf(exif), version: 1 };
    const { doc: bare, blobs } = opened({ exif });
    const t = createTransition({ s1: S1, blobs, env: () => env });
    const own = logoImage(logoNeed(WORDMARK, env, "s1"), env);
    for (const [picture, isOwn] of [[own, true], [CANON, false]]) {
      if (!picture) continue;
      const doc = deepFreeze(t.writeLayers(bare, [...t.layers(bare), camera(picture, { x: 0.3, y: 0.4, rotation: 13, opacity: 60 })]));
      const out = across(doc, "cam", "board", contextOf(doc, blobs, { env }));
      const node = nodeOf(out, "cam");
      expect(node.source.kind).toBe(isOwn ? "brand-logo" : "blob");
      expect([Object.hasOwn(node, "tint"), Object.hasOwn(node, "pixels")]).toEqual([isOwn, isOwn]);
      const [a, b] = [doc, out].map((at) => drawn(at, blobs, env).get("cam"));
      expect(differences({ ...a, logoRef: null }, { ...b, logoRef: null })).toEqual([]);
    }
  });

  // White on a white margin: one of the artboard's own would be given a dark one there.
  it("keeps the colour it has, and so do a copy of it and it on the photo again", () => {
    const env = { ...envOf(EXIF.iPhone), version: 1 };
    const { doc: bare, blobs } = opened({ exif: EXIF.iPhone, fill: { kind: "solid", color: "#ffffff" } });
    const t = createTransition({ s1: S1, blobs, env: () => env });
    const ref = { ...WORDMARK, color: "#ffffff" };
    const own = logoImage(logoNeed(ref, env, "s1"), env);
    const placed = (y) => deepFreeze(t.writeLayers(bare, [camera(own, { x: 0.3, y, logoRef: ref })]));
    for (const y of [0.98, 1.02, 1.1]) {
      const doc = placed(y);
      const out = across(doc, "cam", "board", contextOf(doc, blobs, { env }));
      expect(nodeOf(out, "cam")).toMatchObject({ source: { kind: "brand-logo" }, tint: { color: "#ffffff" }, autoColor: false });
      const back = across(out, "cam", "photo", contextOf(out, blobs, { env }));
      expect(nodeOf(back, "cam")).not.toHaveProperty("autoColor");
      const [before, ...after] = [doc, out, back].map((at) => drawn(at, blobs, env).get("cam"));
      for (const layer of after) expect(differences(layer, before)).toEqual([]);
      for (const at of [out, back]) kept(at, blobs);

      const [layer] = t.layers(out);
      expect(layer).not.toHaveProperty("autoColor");
      const pasted = t.writeLayers(out, [layer, { ...layer, id: "copy" }], null, { onBoard: ["copy"] });
      expect([validateDoc(pasted), drawn(pasted, blobs, env).get("copy").stickerPath]).toEqual([[], own.src]);
    }
    // Put on the artboard by the user, it goes by what is behind it, as ever.
    const { doc } = opened({ exif: EXIF.iPhone, fill: { kind: "solid", color: "#ffffff" }, nodes: (at) => [at(camera(own, { logoRef: ref }), 0.5, 0.95)] });
    expect(contextOf(doc, blobs, { env }).layout.colors.cam.tint).toEqual({ color: "#141414" });
  });

  const LEICA = { make: "Leica Camera AG", camera_model: "LEICA Q3" };
  const XIAOMI = { make: "Xiaomi", camera_model: "24031PN0DC" };
  const SYMBOL = { ...WORDMARK, variant: "symbol" };
  const attachedOn = (exif, picture, more) => {
    const env = { ...envOf(exif), version: 1 };
    const { doc: bare, blobs } = opened({ exif });
    const doc = createTransition({ s1: S1, blobs, env: () => env }).writeLayers(bare, [camera(picture, { x: 0.3, y: 0.4, ...more })]);
    return { env, blobs, doc: deepFreeze(doc) };
  };
  const markOf = (exif, ref) => logoImage(logoNeed(ref, envOf(exif), "s1"), envOf(exif));

  it("is told from another camera's of the same shape by its picture", () => {
    const [leica, xiaomi] = [LEICA, XIAOMI].map((exif) => markOf(exif, SYMBOL));
    expect([leica.naturalWidth, leica.naturalHeight]).toEqual([xiaomi.naturalWidth, xiaomi.naturalHeight]);
    for (const [picture, kind] of [[xiaomi, "brand-logo"], [leica, "blob"]]) {
      const { doc, env, blobs } = attachedOn(XIAOMI, picture, { logoRef: SYMBOL });
      const out = across(doc, "cam", "board", contextOf(doc, blobs, { env }));
      expect(nodeOf(out, "cam").source.kind).toBe(kind);
      expect(drawn(out, blobs, env).get("cam").stickerPath).toBe(picture.src);
    }
  });

  // A mark is drawn as large as the first who asks needs it (palette-45 has Sony's larger
  // than the logo menu gives it), and is the same mark.
  it("is this camera's drawn at another size too, where no other brand has one of its shape", () => {
    for (const [exif, ref, kind] of [[EXIF["Sony α7C II"], SYMBOL, "brand-logo"], [XIAOMI, SYMBOL, "blob"]]) {
      const { src, naturalWidth, naturalHeight } = markOf(exif, ref);
      const smaller = { src: `${src},smaller`, naturalWidth: Math.round(naturalWidth * 0.8), naturalHeight: Math.round(naturalHeight * 0.8) };
      const { doc, env, blobs } = attachedOn(exif, smaller, { logoRef: ref });
      expect(nodeOf(across(doc, "cam", "board", contextOf(doc, blobs, { env })), "cam").source.kind).toBe(kind);
    }
  });

  // Of an edit opened again there is the picture that was kept: nothing to hold against the camera's.
  it("of an edit opened again, is it where no other brand has one of its shape", () => {
    const asset = { kind: "asset", sha1: "d".repeat(40), ext: "png", path: "/edit-assets/dd/d.png" };
    for (const [exif, ref, kind] of [[R5, WORDMARK, "brand-logo"], [EXIF["Sony α7C II"], WORDMARK, "brand-logo"], [XIAOMI, SYMBOL, "asset"]]) {
      const { doc, env, blobs } = attachedOn(exif, markOf(exif, ref), { logoRef: ref });
      const again = sound(setNodeFields(doc, "cam", { pixels: asset }));
      expect(nodeOf(across(again, "cam", "board", contextOf(again, blobs, { env })), "cam").source.kind).toBe(kind);
    }
  });
});

describe("a group", () => {
  const nodes = (at) => [at(text("a"), 0.3, 0.3), at(cat(), 0.5, 0.5), at(text("b", { rotation: 30 }), 0.6, 0.4), at(text("c"), 0.5, 0.95)];
  const groupsOf = (doc) => {
    const inner = gathered(doc, ["cat", "b"], createGroup({ id: "g2", name: "Inner", opacity: 40, visible: false }));
    return deepFreeze(gathered(inner, ["a", "g2"], createGroup({ id: "g1", locked: true, opacity: 70 })));
  };

  it("goes with what is in it, and is itself as it was", () => {
    const { doc: flat, blobs } = opened({ nodes });
    const doc = sound(groupsOf(flat));
    const before = resolveArtboard(doc, FULL).boxes;
    const crossings = { depthOf: (id) => ({ cat: 0.3, b: 0.6 })[id] };
    const onPhoto = across(doc, "g1", "photo", { ...contextOf(doc, blobs), crossings });
    expect([childrenOf(onPhoto, "photo"), childrenOf(onPhoto, "g1"), childrenOf(onPhoto, "g2")].map(idsOf)).toEqual([["g1"], ["a", "g2"], ["cat", "b"]]);
    expect(["a", "cat", "b"].map((id) => nodeOf(onPhoto, id).occlusion?.z ?? null)).toEqual([null, 0.3, 0.6]);
    const back = across(onPhoto, "g1", "board", contextOf(onPhoto, blobs));
    expect(photoOf(back).masks).toEqual([]);
    for (const out of [onPhoto, back]) {
      for (const id of ["g1", "g2"]) expect({ ...nodeOf(out, id), children: null }).toEqual({ ...nodeOf(doc, id), children: null });
      const { boxes } = resolveArtboard(out, FULL);
      for (const id of ["g1", "g2", "a", "cat", "b"]) expect(differences(boxes[id].quad, before[id].quad, id)).toEqual([]);
    }
    // Pinned again to the edges it was nearest to.
    expect(differences(nodeOf(back, "a").place, nodeOf(doc, "a").place)).toEqual([]);
  });

  it("with nothing in it goes too", () => {
    const { doc, blobs } = opened();
    const empty = sound(setBoardChildren(doc, [...boardOf(doc).children, createGroup({ id: "g" })]));
    expect(canConvert(empty, "g", "photo", contextOf(empty, blobs))).toBe(null);
    expect(idsOf(childrenOf(across(empty, "g", "photo", contextOf(empty, blobs)), "photo"))).toEqual(["g"]);
  });
});

// With the photo alone on the artboard nothing is known of it, and a text's width is the page's.
describe("while nothing is laid out but the photo", () => {
  it("a text off the photo is pinned by its width", () => {
    const { doc: bare, blobs } = opened();
    const t = createTransition({ s1: S1, blobs, env: () => BARE });
    const doc = deepFreeze(t.writeLayers(bare, [text("a line of words", { id: "t", x: 0.25, y: 0.4 })]));
    const ctx = contextOf(doc, blobs, { env: BARE });
    const before = affine.bbox(resolveArtboard(doc, BARE).boxes.t.quad);
    const out = across(doc, "t", "board", ctx);
    const { boxes } = resolveArtboard(out, BARE);
    expect(differences(affine.bbox(boxes.t.quad), before)).toEqual([]);
    expect(nodeOf(out, "t").place.h).toEqual({ edge: "left", d: expect.closeTo(before.x, 9) });
    expect(before.w).toBeGreaterThan(0.1);
  });

  it("words pasted from another photo's edit are, attached, those they were seen as", () => {
    const { doc, blobs } = opened({ nodes: (at) => [at(text("t", { text: "NIKON Z 9", tokenSource: { content: "{camera_model}" } }), 0.4, 0.4)] });
    const out = across(doc, "t", "photo", contextOf(doc, blobs));
    for (const env of [FULL, BARE]) {
      expect(createTransition({ s1: S1, blobs, env: () => env }).layers(out).map((layer) => layer.text)).toEqual(["Canon EOS R5"]);
    }
  });

  it("a camera's logo waits for the photo's EXIF, and is the camera's with it", () => {
    const own = logoImage(logoNeed(WORDMARK, FULL, "s1"), FULL);
    const { doc: placed, blobs } = opened({ nodes: (at) => [at(camera(own), 0.4, 0.4), at(mine(), 0.5, 0.5), at(text("t"), 0.5, 0.5)] });
    expect(waitsForEnv(placed, ["cam"], contextOf(placed, blobs))).toBe(false);
    const alone = ["cam", "me", "t"].reduce((now, id) => across(now, id, "photo", contextOf(now, blobs)), placed);
    const doc = deepFreeze(gathered(alone, ["cam", "t"], createGroup({ id: "g" })));
    const ctx = contextOf(doc, blobs, { env: BARE });
    expect([["cam"], ["g"], ["me", "t"], ["me", "cam"], [], ["nothing", "photo", "artboard"]].map((ids) => waitsForEnv(doc, ids, ctx))).toEqual([true, true, false, true, false, false]);
    expect(nodeOf(across(doc, "g", "board", contextOf(doc, blobs)), "cam").source.kind).toBe("brand-logo");
    // Without it nothing tells it from another camera's.
    expect(nodeOf(across(doc, "g", "board", contextOf(doc, blobs, { env: BARE })), "cam").source.kind).toBe("blob");
  });

  // Its size is its picture's, which is another by now than the one it was put there with.
  it("a picture waits until its size is known, and is as large as it was", () => {
    const { doc: bare, blobs } = opened();
    const ink = { rawPath: "/ink.png", text: "hello" };
    const layers = [
      cat({ id: "star", stickerPath: "/star.png", naturalWidth: 100, naturalHeight: 100, x: 0.4, y: 0.4 }),
      createStickerLayer({ stickerPath: "data:ink", naturalWidth: 100, naturalHeight: 100 }, { id: "ink", scale: 0.2, x: 0.6, y: 0.4, handwriting: ink }),
      { ...mine(), x: 0.5, y: 0.5 },
    ];
    const doc = deepFreeze(createTransition({ s1: S1, blobs, env: () => BARE }).writeLayers(bare, layers));
    const alone = contextOf(doc, blobs, { env: BARE });
    const known = { ...FULL, pictureSize: ({ path }) => (path === "/star.png" ? { w: 300, h: 600 } : null) };
    expect(["star", "ink", "me"].map((id) => waitsForEnv(doc, [id], alone))).toEqual([true, false, false]);
    expect(waitsForEnv(gathered(doc, ["star", "ink"], createGroup({ id: "g" })), ["g"], alone)).toBe(true);
    const ctx = { ...alone, env: known };
    expect(waitsForEnv(doc, ["star", "ink"], ctx)).toBe(false);

    const before = resolveArtboard(doc, known).boxes;
    const out = ["star", "ink"].reduce((now, id) => across(now, id, "board", { ...contextOf(now, blobs, { env: BARE }), env: known }), doc);
    const { boxes } = resolveArtboard(out, known);
    for (const id of ["star", "ink"]) expect(differences(boxes[id].quad, before[id].quad, id)).toEqual([]);
  });
});

describe("where it goes", () => {
  it("on the photo, over all that is on it", () => {
    const { doc, blobs } = opened({ nodes: (at) => [at(text("a"), 0.4, 0.4), at(text("b"), 0.5, 0.5)] });
    expect(placeOnPhoto(doc)).toEqual({ parentId: "photo", above: null });
    const one = across(doc, "b", "photo", contextOf(doc, blobs));
    expect(placeOnPhoto(one)).toEqual({ parentId: "photo", above: "b" });
    expect(idsOf(childrenOf(across(one, "a", "photo", contextOf(one, blobs)), "photo"))).toEqual(["b", "a"]);
  });

  // `H` is hidden. Those under a template's instance, and those over it.
  it.each([
    ["nothing", null, [], []], ["two", null, [], ["A", "B"]], ["a template", "bar-full", [], []], ["one over it", "bar-full", [], ["A"]],
    ["one under it, one over", "bar-full", ["A"], ["B"]], ["two under it", "bar-full", ["A", "B"], []],
    ["a hidden one under it", "bar-full", ["H"], ["B"]], ["a hidden one and one under it", "bar-full", ["H", "A"], ["B"]],
    ["one and a hidden one under it", "bar-full", ["A", "H"], ["B"]], ["a hidden one and one", null, [], ["H", "A"]],
    ["a hidden one alone", null, [], ["H"]], ["a hidden one over it", "bar-full", [], ["H"]], ["a hidden one and one over it", "bar-full", [], ["H", "A"]],
  ])("on the artboard, where a drag puts what it takes off the photo: %s", (_name, template, under, over) => {
    const { doc: bare, blobs, at } = opened({ template });
    const put = (id) => ({ ...at(text(id, { fontSize: 12 }), 0.5, 0.97), visible: id !== "H" });
    const [photo, ...rest] = boardOf(bare).children;
    const t = createTransition({ s1: S1, blobs, env: () => FULL });
    const base = setBoardChildren(bare, [photo, ...under.map(put), ...rest, ...over.map(put)]);
    const doc = deepFreeze(t.writeLayers(base, [...t.layers(base), text("M1", { fontSize: 12, x: 0.5, y: 0.3 }), text("M2", { fontSize: 12, x: 0.5, y: 0.4 })]));
    for (const moved of [["M1"], ["M1", "M2"]]) {
      const drag = createTransition({ s1: S1, blobs, env: () => FULL });
      const dragged = drag.writeLayers(doc, drag.layers(doc).map((layer) => (moved.includes(layer.id) ? { ...layer, y: 1.045 } : layer)), doc);
      const ctx = contextOf(doc, blobs);
      const made = moved.map((id) => convertNode(nodeOf(doc, id), "board", ctx).node);
      const without = moved.reduce(removeNode, doc);
      // All of them out, then one over the other.
      const first = placeOnBoard(without);
      const out = made.reduce((now, node, i) => putConverted(now, node, i ? { ...first, above: made[i - 1].id } : first), without);
      expect(idsOf(boardOf(sound(out)).children)).toEqual(idsOf(boardOf(dragged).children));
      expect(moved.every((id) => idsOf(boardOf(dragged).children).includes(id))).toBe(true);
    }
  });

  it("on the artboard a group is there where something in it is shown", () => {
    const { doc } = opened({ nodes: (at) => [at(text("A"), 0.5, 0.9), at(text("B"), 0.5, 0.9), at(text("C"), 0.5, 0.9)] });
    const inGroup = gathered(doc, ["B"], createGroup({ id: "g" }));
    expect(placeOnBoard(setNodeFields(inGroup, "A", { visible: false }))).toEqual({ parentId: "artboard", above: "A" });
    for (const hidden of ["B", "g"]) {
      const out = setNodeFields(setNodeFields(inGroup, "A", { visible: false }), hidden, { visible: false });
      expect(placeOnBoard(out)).toEqual({ parentId: "artboard", above: "g" });
    }
  });
});

describe("putConverted", () => {
  const nodes = (at) => [at(text("a"), 0.3, 0.3), at(text("b"), 0.5, 0.5), at(text("c"), 0.5, 0.6)];

  it("puts it right over what it is given, in a group too, or under all else", () => {
    const { doc: flat, blobs } = opened({ nodes });
    const ctx = contextOf(flat, blobs);
    const onPhoto = ["a", "b"].reduce((now, id) => across(now, id, "photo", ctx), flat);
    const doc = deepFreeze(gathered(onPhoto, ["b"], createGroup({ id: "g" })));
    const orderIn = (to, parentId) => idsOf(childrenOf(across(doc, "c", "photo", contextOf(doc, blobs), to), parentId));
    expect(orderIn({ parentId: "g", above: "b" }, "g")).toEqual(["b", "c"]);
    expect(orderIn({ parentId: "g", above: null }, "g")).toEqual(["c", "b"]);
    expect(orderIn({ parentId: "photo", above: "a" }, "photo")).toEqual(["a", "c", "g"]);
    // Under all else on the artboard is over the photo.
    for (const above of [null, "photo"]) {
      expect(idsOf(boardOf(across(doc, "a", "board", contextOf(doc, blobs), { parentId: "artboard", above })).children)).toEqual(["photo", "a", "c"]);
    }
  });

  it("not where there is no such place, nor what is there still", () => {
    const { doc, blobs } = opened({ nodes });
    const { node } = convertNode(nodeOf(doc, "a"), "photo", contextOf(doc, blobs));
    expect(() => putConverted(doc, node, placeOnPhoto(doc))).toThrow(RangeError);
    expect(() => putConverted(doc, createGroup({ id: "g", children: [node] }), placeOnPhoto(doc))).toThrow(RangeError);
    const without = removeNode(doc, "a");
    for (const to of [{ parentId: "b", above: null }, { parentId: "nothing", above: null }, { parentId: "photo", above: "b" }]) {
      expect(() => putConverted(without, node, to)).toThrow(RangeError);
    }
  });

  it("keeps the softness that was set, and the mask only while something is behind", () => {
    const { doc: flat, blobs } = opened({ nodes });
    const doc = deepFreeze(setOcclusion(across(flat, "a", "photo", contextOf(flat, blobs)), "a", 0.4));
    expect(photoOf(across(doc, "a", "board", contextOf(doc, blobs))).masks).toEqual([]);
    expect(photoOf(across(doc, "b", "photo", contextOf(doc, blobs))).masks).toEqual(photoOf(doc).masks);
  });
});

describe("whether it can go", () => {
  it("says why not", () => {
    const wash = createShapeLayer({ id: "w", mode: "solid", color: "#000000", gradient: null, edge: "bottom", coverage: 1 });
    const { doc: flat, blobs } = opened({ template: "bar-full", nodes: (at) => [at(text("a"), 0.3, 0.3), at(text("b"), 0.5, 0.5), at(camera(), 0.5, 0.5)] });
    const doc = deepFreeze(addAttached(across(flat, "b", "photo", contextOf(flat, blobs)), { layerId: "photo", node: wash }));
    const ctx = contextOf(doc, blobs);
    const to = (side, at = doc, by = ctx) => (id) => canConvert(at, id, side, by);
    expect(["a", "cam", "b", "w", "photo", "artboard", "frame", "frame/model", "nothing"].map(to("photo"))).toEqual([null, null, "there", "wash", "main", "main", "instance", "element", "none"]);
    expect(["a", "cam", "b", "w", "photo", "artboard", "frame", "frame/model", "nothing"].map(to("board"))).toEqual(["there", "there", null, "wash", "main", "main", "instance", "element", "none"]);

    // Of a group, what there is against anything in it.
    const inGroup = deepFreeze(gathered(gathered(doc, ["b", "w"], createGroup({ id: "g" })), ["a", "cam"], createGroup({ id: "h" })));
    expect(["g", "h"].map(to("board", inGroup, contextOf(inGroup, blobs)))).toEqual(["wash", "there"]);
    // The camera has no logo, or its picture is not there yet; one nothing is known of is as it is stored.
    for (const env of [{ ...FULL, logoImage: () => null }, { ...FULL, exif: { s1: { make: "Acme Optics", camera_model: "Acme One" } } }]) {
      expect(["cam", "h", "a"].map(to("photo", inGroup, contextOf(inGroup, blobs, { env })))).toEqual(["noPicture", "noPicture", null]);
    }
    expect(to("photo", inGroup, contextOf(inGroup, blobs, { env: BARE }))("cam")).toBe(null);

    // On the photo a picture has nothing on it: one with something there cannot go.
    const on = createTextLayer({ id: "on", text: "on it", anchor: { u: 0.5, v: 0.5 } });
    const above = opened({ nodes: (at) => [at(text("a"), 0.3, 0.3), { ...at(cat(), 0.5, 0.5), children: [on] }] });
    const withIt = deepFreeze(gathered(above.doc, ["a", "cat"], createGroup({ id: "h" })));
    const inIt = contextOf(withIt, above.blobs);
    expect([["cat", "h", "a"].map(to("photo", withIt, inIt)), ["cat", "h"].map(to("board", withIt, inIt))]).toEqual([["none", "none", null], ["there", "there"]]);

    const inCamera = opened({ template: "camera-screen" });
    expect(canConvert(inCamera.doc, "frame", "photo", contextOf(inCamera.doc, inCamera.blobs))).toBe("camera");
  });

  it("of several reasons there is one to say", () => {
    expect(firstRefusal(["there", null, "wash", "noPicture"])).toBe("wash");
    expect(firstRefusal([null, "noGroup", "main", "instance"])).toBe("main");
    expect([firstRefusal([null, null]), firstRefusal([])]).toEqual([null, null]);
  });
});
