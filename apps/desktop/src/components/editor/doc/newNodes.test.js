// What is made anew (newNodes.js): which look it has, where it goes and how large it is there,
// on a photo that is cut, turned and in margins.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { LAYER_SIZE_FIELDS, createGroup, createShapeLayer, createTextLayer, deepFreeze, validateDoc } from "../../../../shared/editDocument.mjs";
import { affine, geometryFromLegacy, makeFrames } from "../../../../shared/editGeometry.mjs";
import { drawOrder, planDocument } from "../render/renderPlan";
import { PICTURE_LOOK, PRESETS, TEXT_LOOK, WASH_LOOK } from "../textState";
import { createBlobStore } from "./blobStore";
import { addAttached, boardOf, featherOf, patchFeather, patchPhoto, photoOf, setBoardChildren, setNodeFields } from "./commands";
import { resolveArtboard } from "./layout";
import {
  anchoredAt, attachInMiddle, attachNode, attachedAt, contentPoint, freeId, newPicture, newText, newWash, placeNew, placedAt,
  seenAttached, sizedForPhoto,
} from "./newNodes";
import { sizeWays } from "./nodeSizes";
import { placeIn } from "./nodeTree";
import { photoDoc } from "./photoDoc";
import { inkFields, logoPicture, pictureRef } from "./pictures";
import { builtin } from "./testing/boardEdit";
import { ENV, S1, boardPoint, geometry, margins, onTurned, opened, placedOf } from "./testing/edit";
import { EXIF, envOf, measure, stubbedDocument } from "./testing/todaysFrame";
import { startGesture, transformed } from "./transformNodes";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const idsOf = (nodes) => nodes.map(({ id }) => id);
const onPhoto = (doc) => photoOf(doc).children;
const nodeOf = (doc, id) => placeIn(doc, id).node;
const sound = (doc) => expect(validateDoc(doc, { forWrite: true })).toEqual([]);
const text = (id, more) => newText({ text: id, ...more }, { id });
const cat = (id, more, blobs = createBlobStore()) => newPicture({ source: pictureRef("/cat.png", blobs), natural: { w: 300, h: 100 } }, more, { id });

// ── What it is ───────────────────────────────────────────────────────────────

describe("a new node", () => {
  it("has the look of a new one of its kind, but for what is given", () => {
    expect(newText({ text: "a", fontSize: 40 }, { id: "t" })).toEqual({ ...TEXT_LOOK, id: "t", type: "text", name: null, text: "a", bind: null, fontSize: 40 });
    expect(newPicture({ source: { kind: "file", path: "/a.png" }, natural: { w: 3, h: 2 }, name: "A" }, { scale: 0.1 }, { id: "p" }))
      .toEqual({ ...PICTURE_LOOK, id: "p", type: "image", name: "A", source: { kind: "file", path: "/a.png" }, natural: { w: 3, h: 2 }, scale: 0.1 });
    expect(newWash({}, { id: "w" })).toEqual(createShapeLayer({ ...WASH_LOOK, id: "w", name: "Overlay", rotation: 0 }));
    expect(newWash({ mode: "solid", opacity: 40 }, { id: "w", name: "Dusk" })).toMatchObject({ name: "Dusk", mode: "solid", opacity: 40, edge: WASH_LOOK.edge });
  });

  it("says what of the photo's data its words are of", () => {
    const said = { content: "{camera_model}", from: "driver", resolved: "R5" };
    for (const bind of [{ content: "{camera_model}" }, { from: "driver", resolved: "R6", content: "{camera_model}" }]) {
      // In this order: a recipe is compared by its text.
      expect(JSON.stringify(newText({ text: "R5", bind }, { id: "t" }).bind)).toBe(JSON.stringify(said));
    }
  });

  it("is a sound one wherever it is put", () => {
    const blobs = createBlobStore();
    const frames = makeFrames(geometryFromLegacy({ normalizedCrop: null }), { s1: S1 });
    const kinds = [
      () => text("n"), () => cat("n"),
      () => newPicture({ ...logoPicture({ source: "personal", id: "me", color: null }), pixels: pictureRef("data:me", blobs), natural: { w: 3, h: 1 } }, {}, { id: "n" }),
      () => newPicture(inkFields({ dataUrl: "data:ink", natural: { w: 3, h: 1 }, handwriting: { rawPath: "/raw.png", text: "a" } }, blobs), {}, { id: "n" }),
    ];
    const { doc } = opened().live;
    for (const make of kinds) {
      sound(attachNode(doc, attachedAt(make(), { x: 0.4, y: 0.6 }, frames)));
      sound(placeNew(doc, placedAt(make(), { x: 0.4, y: 0.6 }, { w: 1.5, h: 1.3 }, { width: 0.2, measure })));
    }
    sound(attachNode(doc, newWash({}, { id: "n" })));
  });
});

// ── On the photo ─────────────────────────────────────────────────────────────

describe("at a place on the photo", () => {
  const VIEWS = [
    ["as it is", {}],
    ["turned and mirrored", { quarterTurns: 1, flipX: true }],
    ["cut", { normalizedCrop: { x: 0.1, y: 0.2, width: 0.5, height: 0.6 } }],
    ["straightened", { quarterTurns: 3, freeAngle: 7, normalizedCrop: { x: 0.2, y: 0.25, width: 0.5, height: 0.4 } }],
  ];

  it.each(VIEWS)("is at that fraction of it, and as large against its width: %s", (_name, view) => {
    const frames = makeFrames(geometryFromLegacy({ quarterTurns: 0, normalizedCrop: null, ...view }), { s1: S1 });
    const { crop, s2, s3 } = frames;
    const at = { x: 0.31, y: 0.62 };
    const middle = [at.x * s2.w - (crop.cx - s3.w / 2), at.y * s2.h - (crop.cy - s3.h / 2)];
    expect(contentPoint(at, frames)).toEqual(middle.map((px) => expect.closeTo(px, 6)));
    const [t, p] = [attachedAt(text("t", { fontSize: 96 }), at, frames), attachedAt(cat("p", { scale: 0.2 }), at, frames)];
    for (const { anchor } of [t, p]) expect(frames.P("S1n", "S3")([anchor.u, anchor.v])).toEqual(middle.map((px) => expect.closeTo(px, 6)));
    expect((t.fontSize / 1920) * S1.w).toBeCloseTo((96 / 1920) * s2.w, 6);
    expect(p.scale * S1.w).toBeCloseTo(0.2 * s2.w, 6);
    expect([t.occlusion, p.occlusion]).toEqual([null, null]);
    // And read there, it is where it was put and as large.
    expect(seenAttached(t, frames)).toMatchObject({ x: expect.closeTo(0.31, 12), y: expect.closeTo(0.62, 12) });
    expect({ ...t, ...seenAttached(t, frames) }.fontSize).toBeCloseTo(96, 9);
    expect({ ...p, ...seenAttached(p, frames) }.scale).toBeCloseTo(0.2, 12);
  });

  it("is over all that is there, as far behind the subject as it says", () => {
    const { doc } = opened().live;
    const node = anchoredAt({ ...cat("p"), occlusion: { mask: "depth", invert: false, z: 0.4 } }, { u: 0.2, v: 0.3 });
    const out = attachNode(attachNode(doc, newWash({}, { id: "w" })), node);
    expect(idsOf(onPhoto(out))).toEqual(["w", "p"]);
    expect(onPhoto(out)[1]).toBe(node);
    expect(() => attachNode(out, node)).toThrow(RangeError);
  });
});

// A recipe is compared by its text: an edit saved before is the same one while its nodes say
// what they say in this order.
describe("has its fields in the order a saved edit has them", () => {
  const LOOK = {
    text: "fontFamily fontSize bold fontWeight italic underline strikethrough tracking lineHeight textCase align fillEnabled fillMode fillColor fillOpacity "
      + "gradientFrom gradientFromOpacity gradientTo gradientToOpacity gradientAngle opacity strokeEnabled strokeColor strokeWidth "
      + "bgMode bgColor bgOpacity bgPadTop bgPadRight bgPadBottom bgPadLeft shadow shadowX shadowY shadowBlur shadowColor shadowOpacity "
      + "glow glowColor glowBlur glowOpacity glowIntensity rotation preset name text bind",
    picture: "rotation opacity shadow shadowX shadowY shadowBlur shadowColor shadowOpacity outlineWidth outlineColor outlineOpacity "
      + "glow glowColor glowBlur glowOpacity glowIntensity name source",
  };
  const PICTURE = "sourceVersions geometry fit process adjustments masks style";
  const ink = () => inkFields(
    { dataUrl: "data:ink", natural: { w: 3, h: 1 }, handwriting: { rawPath: "/raw.png", text: "a", fill: { mode: "solid", color: "#203080" } } }, createBlobStore(),
  );
  const keysOf = (node) => Object.keys(node).join(" ");

  // On the photo, and on the artboard.
  it.each([
    ["a text", () => text("n", { bind: { content: "{camera_model}" } }), `id ${LOOK.text} anchor occlusion visible locked blend type autoColor`, `id ${LOOK.text} type place visible locked blend autoColor`],
    ["a picture", () => cat("n"), `id scale ${LOOK.picture} natural anchor occlusion visible locked blend type ${PICTURE}`, `id ${LOOK.picture} natural type place height visible locked blend ${PICTURE} children`],
    ["handwriting", () => newPicture(ink(), {}, { id: "n" }), `id scale ${LOOK.picture} pixels matte tint generation natural anchor occlusion visible locked blend type ${PICTURE}`,
      `id ${LOOK.picture} pixels matte tint generation natural type place height visible locked blend ${PICTURE} children`],
  ])("%s", (_what, make, onThePhoto, onTheBoard) => {
    const at = { x: 0.4, y: 0.6 };
    const frames = makeFrames(geometryFromLegacy({ normalizedCrop: null }), { s1: S1 });
    expect(keysOf(attachedAt(make(), at, frames))).toBe(onThePhoto);
    expect(keysOf(placedAt(make(), at, { w: 1.5, h: 1.3 }, { width: 0.2, measure }))).toBe(onTheBoard);
  });
});

describe("in the middle", () => {
  // The crop's: the margins, which are no part of the photo, are not the same all round.
  const cut = (view) => {
    const h = opened();
    margins(h, { left: 0.1, right: 0.3, bottom: 0.4 });
    geometry(h, geometryFromLegacy({ quarterTurns: 0, normalizedCrop: { x: 0.1, y: 0.2, width: 0.5, height: 0.6 }, ...view }));
    return h;
  };

  it.each([["upright", {}], ["turned", { quarterTurns: 1 }], ["straightened", { quarterTurns: 3, freeAngle: 7, normalizedCrop: { x: 0.25, y: 0.3, width: 0.4, height: 0.4 } }]])("is where the crop's middle is, its sizes those it is shown with: %s", (_name, view) => {
    const h = cut(view);
    const { doc } = h.live;
    const ctx = h.contextOf(doc);
    const { frames: { s3, P }, layout } = ctx;
    const out = attachInMiddle(attachInMiddle(doc, text("t", { fontSize: 96 }), ctx), cat("p", { scale: 0.2, shadowY: 10 }), ctx);
    sound(out);
    const [t, p] = onPhoto(out);
    for (const { anchor } of [t, p]) expect(P("S1n", "S3")([anchor.u, anchor.v])).toEqual([s3.w / 2, s3.h / 2].map((px) => expect.closeTo(px, 5)));
    // Of the artboard's width, in px of the photo.
    const wide = layout.size.w * Math.min(s3.w, s3.h);
    expect((t.fontSize / 1920) * S1.w).toBeCloseTo((96 / 1920) * wide, 6);
    expect(p.scale * S1.w).toBeCloseTo(0.2 * wide, 6);
    expect((p.shadowY / 1920) * S1.w).toBeCloseTo((10 / 1920) * wide, 6);
  });

  // Those of a new text and sticker of the insert bar's (state/useInsert.js), on a photo of
  // 1200 x 800, by their numbers.
  describe("a new one", () => {
    const PHOTO = { w: 1200, h: 800 };
    const LEFT_HALF = { cx: 0.25, cy: 0.5, w: 0.5, h: 1 };
    const RIGHT_HALF = { cx: 0.75, cy: 0.5, w: 0.5, h: 1 };
    // Put on a photo cut so: it, and where its middle is on the output and how large it is there.
    const added = (node, { crop, angle = 0, pad = null }) => {
      const h = opened({ s1: PHOTO });
      if (pad) margins(h, pad);
      if (crop) h.command((doc) => patchPhoto(doc, { geometry: { ...photoOf(doc).geometry, crop, angle, overflow: angle !== 0 } }));
      h.command((doc) => attachInMiddle(doc, node, h.contextOf(doc)));
      const { id } = node;
      const made = nodeOf(h.live.doc, id);
      const [x, y] = boardPoint(h, onTurned(h, id));
      const { shown } = sizeWays(h.contextOf(h.live.doc)).attached;
      return { node: made, at: onTurned(h, id), seen: { x, y, size: shown(made.scale ?? made.fontSize) } };
    };

    it("on the whole photo is in its middle, to the bit", () => {
      expect(added(text("t"), {}).node).toMatchObject({ anchor: { u: 0.5, v: 0.5 }, fontSize: 120, shadowBlur: 8, glowBlur: 24 });
    });

    it("in a crop is in the crop's middle, as large against it as on a whole photo", () => {
      const { node, seen } = added(text("t"), { crop: LEFT_HALF });
      expect(node.anchor).toEqual({ u: expect.closeTo(0.25, 9), v: expect.closeTo(0.5, 9) });
      expect(node.fontSize).toBeCloseTo(60, 9);
      expect(seen).toMatchObject({ x: expect.closeTo(0.5, 9), y: expect.closeTo(0.5, 9), size: expect.closeTo(120, 9) });
    });

    // Not in the output's: that of a 600 × 1100 one here, the photo its upper 800.
    it("with margins is in the middle of what the crop keeps", () => {
      const { node, seen } = added(text("t"), { crop: RIGHT_HALF, pad: { bottom: 0.5 } });
      expect(node.anchor).toEqual({ u: 0.75, v: 0.5 });
      expect(node.fontSize).toBeCloseTo(60, 9);
      expect(seen).toMatchObject({ x: expect.closeTo(0.5, 9), y: expect.closeTo(400 / 1100, 9), size: expect.closeTo(120, 9) });
    });

    it("with margins on the whole photo is in its middle, to the bit, as large on the output as without", () => {
      const { node, seen } = added(text("t"), { pad: { top: 0.1, right: 0.05, bottom: 0.3, left: 0.6 } });
      expect(node.anchor).toEqual({ u: 0.5, v: 0.5 });
      expect(seen.size).toBeCloseTo(120, 9);
    });

    it("with the same margins on both sides is in the output's middle too", () => {
      const { seen } = added(text("t"), { crop: { cx: 0.4, cy: 0.62, w: 0.5, h: 0.3 }, pad: { top: 0.2, right: 0.1, bottom: 0.2, left: 0.1 } });
      expect(seen).toMatchObject({ x: expect.closeTo(0.5, 9), y: expect.closeTo(0.5, 9) });
    });

    // The upright box of a straightened crop can reach past the photo.
    it("in a straightened crop is in its middle", () => {
      const crop = { cx: 0.5, cy: 0.45, w: 1.12, h: 0.28 };
      for (const pad of [null, { top: 0.2, right: 0, bottom: 0.5, left: 0.1 }]) {
        const { at, seen } = added(text("t"), { crop, angle: 12, pad });
        expect([at.x, at.y]).toEqual([expect.closeTo(0.5, 12), expect.closeTo(0.45, 12)]);
        const [width, height] = [1.12 * 1200, 0.28 * 800];
        const { top = 0, right = 0, bottom = 0, left = 0 } = pad ?? {};
        expect(seen).toMatchObject({
          x: expect.closeTo((left * height + width / 2) / (width + (left + right) * height), 9),
          y: expect.closeTo((top + 0.5) / (1 + top + bottom), 9),
        });
      }
    });

    // What the insert bar adds: a text of the look last used, which can be a preset's, and a sticker.
    it("of a look is there too, as a sticker is, as large as it says", () => {
      const preset = PRESETS.find(({ style }) => style.rotation);
      const looks = [text("t", { fontSize: 90, italic: true }), text("t", { ...preset.style, preset: preset.name }), cat("p")];
      for (const given of looks) {
        const { node, seen } = added(given, { crop: RIGHT_HALF, pad: { bottom: 0.5 } });
        expect(node.anchor).toEqual({ u: 0.75, v: 0.5 });
        expect(seen.size).toBeCloseTo(given.scale ?? given.fontSize, 9);
        // On half of the photo all its sizes are half as large, and nothing else of it is another.
        const sizes = Object.fromEntries([...LAYER_SIZE_FIELDS[given.type], "scale"].filter((field) => given[field])
          .map((field) => [field, expect.closeTo(given[field] / 2, 9)]));
        expect(node).toMatchObject({ ...given, ...sizes });
      }
    });
  });

  it("where the artboard is the photo, the sizes are as they are given", () => {
    const h = opened();
    const node = text("t", { fontSize: 96.3, glowBlur: undefined });
    expect(sizedForPhoto(node, h.contextOf(h.live.doc))).toBe(node);
  });
});

// ── The depth mask ───────────────────────────────────────────────────────────

describe("the depth mask, of what is put on the photo", () => {
  const masksOf = (doc) => photoOf(doc).masks;
  const BEHIND = { mask: "depth", invert: false, z: 0.4 };
  const DEPTH = { id: "depth", kind: "depth", v: 1, feather: 0.08, model: null };
  const at = (node, occlusion) => anchoredAt({ ...node, occlusion }, { u: 0.5, v: 0.5 });
  const start = () => opened().live.doc;

  it("is there while a layer is behind the subject", () => {
    const doc = start();
    for (const node of [at(text("a"), BEHIND), { ...newWash({}, { id: "w" }), occlusion: BEHIND }]) {
      const out = attachNode(doc, node);
      expect(masksOf(out)).toEqual([DEPTH]);
      expect(masksOf(attachNode(out, at(text("b"), { ...BEHIND, z: 0.2 })))).toBe(masksOf(out));
    }
    expect(masksOf(attachNode(doc, at(text("a"))))).toBe(masksOf(doc));
  });

  // Nothing hides what is on the artboard.
  it("is not there for a layer on the artboard, which is not behind anything", () => {
    const doc = start();
    const out = placeNew(doc, placedAt(text("f"), { x: 0.5, y: 0.5 }, { w: 1.5, h: 1 }, { measure }));
    expect(masksOf(out)).toEqual([]);
    expect(nodeOf(out, "f")).not.toHaveProperty("occlusion");
  });

  it("stays for a softness that was set", () => {
    const doc = patchFeather(start(), 0.3);
    expect(masksOf(attachNode(doc, at(text("a"))))).toBe(masksOf(doc));
    expect(masksOf(attachNode(doc, at(text("a"), BEHIND)))).toBe(masksOf(doc));
  });

  it("is let be by a write of nothing", () => {
    const doc = attachNode(start(), at(text("a")));
    expect(patchFeather(doc, featherOf(doc))).toBe(doc);
  });

  it("is one mask among others", () => {
    const other = { id: "brush", kind: "brush", v: 1 };
    const doc = deepFreeze(patchPhoto(start(), { masks: [other] }));
    expect(masksOf(attachNode(doc, at(text("a"), BEHIND)))).toEqual([other, DEPTH]);
    expect(masksOf(attachNode(doc, at(text("a"))))).toEqual([other]);
  });
});

// ── On the artboard ──────────────────────────────────────────────────────────

describe("on the artboard", () => {
  const env = envOf(EXIF["Canon R5"]);
  const docOf = (nodes) => photoDoc({ s1: { w: 3000, h: 2000 }, artboard: { children: nodes }, size: { pad: { bottom: 0.3 } } });
  const { size } = resolveArtboard(docOf([]), env); // 1.5 × 1.3 R
  const boxOf = (node, laidWith = env) => resolveArtboard(docOf([node]), laidWith).boxes[node.id];
  const bboxOf = (node, laidWith) => affine.bbox(boxOf(node, laidWith).quad);

  it.each([
    ["near the right and the bottom", { x: 1.3, y: 1.2 }, { h: "right", v: "bottom" }],
    ["near the left and the top", { x: 0.2, y: 0.1 }, { h: "left", v: "top" }],
  ])("is a text whose centre is where it is put, %s, pinned to the edges it is nearest", (_where, centre, edges) => {
    const node = placedAt(newText({ text: "f/8", fontSize: 40 }, { id: "mine" }), centre, size, { measure });
    expect(node).toMatchObject({ type: "text", id: "mine", text: "f/8", fontSize: 40, place: { h: { edge: edges.h }, v: { edge: edges.v } } });
    const [x, y] = affine.apply(boxOf(node).matrix, [0.5, 0.5]);
    expect([x, y].map((n) => n.toFixed(9))).toEqual([centre.x, centre.y].map((n) => n.toFixed(9)));
  });

  it("is a picture as wide as is asked in R, its pixels in the store", () => {
    const blobs = createBlobStore();
    const mine = { ...logoPicture({ source: "personal", id: "me", color: "#ffffff" }), pixels: pictureRef("data:image/png;base64,AA", blobs), natural: { w: 300, h: 100 } };
    const node = placedAt(newPicture(mine, {}, { id: "logo" }), { x: 1.2, y: 1.2 }, size, { width: 0.2, measure });
    expect(node).toMatchObject({ type: "image", source: { kind: "personal-logo", key: "me" }, tint: { color: "#ffffff" }, pixels: { kind: "blob" } });
    expect(blobs.get(node.pixels.sha1)).toBe("data:image/png;base64,AA");
    expect(node).not.toHaveProperty("scale");
    const { x, y, w, h } = bboxOf(node);
    expect([x + w / 2, y + h / 2, w, h].map((n) => n.toFixed(9))).toEqual([1.2, 1.2, 0.2, 0.2 / 3].map((n) => n.toFixed(9)));
  });

  // A library sticker's entry says 900 × 300 and its file, outline and all, is 924 × 324:
  // the layout lays it out in the file's shape, and it is put down that shape, as wide as
  // it was put down.
  describe("a picture of another shape than it says", () => {
    const decoded = { w: 924, h: 324 };
    const sticker = () => newPicture({ source: { kind: "file", path: "/library/cat.png" }, natural: { w: 900, h: 300 } }, {}, { id: "cat" });
    const shown = { ...env, pictureSize: (source) => (source.path === "/library/cat.png" ? decoded : null) };
    const widthOf = (node) => bboxOf(node, shown).w;

    it("is as wide as it was put down, in the picture's shape", () => {
      const node = placedAt(sticker(), { x: 0.5, y: 1.2 }, size, { width: 0.05, measure, pictureSize: shown.pictureSize });
      expect(node.height).toBeCloseTo((0.05 * 324) / 924, 12);
      expect(widthOf(node)).toBeCloseTo(0.05, 12);
    });

    it("without the picture's size, is the shape it says, as it was", () => {
      const node = placedAt(sticker(), { x: 0.5, y: 1.2 }, size, { width: 0.05, measure });
      expect(node.height).toBeCloseTo(0.05 / 3, 12);
      expect(widthOf(node)).toBeCloseTo((0.05 / 3) * (924 / 324), 12);
    });

    it("a logo is the logo's shape", () => {
      const asked = [];
      const mine = { ...logoPicture({ source: "personal", id: "me", color: null }), pixels: { kind: "file", path: "/logo.png" }, natural: { w: 300, h: 100 } };
      const node = placedAt(newPicture(mine, {}, { id: "logo" }), { x: 1.2, y: 1.2 }, size, { width: 0.2, measure, pictureSize: (source) => asked.push(source) && decoded });
      expect([node.height, asked]).toEqual([expect.closeTo(0.2 / 3, 12), []]);
    });

    const inkOf = (natural, words) => newPicture(inkFields({
      dataUrl: "data:image/png;base64,AAAA", natural, handwriting: { rawPath: "/gen/raw.png", text: words, fill: { mode: "solid", color: "#000000" } },
    }, createBlobStore()), {}, { id: "hw" });

    // Its picture's source is the file it was generated as (rawPath, 1024 × 1024 here), not
    // the cropped ink it is drawn of (600 × 180), which its `natural` is the size of: 0.2
    // wide, it is 0.2 × 180 / 600 = 0.06 high.
    it("handwriting is as wide as it was put down, in the shape of its ink", () => {
      const pictureSize = (source) => (source?.path === "/gen/raw.png" ? { w: 1024, h: 1024 } : null);
      const node = placedAt(inkOf({ w: 600, h: 180 }, "hi"), { x: 0.75, y: 1.2 }, size, { width: 0.2, measure, pictureSize });
      expect(node.source).toEqual({ kind: "file", path: "/gen/raw.png" });
      expect(node.natural).toEqual({ w: 600, h: 180 });
      expect(node.height).toBeCloseTo(0.06, 12);
      expect(bboxOf(node, { ...env, pictureSize }).w).toBeCloseTo(0.2, 12);
    });

    // Issue 615's M3: put down before that file is decoded (or with nothing else on the
    // artboard, when nothing says the size of any picture), and decoded after.
    it("handwriting is one box whether or not the file it was generated as is decoded, whenever it was put down", () => {
      const sizes = { none: undefined, "not yet": () => null, decoded: () => ({ w: 1536, h: 512 }) };
      const nodes = Object.values(sizes).map((pictureSize) => placedAt(inkOf({ w: 600, h: 600 }, "爱"), { x: 0.75, y: 1.2 }, size, { width: 0.08, measure, pictureSize }));
      for (const node of nodes) {
        expect(node).toEqual({ ...nodes[0], pixels: node.pixels });
        const boxes = Object.values(sizes).map((pictureSize) => boxOf(node, { ...env, pictureSize }));
        expect(boxes[1]).toEqual(boxes[0]);
        expect(boxes[2]).toEqual(boxes[0]);
        const { w, h } = affine.bbox(boxes[0].quad);
        expect([w, h]).toEqual([expect.closeTo(0.08, 12), expect.closeTo(0.08, 12)]);
      }
    });
  });

  it("is over the others there, a text in the colour of what is behind it from then on", () => {
    const h = opened();
    const put = (node, x) => placedAt(node, { x, y: 1.1 }, size, { width: 0.1, measure });
    const out = placeNew(placeNew(h.live.doc, put(cat("p"), 0.3)), put(text("t"), 0.7));
    expect(idsOf(placedOf(out))).toEqual(["p", "t"]);
    expect(placedOf(out).map(({ autoColor }) => autoColor)).toEqual([undefined, true]);
  });
});

// Handwriting is drawn of its ink, cut out of what was generated (600 × 600 here, one
// character), on the stage and in the save. Its source is the file it was generated as, a band
// of 3:1 (1536 × 512) that pictureSize has the shape of: where it goes and whether a save
// leaves it out go by the ink all the same.
describe("handwriting attached to the photo, by the ink it is drawn of", () => {
  const RAW = { w: 1536, h: 512 };
  const INK = { w: 600, h: 600 };
  const onRaw = (source) => (source?.kind === "file" && source.path === "/gen/raw.png" ? RAW : null);
  // In a frame with a margin under the photo, or on the photo alone.
  const withInk = (y, { isFramed = true } = {}) => {
    const h = opened({ env: { ...ENV, pictureSize: onRaw } });
    if (isFramed) {
      h.applyTemplate(builtin("bar-full"));
      margins(h, { bottom: 0.6 });
    }
    if (y === undefined) return h;
    const ink = { dataUrl: "data:image/png;base64,AAAA", natural: INK, handwriting: { rawPath: "/gen/raw.png", text: "爱", fill: { mode: "solid", color: "#000000" } } };
    h.command((doc) => {
      const { frames, blobs } = h.contextOf(doc);
      return attachNode(doc, attachedAt(newPicture(inkFields(ink, blobs), { scale: 0.05 }, { id: "hw" }), { x: 0.5, y }, frames));
    });
    expect(nodeOf(h.live.doc, "hw").anchor.v).toBeCloseTo(y, 12);
    return h;
  };
  // How high a picture of `shape` is drawn, in the photo's heights (y is of them), at `scale` wide.
  const high = (scale, shape) => scale * (shape.h / shape.w) * (S1.w / S1.h);
  const savedIds = (h) => {
    const { doc } = h.live;
    const env = { sources: { [photoOf(doc).source.sid]: S1 }, measure: (words) => words.length, blobs: h.contextOf(doc).blobs, pictureSize: onRaw };
    return drawOrder(planDocument(doc, h.layoutOf(doc), { kind: "export" }, env));
  };

  it("is saved while the top of its ink is on the artboard, though the file it was generated as is wholly off it", () => {
    const bare = withInk();
    const { size, photo: { box } } = bare.layoutOf(bare.live.doc);
    // The artboard's bottom edge, in the photo's heights from its top.
    const bottom = (size.h - box.y) / box.h;
    const y = bottom + high(0.05, RAW) / 2 + 0.005;
    expect(y - high(0.05, INK) / 2).toBeLessThan(bottom);
    expect(y - high(0.05, RAW) / 2).toBeGreaterThan(bottom);
    const h = withInk(y);
    expect(savedIds(h)).toContain("hw");
    expect(h.offBoardOf(h.live.doc)).toEqual([]);
  });

  it("is saved so on a photo without a frame too", () => {
    const y = 1 + high(0.05, RAW) / 2 + 0.005;
    expect(y - high(0.05, INK) / 2).toBeLessThan(1);
    const h = withInk(y, { isFramed: false });
    expect(savedIds(h)).toContain("hw");
    expect(h.offBoardOf(h.live.doc)).toEqual([]);
  });

  it("stays the photo's while its ink is over it, though the file it was generated as is wholly in the margin", () => {
    const h = withInk(0.7);
    const { doc } = h.live;
    const { size, photo: { box } } = h.layoutOf(doc);
    // Dragged there: a move is in fractions of the artboard.
    const sideAt = (y) => placeIn(transformed(doc, startGesture(doc, ["hw"], h.contextOf(doc)), { hw: { dx: 0, dy: ((y - 0.7) * box.h) / size.h } }, { judges: "drag" }), "hw").side;
    const on = 1 + high(0.05, RAW) / 2 + 0.005;
    expect(on - high(0.05, INK) / 2).toBeLessThan(1);
    expect(sideAt(on)).toBe("photo");
    // Its ink wholly in the margin, it is the artboard's.
    expect(sideAt(1 + high(0.05, INK) / 2 + 0.005)).toBe("board");
  });
});

// A library sticker's entry says 40 × 120 here, and its file is 112 × 192: the shape it is
// drawn in is the file's.
describe("a library sticker attached to the photo, by the shape its file has", () => {
  const FILE = { w: 112, h: 192 };
  const ofFile = (source) => (source?.kind === "library" ? FILE : null);
  const SCALE = 0.05;
  // How high it is, in the photo's heights (y is of them): of its file, and of what its entry says.
  const [drawn, said] = [FILE.h / FILE.w, 3].map((shape) => SCALE * shape * (S1.w / S1.h));
  // In a frame with a margin under the photo.
  const withSticker = (y) => {
    const h = opened({ env: { ...ENV, pictureSize: ofFile } });
    h.applyTemplate(builtin("bar-full"));
    margins(h, { bottom: 0.6 });
    h.command((doc) => {
      const { frames, blobs } = h.contextOf(doc);
      const picture = { source: pictureRef(`/library/${"0123456789".repeat(4)}.png`, blobs), natural: { w: 40, h: 120 } };
      return attachNode(doc, attachedAt(newPicture(picture, { scale: SCALE }, { id: "old" }), { x: 0.5, y }, frames));
    });
    return h;
  };

  it("goes to the artboard once that is wholly in the margin, though the shape its entry says is not", () => {
    const h = withSticker(0.7);
    const { doc } = h.live;
    const { size, photo: { box } } = h.layoutOf(doc);
    const y = 1 + drawn / 2 + 0.005;
    expect(y - said / 2).toBeLessThan(1);
    const dragged = transformed(doc, startGesture(doc, ["old"], h.contextOf(doc)), { old: { dx: 0, dy: ((y - 0.7) * box.h) / size.h } }, { judges: "drag" });
    expect(placeIn(dragged, "old").side).toBe("board");
  });

  it("is left out of the save once that is wholly off the artboard, though the shape its entry says is not", () => {
    const there = withSticker(0.7);
    const { size, photo: { box } } = there.layoutOf(there.live.doc);
    const bottom = (size.h - box.y) / box.h;
    const y = bottom + drawn / 2 + 0.005;
    expect(y - said / 2).toBeLessThan(bottom);
    const h = withSticker(y);
    const { doc } = h.live;
    expect(h.offBoardOf(doc)).toEqual(["old"]);
    const env = { sources: { [photoOf(doc).source.sid]: S1 }, measure: (words) => words.length, blobs: h.contextOf(doc).blobs };
    const orderIn = (more) => drawOrder(planDocument(doc, h.layoutOf(doc), { kind: "export" }, { ...env, ...more }));
    expect(orderIn({ pictureSize: ofFile })).not.toContain("old");
    // Without its file's size, in the shape its entry says: a third of it is still on the artboard.
    expect(orderIn({})).toContain("old");
  });
});

// ── What it is called by ─────────────────────────────────────────────────────

describe("freeId", () => {
  const at = { anchor: { u: 0.5, v: 0.5 } };
  const attached = (...ids) => ids.reduce((doc, id) => addAttached(doc, { layerId: photoOf(doc).id, node: createTextLayer({ id, text: id, ...at }) }), opened().live.doc);

  it("is the id itself where nothing has it", () => {
    const doc = attached("text-1");
    for (const id of ["text-2", "sticker-1", "text", "text-1-1"]) expect(freeId(doc, id)).toBe(id);
  });

  // What is hidden is in the document too.
  it("names a new layer past what is there, a hidden one", () => {
    const made = attached("a", "legacy-1");
    let doc = deepFreeze(setNodeFields(made, "legacy-1", { visible: false }));
    const hidden = nodeOf(doc, "legacy-1");
    for (const words of ["one", "two"]) {
      const node = text(freeId(doc, "legacy-1"), { text: words });
      doc = attachNode(doc, anchoredAt(node, { u: 0.5, v: 0.5 }));
    }
    expect(idsOf(onPhoto(doc))).toEqual(["a", "legacy-1", "legacy-2", "legacy-3"]);
    expect(nodeOf(doc, "legacy-1")).toBe(hidden);
    sound(doc);
  });

  it("is no id of anything else there: of the photo, a group, what is in one, or the template's", () => {
    const h = opened();
    h.applyTemplate(builtin("bar-id"));
    const group = createGroup({ id: "group-1", children: [placedAt(text("text-7"), { x: 0.5, y: 0.5 }, { w: 1.5, h: 1 }, { measure })] });
    const doc = setBoardChildren(h.live.doc, [...boardOf(h.live.doc).children, group]);
    expect(freeId(doc, photoOf(doc).id)).toBe(`${photoOf(doc).id}-2`);
    expect(freeId(doc, "group-1")).toBe("group-2");
    expect(freeId(doc, "text-7")).toBe("text-2");
    expect(freeId(doc, "frame")).toBe("layer-2");
    expect(freeId(doc, "frame/model")).toBe("layer-2");
  });

  it("is none of a template's where there is no template yet either", () => {
    const doc = attached("a");
    for (const id of ["frame", "frame/model"]) expect(freeId(doc, id)).toBe("layer-2");
  });

  it("is an id where what is given is none", () => {
    const doc = attached("layer-2");
    for (const id of [undefined, null, "", "__proto__"]) expect(freeId(doc, id)).toBe("layer-3");
  });
});
