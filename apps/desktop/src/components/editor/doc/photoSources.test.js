// The pictures the photo can be drawn from, and the edit as it goes from one of them to
// another of another shape.

import { describe, expect, it } from "vitest";
import { createGroup, deepFreeze, docEquals, normalizeDoc, validateDoc } from "../../../../shared/editDocument.mjs";
import { cropFits, d4Dims, makeFrames } from "../../../../shared/editGeometry.mjs";
import { settle } from "../state/cropGestures";
import { BASE_STATE } from "../state/editorStateModel";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../textState";
import { createBlobStore } from "./blobStore";
import { photoOf, setGeometry } from "./commands";
import { docFromLegacy } from "./legacy";
import { gathered } from "./nodeTree";
import {
  ORIGINAL, addSource, carriedOver, isOnOriginal, onNextRendition, previewSize, sourceEntry, sourceIdOf, sourceRowsOf, switchSource, takeSource,
} from "./photoSources";

const PHOTO = 3 / 2;
const LAYERS = [
  createDefaultLayer({ id: "t", text: "t", x: 0.2, y: 0.4, fontSize: 97, glow: true }),
  createOverlayLayer({ id: "o", sourceLabel: "w", edge: "left", coverage: 0.4 }),
  createStickerLayer({ stickerPath: "/l/cat.png", naturalWidth: 900, naturalHeight: 600, sourceLabel: "cat" }, { id: "s", x: 0.7, y: 0.2, scale: 0.2 }),
];
const WHOLE = { cx: 0.5, cy: 0.5, w: 1, h: 1 };

// A photo of this shape, with something on it, and this of its geometry.
function docOf(patch = null, aspect = PHOTO) {
  const photo = { s1: { w: aspect * 4000, h: 4000 }, source: { assetId: 1, path: "/a.jpg" } };
  const doc = docFromLegacy({ editorState: BASE_STATE, layers: LAYERS }, { ...photo, blobs: createBlobStore(), env: { measure: () => 0 } });
  return deepFreeze(patch ? setGeometry(doc, { ...photoOf(doc).geometry, ...patch }) : doc);
}
const picture = (sid, s1Aspect, more) => ({ sid, source: { assetId: 7, path: `/${sid}.png`, s1Aspect }, via: "repaint", at: "2026-12-23T09:00:00.000Z", job: null, ...more });
const taken = (doc, sid, s1Aspect, more) => deepFreeze(takeSource(doc, picture(sid, s1Aspect, more)));
const used = (doc, sid, options) => deepFreeze(switchSource(doc, sid, options));
const geometryOf = (doc) => photoOf(doc).geometry;
const nodeOf = (doc, id) => photoOf(doc).children.find((node) => node.id === id);
const closeTo = (numbers) => Object.fromEntries(Object.entries(numbers).map(([key, value]) => [key, expect.closeTo(value, 9)]));
// The shape, width over height, of what a document's crop is of.
function shapeOfCrop(doc) {
  const { crop, orient } = geometryOf(doc);
  const s2 = d4Dims(orient, sourceEntry(doc).s1Aspect, 1);
  return (crop.w * s2.w) / (crop.h * s2.h);
}
const isInside = (doc) => {
  const { w, h } = d4Dims(geometryOf(doc).orient, ...Object.values(previewSize(sourceEntry(doc).s1Aspect)));
  return cropFits(geometryOf(doc), { w, h }, 1e-6);
};

describe("which picture the photo is drawn from", () => {
  it("is itself in a document that has no other", () => {
    const doc = docOf();
    expect([sourceIdOf(doc), isOnOriginal(doc), sourceEntry(doc)]).toEqual([ORIGINAL, true, doc.sources.s1]);
    expect(sourceRowsOf(doc)).toEqual([{ sid: "s1", via: null, number: 1, inUse: true, path: "/a.jpg", assetId: 1, job: null, at: null }]);
    expect(sourceEntry(doc, "s2")).toBeUndefined();
  });

  it("is one of those it can be, each a row, the newest first, numbered by how it was made from the first on", () => {
    let doc = taken(docOf(), "s2", 1, { job: "j1" });
    doc = taken(doc, "s3", 1, { via: "flatten" });
    doc = used(taken(doc, "s5", PHOTO), "s2");
    expect(sourceRowsOf(doc).map(({ sid, via, number, inUse, path, job }) => [sid, via, number, inUse, path, job])).toEqual([
      ["s1", null, 1, false, "/a.jpg", null],
      ["s5", "repaint", 2, false, "/s5.png", null],
      ["s3", "flatten", 1, false, "/s3.png", null],
      ["s2", "repaint", 1, true, "/s2.png", "j1"],
    ]);
    expect(isOnOriginal(doc)).toBe(false);
    expect(sourceEntry(doc)).toEqual({ assetId: 7, path: "/s2.png", rendition: "original", fingerprint: null, orientation: 1, s1Aspect: 1 });
  });
});

describe("the order of what was made of the photo", () => {
  const sidsOf = (...ats) => {
    const doc = ats.reduce((now, at, i) => taken(now, `s${i + 2}`, 1, { at }), docOf());
    return sourceRowsOf(doc).map(({ sid }) => sid);
  };

  // A repaint only the library had is one of the edit's from when it is used on.
  it("goes by when each was made, whatever the edit had first", () => {
    expect(sidsOf("2026-12-23T09:00:00.000Z", "2026-12-23T08:59:59.000Z", "2026-12-23T09:00:01.000Z")).toEqual(["s1", "s4", "s2", "s3"]);
  });

  // The library tells the second, and a repaint of the same is after what it was asked for over.
  it("is the later in the edit first where they are of one second", () => {
    expect(sidsOf("2026-12-23T09:00:00.700Z", "2026-12-23T09:00:00.000Z")).toEqual(["s1", "s3", "s2"]);
  });

  it("has one nobody knows the time of last", () => {
    expect(sidsOf("2026-12-23T09:00:00.000Z", null, "2026-12-23T08:00:00.000Z", "one day")).toEqual(["s1", "s2", "s4", "s5", "s3"]);
  });
});

describe("a picture made of the photo", () => {
  it("is added with nothing else another object: that the photo is drawn from it comes after", () => {
    const doc = docOf();
    const next = addSource(doc, picture("s2", 1));
    expect([sourceIdOf(next), photoOf(next).source, geometryOf(next), photoOf(next).children]).toEqual([ORIGINAL, photoOf(doc).source, geometryOf(doc), photoOf(doc).children]);
    expect(photoOf(next).source).toBe(photoOf(doc).source);
    expect(geometryOf(next)).toBe(geometryOf(doc));
    expect(photoOf(next).children).toBe(photoOf(doc).children);
    expect(next.sources.s1).toBe(doc.sources.s1);
    expect(docEquals(next, doc)).toBe(false);
  });

  // What is stored is read by which object is where (docProblem): out of JSON two that were one
  // are two.
  it("is sound, in the session and out of a file, its name an object of its own", () => {
    const doc = taken(docOf(), "s2", 1);
    expect(validateDoc(doc)).toEqual([]);
    expect(photoOf(doc).sourceVersions[0].source).toEqual(photoOf(doc).source);
    expect(photoOf(doc).sourceVersions[0].source).not.toBe(photoOf(doc).source);
    const { doc: read, readOnly } = normalizeDoc(JSON.parse(JSON.stringify(doc)));
    expect([readOnly, validateDoc(read), docEquals(read, doc)]).toEqual([null, [], true]);
  });

  it("has a name no other has, and only one that is there is used", () => {
    const doc = taken(docOf(), "s2", 1);
    expect(() => takeSource(doc, picture("s2", 1))).toThrow(RangeError);
    expect(() => addSource(doc, picture("s1", 1))).toThrow(RangeError);
    expect(() => switchSource(doc, "s3")).toThrow(RangeError);
  });

  it("is the document itself where it is the one in use", () => {
    const doc = taken(docOf(), "s2", 1);
    expect(switchSource(doc, "s2")).toBe(doc);
    expect(switchSource(doc, "s2", { size: { w: 3, h: 1 } })).toBe(doc);
  });

  it("of the photo's shape, to half a percent, leaves the crop and what is on it the same objects", () => {
    const doc = docOf({ crop: { cx: 0.4, cy: 0.5, w: 0.3, h: 0.7 } });
    const next = taken(doc, "s2", PHOTO * 1.004);
    expect(geometryOf(next)).toBe(geometryOf(doc));
    expect(photoOf(next).children).toBe(photoOf(doc).children);
  });
});

// On a photo of 3:2. In a square, the photo is all of the width and two thirds of the height.
describe("a crop on a picture of another shape", () => {
  const SQUARE = { cx: 0.4, cy: 0.5, w: 2 / 3, h: 1 };
  it.each([
    ["the whole photo is the whole picture", {}, 1, WHOLE],
    ["the photo's own ratio is the picture's own, the same fractions", { aspect: "original", crop: { cx: 0.4, cy: 0.5, w: 0.6, h: 0.6 } }, 1, { cx: 0.4, cy: 0.5, w: 0.6, h: 0.6 }],
    ["1:1 is a square of the same of it", { aspect: "1:1", crop: SQUARE }, 1, { cx: 0.4, cy: 0.5, w: 2 / 3, h: 2 / 3 }],
    ["a ratio of the user's own is kept too", { aspect: "custom", customAspect: { w: 3, h: 4 }, crop: { cx: 0.3, cy: 0.5, w: 0.5, h: 1 } }, 4 / 3, { cx: 0.3, cy: 0.5, w: 0.5, h: 8 / 9 }],
    ["a free one is over the same of it", { crop: { cx: 0.3, cy: 0.2, w: 0.4, h: 0.3 } }, 1, { cx: 0.3, cy: 0.3, w: 0.4, h: 0.2 }],
    ["into an upright one", { crop: { cx: 0.3, cy: 0.2, w: 0.4, h: 0.9 / 4 } }, 2 / 3, { cx: 0.3, cy: 0.5 - 0.3 * (4 / 9), w: 0.4, h: 0.1 }],
    ["on its side, by the picture on its side", { orient: { q: 1, flop: false }, crop: { cx: 0.2, cy: 0.3, w: 0.3, h: 0.4 } }, 1, { cx: 0.3, cy: 0.3, w: 0.2, h: 0.4 }],
    ["mirrored, as it is seen", { orient: { q: 0, flop: true }, crop: { cx: 0.3, cy: 0.2, w: 0.4, h: 0.3 } }, 1, { cx: 0.3, cy: 0.3, w: 0.4, h: 0.2 }],
  ])("%s", (_, patch, aspect, crop) => {
    const next = taken(docOf(patch), "s2", aspect);
    expect(geometryOf(next)).toEqual({ ...geometryOf(docOf(patch)), crop: closeTo(crop) });
    expect(isInside(next)).toBe(true);
  });

  // The key says what was asked for, not that the box is all there is.
  it.each([["1:1", 1], ["4:3", 4 / 3]])("%s of a photo that is that itself keeps its ratio on 3:2", (aspect, shape) => {
    const next = taken(docOf({ aspect }, shape), "s2", PHOTO);
    expect(shapeOfCrop(next)).toBeCloseTo(shape, 12);
    expect(geometryOf(next).crop.w).toBeLessThan(1);
  });

  it("straightened, is turned by as much about the same middle", () => {
    const doc = docOf({ angle: 7, crop: { cx: 0.45, cy: 0.55, w: 0.6, h: 0.6 } });
    const next = taken(doc, "s2", 4 / 3);
    expect(geometryOf(next)).toMatchObject({ angle: 7, crop: closeTo({ cx: 0.45, cy: 0.5 + 0.05 * (8 / 9), w: 0.6, h: 0.6 * (8 / 9) }) });
    expect(shapeOfCrop(next)).toBeCloseTo(shapeOfCrop(doc), 9);
  });

  // An agent's, which may leave the photo.
  it("that may leave the photo may leave this one, by as much", () => {
    const crop = { cx: 0.5, cy: 0.5, w: 1.2, h: 1.2 };
    const doc = docOf({ overflow: true, crop });
    const next = taken(doc, "s2", 1);
    expect(geometryOf(next)).toMatchObject({ overflow: true, crop: closeTo({ ...crop, h: 0.8 }) });
    expect(geometryOf(used(next, "s1")).crop).toBe(geometryOf(doc).crop);
  });
});

describe("what is attached to the photo", () => {
  it("goes over the same of it with a crop, sizes by the width, a wash as it is", () => {
    const doc = docOf({ aspect: "1:1", crop: { cx: 0.5, cy: 0.5, w: 1, h: 0.75 } }, 4 / 3);
    const next = taken(doc, "s2", PHOTO);
    // Three quarters by the height: the 4:3 is 8/9 of the width of the 3:2.
    expect(nodeOf(next, "t").anchor).toEqual(closeTo({ u: 0.5 - 0.3 * (8 / 9), v: 0.4 }));
    expect(nodeOf(next, "t").fontSize).toBeCloseTo(97 * (8 / 9), 9);
    expect(nodeOf(next, "o")).toBe(nodeOf(doc, "o"));
    expect(nodeOf(used(next, "s1"), "t")).toBe(nodeOf(doc, "t"));
  });

  it("stays at its fractions with the whole photo", () => {
    const doc = docOf();
    expect(photoOf(taken(doc, "s2", 2 / 3)).children).toBe(photoOf(doc).children);
  });

  it("in a group is in it, and the group says what it said", () => {
    const doc = deepFreeze(gathered(docOf({ crop: { ...WHOLE, w: 0.5 } }), ["t", "o"], createGroup({ id: "g", name: "Sky", opacity: 40 })));
    const group = nodeOf(taken(doc, "s2", 1), "g");
    expect({ ...group, children: null }).toEqual({ ...nodeOf(doc, "g"), children: null });
    expect(group.children.map(({ id }) => id)).toEqual(["t", "o"]);
    expect(group.children[0].anchor).toEqual(closeTo({ u: 0.2, v: 0.5 - 0.1 * (2 / 3) }));
    expect(group.children[1]).toBe(nodeOf(doc, "g").children[1]);
  });
});

describe("from picture to picture and home again", () => {
  const CROPS = [
    ["whole", {}],
    ["1:1", { aspect: "1:1", crop: { cx: 0.37, cy: 0.5, w: 2 / 3, h: 1 } }],
    ["free", { crop: { cx: 0.31, cy: 0.47, w: 0.413, h: 0.37 } }],
    ["straightened", { angle: 7, crop: { cx: 0.47, cy: 0.52, w: 0.61, h: 0.59 } }],
    ["straightened, the photo's own ratio", { aspect: "original", angle: 7, crop: { cx: 0.5, cy: 0.5, w: 0.849, h: 0.849 } }],
    ["on its side and mirrored", { orient: { q: 3, flop: true }, crop: { cx: 0.31, cy: 0.47, w: 0.413, h: 0.37 } }],
  ];
  const SHAPES = [4 / 3, 1, 2 / 3, 16 / 9, 0.4];

  it.each(CROPS)("is the very edit it was: %s", (_, patch) => {
    let doc = docOf(patch);
    const home = [geometryOf(doc), photoOf(doc).children];
    SHAPES.forEach((shape, i) => { doc = addSource(doc, picture(`s${i + 2}`, shape)); });
    deepFreeze(doc);
    // To each and back, then round all of them.
    for (let i = 0; i < SHAPES.length; i += 1) doc = used(used(doc, `s${i + 2}`), "s1");
    for (let i = 0; i < SHAPES.length; i += 1) {
      doc = used(doc, `s${i + 2}`);
      expect(isInside(doc)).toBe(true);
    }
    doc = used(doc, "s1");
    expect(geometryOf(doc)).toEqual(home[0]);
    expect(geometryOf(doc).crop).toBe(home[0].crop);
    for (const [i, node] of photoOf(doc).children.entries()) expect(node).toBe(home[1][i]);
  });

  it("is the same to the last digits of what a file has kept, where nothing is known of the way", () => {
    let doc = docOf(CROPS[2][1]);
    doc = taken(doc, "s2", 1);
    doc = used(deepFreeze(JSON.parse(JSON.stringify(doc))), "s1");
    expect(geometryOf(doc)).toEqual({ ...geometryOf(docOf(CROPS[2][1])), crop: closeTo(CROPS[2][1].crop) });
    expect(nodeOf(doc, "t").fontSize).toBe(97);
  });

  // Each is within half a percent of the next, and the last not of the first: from one to the
  // next is nothing, so by the next alone a round would leave the crop smaller every time.
  it("does not creep, round pictures that are nearly of one shape", () => {
    let doc = docOf({ crop: { cx: 0.31, cy: 0.47, w: 0.413, h: 0.37 } });
    const home = geometryOf(doc);
    doc = deepFreeze(addSource(addSource(doc, picture("s2", 1.506)), picture("s3", 1.512)));
    for (let i = 0; i < 40; i += 1) for (const sid of ["s2", "s3", "s1"]) doc = used(doc, sid);
    expect(geometryOf(doc).crop).toBe(home.crop);
    const once = geometryOf(used(doc, "s3")).crop;
    expect(geometryOf(used(used(doc, "s2"), "s3")).crop).toEqual(once);
  });

  // The photo is the middle two thirds of the square: a crop of just that is all of the photo.
  it("is the crop that was made on the other picture, though it is all the photo has", () => {
    let doc = taken(docOf(), "s2", 1);
    doc = deepFreeze(setGeometry(doc, { ...geometryOf(doc), crop: { ...WHOLE, h: 2 / 3 } }));
    const { crop } = geometryOf(doc);
    const { children } = photoOf(doc);
    doc = used(doc, "s1");
    expect(geometryOf(doc).crop).toEqual(WHOLE);
    expect(geometryOf(taken(doc, "s3", 4 / 3)).crop).toEqual({ ...WHOLE, h: expect.closeTo(8 / 9, 12) });
    doc = used(doc, "s2");
    expect(geometryOf(doc).crop).toBe(crop);
    photoOf(doc).children.forEach((node, i) => expect(node).toBe(children[i]));
  });

  // Straightened, a crop that touches the photo's edges is a little too large for a picture
  // that is a little less high or wide.
  it("is as large as it was on the photo, and where there is the room, though it had to be held inside another", () => {
    // 3:2 at 7°, and a square at 40°, as large as they go.
    for (const [patch, near] of [
      [{ angle: 7, crop: { cx: 0.5, cy: 0.5, w: 0.8508102761970481, h: 0.8508102761970481 } }, 1.503],
      [{ aspect: "1:1", angle: 40, crop: settle({ crop: { cx: 0.5, cy: 0.5, w: 2 / 3, h: 1 }, zoom: 1, angle: 40 }, { width: 2200, height: 2200 / PHOTO }).crop }, 1.507],
    ]) {
      let doc = docOf(patch);
      const home = geometryOf(doc);
      doc = taken(doc, "s2", near);
      expect(geometryOf(doc).crop.w).toBeLessThan(home.crop.w);
      expect(isInside(doc)).toBe(true);
      expect(geometryOf(used(doc, "s1"))).toBe(home);
      expect(geometryOf(taken(doc, "s3", 1)).crop).toEqual(geometryOf(taken(docOf(patch), "s2", 1)).crop);
    }
  });

  // The square has a sixth above the photo and one below it.
  it.each([
    ["moved in, where it has the room", { cx: 0.5, cy: 0.3, w: 0.8, h: 0.6 }, { cx: 0.5, cy: 0.45, w: 0.8, h: 0.9 }],
    ["smaller, where it is too large, in its own ratio", { cx: 0.5, cy: 0.5, w: 0.8, h: 0.9 }, { cx: 0.5, cy: 0.5, w: 0.8 / 1.35, h: 1 }],
  ])("is inside the photo where it was made of what only the other picture has: %s", (_, crop, held) => {
    let doc = taken(docOf(), "s2", 1);
    doc = deepFreeze(setGeometry(doc, { ...geometryOf(doc), crop }));
    expect(geometryOf(used(doc, "s1")).crop).toEqual(closeTo(held));
  });
});

// A RAW of 3:2 whose camera's JPEG is 16:9, all of which is 27/32 of the height of its own render.
describe("where the photo has another rendition than a picture was made of", () => {
  const JPEG = 16 / 9;
  const IN_RAW = PHOTO / JPEG;
  const patched = (doc, patch) => deepFreeze(setGeometry(doc, { ...geometryOf(doc), ...patch }));
  // The photo on the other one, and its pictures of the same of it; a crop is the caller's.
  function rendered(doc, s1Aspect) {
    const { s1, ...others } = doc.sources;
    const next = { ...s1, s1Aspect };
    for (const entry of Object.values(others)) onNextRendition(entry, { from: s1, to: next, by: [1, s1Aspect / s1.s1Aspect] });
    return deepFreeze({ ...doc, sources: { ...others, s1: next } });
  }
  // The render, seen whole, with s2, a repaint of the JPEG.
  const repainted = (aspect = "free") => patched(rendered(used(taken(docOf(null, JPEG), "s2", JPEG), "s1"), PHOTO), { aspect });

  // The box is all there is either way: choosing the ratio leaves it.
  it.each([["original", "16:9"], ["free", "original"]])("a ratio chosen on the picture is of that: %s, then %s", (before, after) => {
    const doc = patched(used(repainted(before), "s2"), { aspect: after });
    expect(geometryOf(doc).crop).toEqual(WHOLE);
    const home = used(doc, "s1");
    expect(geometryOf(home)).toMatchObject({ aspect: after, crop: closeTo({ ...WHOLE, h: IN_RAW }) });
    expect(geometryOf(used(home, "s2"))).toEqual(geometryOf(doc));
  });

  it("the photo whole is that again where nothing was chosen on the picture", () => {
    const doc = repainted("original");
    const home = used(used(doc, "s2"), "s1");
    expect(geometryOf(home)).toEqual(geometryOf(doc));
    expect(photoOf(home).children).toEqual(photoOf(doc).children);
  });

  // Seen whole, it is at the same fractions of either; in a crop, over the same of the scene.
  it("what is attached is where it is in the crop that was made on the picture", () => {
    const whole = used(repainted(), "s2");
    expect(nodeOf(whole, "t").anchor).toEqual({ u: 0.2, v: 0.4 });
    const doc = patched(whole, { aspect: "1:1", crop: { cx: 0.7, cy: 0.35, w: 0.3375, h: 0.6 } });
    const home = used(doc, "s1");
    expect(geometryOf(home).crop).toEqual(closeTo({ cx: 0.7, cy: 0.5 - 0.15 * IN_RAW, w: 0.3375, h: 0.6 * IN_RAW }));
    expect(nodeOf(home, "t").anchor).toEqual(closeTo({ u: 0.2, v: 0.5 - 0.1 * IN_RAW }));
    const back = used(home, "s2");
    expect([geometryOf(back), photoOf(back).children]).toEqual([geometryOf(doc), photoOf(doc).children]);
  });

  // s2 is of the JPEG in the render's shape, s3 of the render: over the same of the scene all of
  // the one is all of the other, and more than the JPEG that is the photo again.
  it("all of one picture, that is all of another as a part, is on the photo the same by way of that", () => {
    const doc = rendered(taken(rendered(used(taken(docOf(null, JPEG), "s2", PHOTO), "s1"), PHOTO), "s3", 4 / 3), JPEG);
    const [home, round] = [used(doc, "s1"), used(used(doc, "s2"), "s1")];
    expect(geometryOf(home).crop).toEqual(closeTo({ cx: 0.5, cy: 0.5, w: IN_RAW, h: 1 }));
    expect([geometryOf(round), photoOf(round).children]).toEqual([geometryOf(home), photoOf(home).children]);
  });
});

// Two thirds of the height of an upright picture, which is all of a square one.
it("a crop that is a part of one picture and all of another is that part on the way back", () => {
  let doc = taken(docOf(), "s2", 2 / 3);
  doc = deepFreeze(setGeometry(doc, { ...geometryOf(doc), crop: { ...WHOLE, h: 2 / 3 } }));
  const { geometry, children } = photoOf(doc);
  doc = taken(doc, "s3", 1);
  expect(geometryOf(doc).crop).toEqual(WHOLE);
  const onSquare = photoOf(doc).children;
  doc = used(doc, "s2");
  expect(geometryOf(doc).crop).toBe(geometry.crop);
  photoOf(doc).children.forEach((node, i) => expect(node).toBe(children[i]));
  expect(photoOf(used(doc, "s3")).children).toEqual(onSquare);
});

describe("a picture whose file is another by now", () => {
  const doc = used(taken(docOf({ aspect: "1:1", crop: { cx: 0.5, cy: 0.5, w: 2 / 3, h: 1 } }), "s2", 1), "s1");

  it("of another shape is said to be of that, and what is known of the file no more", () => {
    const known = deepFreeze({ ...doc, sources: { ...doc.sources, s2: { ...doc.sources.s2, fingerprint: { size: 3 } } } });
    const next = used(known, "s2", { size: { w: 1200, h: 900 } });
    expect(sourceEntry(next)).toEqual({ ...doc.sources.s2, fingerprint: null, s1Aspect: 4 / 3 });
    expect(next.sources.s1).toBe(known.sources.s1);
    expect(geometryOf(next).crop).toEqual(closeTo({ cx: 0.5, cy: 0.5, w: 2 / 3, h: 8 / 9 }));
    expect(shapeOfCrop(next)).toBeCloseTo(1, 12);
  });

  it("of the same shape, to half a percent, is the one it was", () => {
    expect(used(doc, "s2", { size: { w: 1004, h: 1000 } }).sources).toBe(doc.sources);
  });

  it("is never the photo's own to say: every step has its shape from the history", () => {
    const onIt = used(doc, "s2");
    expect(used(onIt, "s1", { size: { w: 1, h: 1 } }).sources).toBe(onIt.sources);
  });
});

it("a picture is edited at 2200 px of its longer edge, whichever that is", () => {
  expect(previewSize(1.1)).toEqual({ w: 2200, h: 2200 / 1.1 });
  expect(previewSize(0.5)).toEqual({ w: 1100, h: 2200 });
});

it("an edit carried by hand, as a copy is, is the one a switch makes", () => {
  const doc = docOf({ crop: { cx: 0.31, cy: 0.47, w: 0.413, h: 0.37 } });
  const next = taken(doc, "s2", 1);
  const { geometry, mapNode, mapBack } = carriedOver(doc, "s2", sourceEntry(next));
  expect(geometry).toEqual(geometryOf(next));
  expect(photoOf(doc).children.map(mapNode)).toEqual(photoOf(next).children);
  photoOf(next).children.forEach((node, i) => expect(mapBack(node)).toBe(photoOf(doc).children[i]));
  // What it cuts is of the same shape: the frames are those of the photo.
  const s3Of = (at) => makeFrames(geometryOf(at), { s1: { w: sourceEntry(at).s1Aspect, h: 1 } }).s3;
  expect(s3Of(next).w / s3Of(next).h).toBeCloseTo(s3Of(doc).w / s3Of(doc).h, 12);
});
