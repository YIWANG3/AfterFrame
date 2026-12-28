// A picture put on the photo or the artboard, with its edits: what it is asked for by, where its
// pixels go in the box it is drawn in, and the grades made of it: how many, how large, and which
// it is drawn with until its own has come.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_GEOMETRY } from "../../../../shared/editDocument.mjs";
import { affine, makeFrames } from "../../../../shared/editGeometry.mjs";
import { adjustmentsOf } from "../doc/canvasCommands";
import {
  EditedPicture, editedSrc, gradePicturesWith, isMinted, lookOfPicture, lutsReplaced, onLutsReplaced, readEditedSrc, seenSizeOf, ungradedSrc,
} from "./editedPicture";
import { photoRadiusPx } from "./frameBackdrop";

const CUT = { ...DEFAULT_GEOMETRY, crop: { cx: 0.6, cy: 0.45, w: 0.4, h: 0.5 } };
const TURNED = { ...DEFAULT_GEOMETRY, orient: { q: 1, flop: true }, angle: 7, crop: { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 } };
const lut = (id, strength = 1) => ({ id, name: `${id}, as the list has it`, strength });
const looking = (fields) => lookOfPicture({ geometry: DEFAULT_GEOMETRY, ...fields });
const near = (points, expected) => points.flat().forEach((v, i) => expect(v).toBeCloseTo(expected.flat()[i], 9));

describe("what is done to a picture", () => {
  it("is nothing where it is whole, at no strength, and without corners", () => {
    for (const fields of [
      {}, { geometry: undefined }, { adjustments: [], style: null }, { adjustments: adjustmentsOf(lut("a", 0)) }, { style: { radius: 0, shadow: 40 } },
      // Of the frame its crop was made in, and not of what is seen.
      { geometry: { ...DEFAULT_GEOMETRY, aspect: "1:1", customAspect: { w: 3, h: 2 }, overflow: true } },
    ]) expect(looking(fields)).toBe(null);
  });

  it("is its crop, its turn, its LUT and its corners, each alone too", () => {
    expect(looking({ geometry: CUT })).toEqual({ geometry: CUT, lut: null, radius: 0 });
    for (const orient of [{ q: 1, flop: false }, { q: 0, flop: true }]) {
      expect(looking({ geometry: { ...DEFAULT_GEOMETRY, orient } }).geometry.orient).toEqual(orient);
    }
    expect(looking({ geometry: { ...DEFAULT_GEOMETRY, angle: 2 } }).geometry.angle).toBe(2);
    expect(looking({ adjustments: adjustmentsOf(lut("a", 0.4)) })).toMatchObject({ geometry: null, lut: { id: "a", strength: 0.4 }, radius: 0 });
    expect(looking({ style: { radius: 30 } })).toEqual({ geometry: null, lut: null, radius: 30 });
  });

  it("is seen as large as its crop leaves it, turned", () => {
    const size = { w: 900, h: 300 };
    expect(seenSizeOf(null, size)).toBe(size);
    expect(seenSizeOf(looking({ style: { radius: 30 } }), size)).toBe(size);
    expect(seenSizeOf({ geometry: CUT }, size)).toEqual({ w: 360, h: 150 });
    const { w, h } = seenSizeOf({ geometry: { ...DEFAULT_GEOMETRY, orient: { q: 1, flop: false } } }, size);
    expect([w, h]).toEqual([300, 900]);
    expect(seenSizeOf({ geometry: CUT }, undefined)).toBe(undefined); // nobody has said yet
  });
});

describe("what it is asked for by", () => {
  const BASE = "data:image/png;base64,AAAA";
  const looks = [
    { geometry: CUT },
    { geometry: { ...CUT, crop: { ...CUT.crop, cx: 0.61 } } },
    { geometry: { ...CUT, angle: 1 } },
    { geometry: { ...CUT, orient: { q: 2, flop: false } } },
    { geometry: { ...CUT, orient: { q: 0, flop: true } } },
    { style: { radius: 10 } },
    { style: { radius: 11 } },
    ...[lut("a"), lut("a", 0.5), lut("b")].map((it) => ({ adjustments: adjustmentsOf(it) })),
    { geometry: CUT, adjustments: adjustmentsOf(lut("a")), style: { radius: 10 } },
  ].map(looking);

  it("is its own path where nothing is done to it, and none where it has none", () => {
    expect(editedSrc(BASE, null)).toBe(BASE);
    expect(editedSrc(null, looks[0])).toBe(null);
    expect(readEditedSrc(BASE)).toBe(null);
    expect(readEditedSrc(undefined)).toBe(null);
  });

  it("is another for each picture and for each thing that is seen of it, and for nothing else", () => {
    const all = [BASE, "/stickers/b.png"].flatMap((base) => looks.map((look) => editedSrc(base, look)));
    expect(new Set(all).size).toBe(looks.length * 2);
    // The name of a LUT, and the ratio its crop was made at, are not.
    const [plain, other] = [["free", "a"], ["1:1", "another name"]].map(([aspect, name]) => editedSrc(BASE, looking({
      geometry: { ...CUT, aspect }, adjustments: adjustmentsOf({ id: "a", name, strength: 1 }),
    })));
    expect(plain).toBe(other);
  });

  it("says the picture and what is done to it, whatever is in their names", () => {
    const base = "/a folder\nwith a line/edited:cat.png";
    for (const look of [...looks, looking({ adjustments: adjustmentsOf(lut("a\nlut \"of\" mine", 0.3)) })]) {
      const read = readEditedSrc(editedSrc(base, look));
      expect(read.base).toBe(base);
      expect(editedSrc(base, read.look)).toBe(editedSrc(base, look));
      expect([read.look.radius, read.look.lut?.id, read.look.lut?.strength]).toEqual([look.radius, look.lut?.id, look.lut?.strength]);
      expect(seenSizeOf(read.look, { w: 900, h: 300 })).toEqual(seenSizeOf(look, { w: 900, h: 300 }));
    }
  });

  it("without its LUT is the picture as it is cropped and rounded, or its own path", () => {
    const graded = { adjustments: adjustmentsOf(lut("a")) };
    expect(ungradedSrc(BASE)).toBe(BASE);
    expect(ungradedSrc(editedSrc(BASE, looking(graded)))).toBe(BASE);
    for (const rest of [{ geometry: CUT }, { style: { radius: 10 } }, { geometry: CUT, style: { radius: 10 } }]) {
      expect(ungradedSrc(editedSrc(BASE, looking({ ...rest, ...graded })))).toBe(editedSrc(BASE, looking(rest)));
    }
  });

  it("is kept no longer than who has it, as pixels are; a file's path is not made anew", () => {
    expect([BASE, editedSrc("/stickers/b.png", looks[0]), "/stickers/b.png", "media:///stickers/b.png"].map(isMinted)).toEqual([true, true, false, false]);
  });
});

// ── Drawn ────────────────────────────────────────────────────────────────────

let canvases; // every one made, in order
let gradings; // { id, full, size, done(), fail() }: asked of the LUT tool
let versions; // a LUT's id → which version of its file there is
// A canvas that writes down what is drawn on it, and by which matrix, clip and mixing.
function canvas(name = "copy") {
  let now = { matrix: affine.identity(), clip: null, alpha: 1, mode: "source-over" };
  const saved = [];
  let path = null;
  const drawn = [];
  const multiply = (m) => { now = { ...now, matrix: affine.mul(now.matrix, m) }; };
  const fromCanvas = ([a, b, c, d, e, f]) => [a, c, e, b, d, f, 0, 0, 1];
  const ctx = {
    save: () => { saved.push(now); },
    restore: () => { now = saved.pop(); },
    beginPath: () => { path = null; },
    rect: (x, y, w, h) => { path = [x, y, w, h, 0]; },
    roundRect: (x, y, w, h, r) => { path = [x, y, w, h, r]; },
    clip: () => { now = { ...now, clip: path }; },
    getTransform: () => { const [a, b, c, d, e, f] = affine.toCanvas(now.matrix); return { a, b, c, d, e, f }; },
    transform: (...m) => multiply(fromCanvas(m)),
    setTransform: (...m) => { now = { ...now, matrix: fromCanvas(m) }; },
    drawImage: (of, x, y, w = of.width, h = of.height) => {
      const corners = [[x, y], [x + w, y], [x, y + h]].map((point) => affine.apply(now.matrix, point));
      drawn.push({ of: of.name ?? of, corners, clip: now.clip, alpha: now.alpha, mode: now.mode, on: [el.width, el.height] });
    },
    set globalAlpha(alpha) { now = { ...now, alpha }; },
    set globalCompositeOperation(mode) { now = { ...now, mode }; },
  };
  const el = { name, width: 300, height: 150, drawn, getContext: () => ctx, isLevel: () => saved.length === 0 };
  ctx.canvas = el;
  return el;
}
const pictureOf = (width = 900, height = 300) => ({ name: "picture", complete: true, naturalWidth: width, naturalHeight: height, width, height });
const loads = async (picture) => picture.naturalWidth > 0;
const edited = (picture, fields) => new EditedPicture(picture, looking(fields), loads);
const graded = (picture, id, strength, fields) => edited(picture, { ...fields, adjustments: adjustmentsOf(lut(id, strength)) });

const BOX = { x: 40, y: 20, width: 200, height: 100 };
function drawnOf(picture, box = BOX, options) {
  const target = canvas("target");
  picture.draw(target.getContext(), box, options);
  expect(target.isLevel()).toBe(true);
  return target.drawn;
}
const shownOf = (picture) => drawnOf(picture).map(({ of }) => of);
// Lets every LUT that is asked for be applied, and what waits for that go on.
async function made(...asked) {
  await Promise.resolve();
  await Promise.resolve();
  gradings.splice(0).forEach(({ done }) => done());
  return Promise.all(asked);
}

beforeEach(() => {
  canvases = [];
  gradings = [];
  versions = {};
  vi.stubGlobal("document", {
    createElement: () => {
      canvases.push(canvas());
      return canvases.at(-1);
    },
  });
  gradePicturesWith((copy, id, { full }) => new Promise((resolve, reject) => {
    const name = `by ${id}${versions[id] ?? ""}${full ? ", all of it" : ""}`;
    gradings.push({
      id, full, size: [copy.width, copy.height],
      done: () => {
        copy.name = name;
        resolve(Object.assign(canvas("in memory"), { width: copy.width, height: copy.height }));
      },
      fail: () => reject(new Error("no such file")),
    });
  }), { versionOf: (id) => versions[id] ?? null });
});
afterEach(() => {
  gradePicturesWith(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a picture with its edits", () => {
  it("is there, as large as its crop leaves it, once the picture is", () => {
    const picture = { complete: false, naturalWidth: 0, naturalHeight: 0 };
    const cut = edited(picture, { geometry: CUT });
    expect([cut.complete, cut.naturalWidth, cut.naturalHeight, cut.isPending]).toEqual([false, 0, 0, false]);
    Object.assign(picture, pictureOf());
    expect([cut.complete, cut.naturalWidth, cut.naturalHeight, cut.isPending]).toEqual([true, 360, 150, false]);
    expect(graded(picture, "a").naturalWidth).toBe(900);
  });

  it("can be drawn once the picture can, and never where that can't be read: no LUT is asked for", async () => {
    for (const look of [{ geometry: CUT }, { adjustments: adjustmentsOf(lut("a")) }]) {
      const broken = { complete: true, naturalWidth: 0, naturalHeight: 0 };
      expect(await edited(broken, look).ready()).toBe(false);
    }
    expect(await edited(pictureOf(), { geometry: CUT }).ready()).toBe(true);
    expect(gradings).toEqual([]);
  });

  it("has what its crop keeps of it in the box, to its edges, and nothing past them", () => {
    for (const geometry of [CUT, TURNED]) {
      const [{ of, corners, clip }, ...more] = drawnOf(edited(pictureOf(), { geometry }));
      expect([of, more, clip]).toEqual(["picture", [], [40, 20, 200, 100, 0]]);
      const { s3, P } = makeFrames(geometry, { s1: { w: 900, h: 300 } });
      const into = ([x, y]) => [BOX.x + (x / s3.w) * BOX.width, BOX.y + (y / s3.h) * BOX.height];
      near(corners, [[0, 0], [900, 0], [0, 300]].map((point) => into(P("S1", "S3")(point))));
    }
  });

  it("has round corners by the box's shorter side, of all that is kept of it", () => {
    for (const box of [BOX, { x: 0, y: 0, width: 90, height: 400 }]) {
      const short = Math.min(box.width, box.height);
      const [{ clip, corners }] = drawnOf(edited(pictureOf(), { style: { radius: 60 } }), box);
      expect(clip).toEqual([box.x, box.y, box.width, box.height, photoRadiusPx({ radius: 60 }, short)]);
      expect(clip[4]).toBeGreaterThan(0);
      near(corners, [[box.x, box.y], [box.x + box.width, box.y], [box.x, box.y + box.height]]);
    }
    const [{ clip }] = drawnOf(edited(pictureOf(), { style: { radius: 100 }, geometry: CUT }));
    expect(clip[4]).toBeLessThanOrEqual(BOX.height / 2);
  });

  it("only graded is clipped to nothing, and is where it would be without", async () => {
    const it = graded(pictureOf(), "a");
    await made(it.ready());
    const [{ clip, corners, alpha, mode }] = drawnOf(it);
    expect([clip, alpha, mode]).toEqual([null, 1, "source-over"]);
    near(corners, [[40, 20], [240, 20], [40, 120]]);
  });

  it("at part of its LUT's strength is mixed by itself: what is under it is not mixed in", async () => {
    const it = graded(pictureOf(), "a", 0.3, { geometry: CUT, style: { radius: 50 } });
    await made(it.ready());
    const before = canvases.length;
    const [whole, ...more] = drawnOf(it, { ...BOX, width: 200.4 });
    expect([canvases.length - before, more]).toEqual([1, []]);
    const mixed = canvases.at(-1);
    expect(whole).toMatchObject({ of: "copy", alpha: 1, mode: "source-over", clip: [40, 20, 200.4, 100, expect.any(Number)] });
    near(whole.corners, [[40, 20], [241, 20], [40, 120]]); // whole px, cut to the box by the clip
    expect(mixed.drawn.map(({ of, alpha, mode, on }) => [of, alpha, mode, on])).toEqual([
      ["picture", 0.7, "source-over", [201, 100]], ["by a", 0.3, "lighter", [201, 100]],
    ]);
    expect(mixed.drawn[1].corners).toEqual(mixed.drawn[0].corners);
    expect([mixed.width, mixed.height]).toEqual([0, 0]); // and let go of
  });

  it("mixed so takes a canvas of what of it is on the one it is drawn on, however large it is", async () => {
    const it = graded(pictureOf(), "a", 0.6);
    await made(it.ready());
    const target = canvas("target"); // 300 × 150, and moved, as one that is cut out of a layer's
    const ctx = target.getContext();
    ctx.setTransform(1, 0, 0, 1, -5000, -2000);
    const box = { x: 100, y: 0, width: 30000, height: 10000 };
    it.draw(ctx, box);
    const [[part], mixed] = [target.drawn, canvases.at(-1).drawn];
    near(part.corners, [[0, 0], [300, 0], [0, 150]]);
    expect(mixed.map(({ of, alpha, on }) => [of, alpha, on])).toEqual([["picture", 0.4, [300, 150]], ["by a", 0.6, [300, 150]]]);
    near(mixed[0].corners, [[-4900, -2000], [25100, -2000], [-4900, 8000]]);
    // None of it is on the canvas: none is made.
    const before = canvases.length;
    it.draw(ctx, { ...box, x: 5300 });
    expect([target.drawn.length, canvases.length, target.isLevel()]).toEqual([1, before, true]);
  });

  it("has its shape asked for alone without its LUT, in its crop and its corners", async () => {
    const it = graded(pictureOf(), "a", 0.3, { geometry: CUT, style: { radius: 50 } });
    await made(it.ready());
    const [seen] = drawnOf(it);
    const [shape, ...more] = drawnOf(it, BOX, { silhouette: true });
    expect([shape.of, shape.clip, more]).toEqual(["picture", seen.clip, []]);
  });
});

describe("a picture's grades", () => {
  it("are one for each LUT, whatever its strength, its crop, its corners and who asks", async () => {
    const picture = pictureOf();
    const all = [graded(picture, "a"), graded(picture, "a", 0.5), graded(picture, "a", 1, { geometry: CUT }), graded(picture, "a", 1, { style: { radius: 9 } })];
    const wait = Promise.all(all.map((one) => one.ready()));
    await made(wait);
    expect(await wait).toEqual([true, true, true, true]);
    expect(canvases).toHaveLength(1);
    await made(...all.map((one) => one.decode()));
    expect(canvases).toHaveLength(1);
    // Another picture's is its own.
    const other = graded(pictureOf(), "a");
    expect(other.isPending).toBe(true);
    await made(other.ready());
    expect(canvases).toHaveLength(2);
  });

  it("are of a copy no longer than 2048 px on the stage, and in a file of all of it: the stage has that then", async () => {
    const large = graded(pictureOf(6000, 3000), "a");
    const asked = large.ready();
    await Promise.resolve();
    expect(gradings).toMatchObject([{ id: "a", full: false, size: [2048, 1024] }]);
    await made(asked);
    expect(shownOf(large)).toEqual(["by a"]);
    const file = large.ready({ full: true });
    await Promise.resolve();
    expect(gradings).toMatchObject([{ id: "a", full: true, size: [6000, 3000] }]);
    expect(shownOf(large)).toEqual(["by a"]); // until it has come
    await made(file);
    expect(shownOf(large)).toEqual(["by a, all of it"]);
    await made(large.ready(), large.ready({ full: true }));
    expect(canvases).toHaveLength(2);
  });

  it("are the same one in a file where the picture is no larger than the stage's", async () => {
    const small = graded(pictureOf(2048, 700), "a");
    await made(small.ready());
    await made(small.ready({ full: true }));
    expect([canvases.length, shownOf(small)]).toEqual([1, ["by a"]]);
  });

  it("are on their way until they are there: drawn without, or with the LUT it had before", async () => {
    const picture = pictureOf();
    const [first, next] = [graded(picture, "a"), graded(picture, "b")];
    const asked = first.ready();
    expect([first.isPending, shownOf(first)]).toEqual([true, ["picture"]]);
    await made(asked);
    expect([first.isPending, shownOf(first)]).toEqual([false, ["by a"]]);
    const later = next.ready();
    expect([next.isPending, shownOf(next)]).toEqual([true, ["by a"]]);
    await made(later);
    expect([next.isPending, shownOf(next), shownOf(first)]).toEqual([false, ["by b"], ["by a"]]);
  });

  it("are kept of the last three LUTs: back to one of them makes none, back past them does", async () => {
    const picture = pictureOf();
    const by = (id) => made(graded(picture, id).ready());
    for (const id of ["a", "b", "c", "b", "a"]) await by(id);
    expect(canvases).toHaveLength(3);
    await by("d"); // in the place of c, which was asked for longest ago
    expect(["a", "b", "d", "c"].map((id) => graded(picture, id).isPending)).toEqual([false, false, false, true]);
    await by("c");
    expect(canvases).toHaveLength(5);
  });

  // A picture duplicated three times, a LUT for each: more than are kept.
  it("are each their own LUT's, of as many as there are of the picture", async () => {
    const picture = pictureOf();
    const four = ["a", "b", "c", "d"].map((id) => graded(picture, id));
    await made(...four.map((one) => one.ready({ full: true })));
    expect(four.map((one) => [one.isPending, ...shownOf(one)])).toEqual(["a", "b", "c", "d"].map((id) => [false, `by ${id}`]));
  });

  it("are kept of every LUT that one on the edit has, for its next strength too, until it is let go of", async () => {
    const picture = pictureOf();
    const ids = ["a", "b", "c", "d", "e"];
    const all = ids.map((id) => graded(picture, id));
    all.forEach((one) => one.hold());
    await made(...all.map((one) => one.ready()));
    const next = graded(picture, "a", 0.4);
    expect(next.isPending).toBe(false);
    next.hold();
    all[0].letGo();
    all[1].letGo();
    all[1].letGo(); // said twice is said once
    // b's was asked for longest ago but a's, and nobody has it now.
    expect(ids.map((id) => graded(picture, id).isPending)).toEqual([false, true, false, false, false]);
    next.letGo();
    expect(ids.map((id) => graded(picture, id).isPending)).toEqual([true, true, false, false, false]);
    expect(canvases).toHaveLength(5);
  });

  // 100 MP of them each: those past the last three go, whoever is on the edit.
  it("of all of a large picture are kept of the last three LUTs only, and the stage's beside them", async () => {
    const picture = pictureOf(6000, 3000);
    const ids = ["a", "b", "c", "d"];
    const all = ids.map((id) => graded(picture, id));
    all.forEach((one) => one.hold());
    await made(...all.map((one) => one.ready()));
    const files = all.map((one) => one.forFile());
    await made(...files.map((one) => one.ready({ full: true })));
    expect(files.flatMap(shownOf)).toEqual(ids.map((id) => `by ${id}, all of it`));
    expect(all.flatMap(shownOf)).toEqual(["by a", "by b, all of it", "by c, all of it", "by d, all of it"]);
  });

  it("are, in a file, its own: made whole, whatever becomes of the stage's; without one nothing is drawn", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    versions.a = 1;
    const picture = pictureOf(6000, 3000);
    const stage = graded(picture, "a", 0.5);
    const file = stage.forFile();
    expect(file).toMatchObject({ naturalWidth: 6000, naturalHeight: 3000, isPending: true });
    await made(stage.ready());
    expect(() => drawnOf(file)).toThrow("not been applied");
    // Its shape has nothing of the LUT.
    expect(drawnOf(file, BOX, { silhouette: true }).map(({ of }) => of)).toEqual(["picture"]);
    const asked = file.ready({ full: true });
    await Promise.resolve();
    expect(gradings).toMatchObject([{ full: true, size: [6000, 3000] }]);
    await made(asked);
    // Replaced between two strips of the same file: all of it is by one.
    versions.a = 2;
    await file.ready({ full: true });
    expect(gradings).toEqual([]);
    const before = canvases.length;
    expect([file.isPending, drawnOf(file).length]).toEqual([false, 1]);
    expect(canvases[before].drawn.map(({ of }) => of)).toEqual(["picture", "by a1, all of it"]);
    expect(stage.isPending).toBe(true);
  });

  it("are made again for a LUT whose file was replaced: drawn with the one before until then, at another strength too", async () => {
    versions.a = 1;
    const picture = pictureOf();
    await made(graded(picture, "b").ready());
    const it = graded(picture, "a");
    await made(it.ready());
    await made(graded(picture, "c").ready()); // the last that was asked for
    versions.a = 2;
    expect([it.isPending, shownOf(it)]).toEqual([true, ["by a1"]]);
    const next = graded(picture, "a", 1, { style: { radius: 9 } });
    expect([next.isPending, shownOf(next)]).toEqual([true, ["by a1"]]);
    const asked = it.ready();
    await Promise.resolve();
    expect([gradings.length, next.isPending, shownOf(next)]).toEqual([1, true, ["by a1"]]);
    await made(asked);
    expect([it.isPending, shownOf(it), next.isPending, shownOf(next)]).toEqual([false, ["by a2"], false, ["by a2"]]);
    expect(canvases).toHaveLength(4);
  });

  it("by a file that is replaced as they are made are drawn until those by the one after are there", async () => {
    versions.a = 1;
    const it = graded(pictureOf(), "a");
    const first = it.ready();
    await Promise.resolve();
    versions.a = 2;
    const second = it.ready();
    await Promise.resolve();
    gradings.shift().done();
    await first;
    expect([it.isPending, shownOf(it)]).toEqual([true, ["by a1"]]);
    gradings.shift().done();
    await second;
    expect([it.isPending, shownOf(it)]).toEqual([false, ["by a2"]]);
  });

  it("that could not be made are asked for again once the LUT's file is another", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    versions.a = 1;
    const it = graded(pictureOf(), "a");
    await made(it.ready());
    versions.a = 2;
    const asked = it.ready();
    await Promise.resolve();
    gradings.shift().fail();
    await asked;
    expect([it.isPending, shownOf(it)]).toEqual([false, ["picture"]]);
    versions.a = 3;
    expect(it.isPending).toBe(true);
    await made(it.ready());
    expect(shownOf(it)).toEqual(["by a3"]);
  });

  it("that could not be made are asked for again once the LUT is back, its file as it was", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const it = graded(pictureOf(), "a");
    const asked = it.ready();
    await Promise.resolve();
    gradings.shift().fail();
    await asked;
    expect([it.isPending, shownOf(it)]).toEqual([false, ["picture"]]);
    lutsReplaced();
    expect(it.isPending).toBe(true);
    await made(it.ready());
    expect(shownOf(it)).toEqual(["by a"]);
  });

  it("for a file are of all of a picture that a canvas holds, and of as much of a larger one as it does", async () => {
    const [w, h] = [21200, 14200]; // past 268,435,456 px
    const it = graded(pictureOf(w, h), "a").forFile();
    const asked = it.ready({ full: true });
    await Promise.resolve();
    await Promise.resolve();
    const [{ size: [width, height] }] = gradings;
    expect(width * height).toBeLessThanOrEqual(16384 * 16384);
    expect(width * height).toBeGreaterThan(16384 * 16384 * 0.999);
    expect(width / height).toBeCloseTo(w / h, 3);
    await made(asked);
  });

  it("are asked for by who listens for a LUT's file to be replaced, until they no longer do", () => {
    const heard = vi.fn();
    const stop = onLutsReplaced(heard);
    lutsReplaced();
    stop();
    lutsReplaced();
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("hold no pixels of what they were worked on: the copy in memory is let go of, and one that failed", async () => {
    const [memory, copies] = [[], () => canvases.map(({ width, height }) => [width, height])];
    gradePicturesWith(async (copy, id) => {
      if (id === "broken") throw new Error("no such file");
      memory.push(Object.assign(canvas("in memory"), { width: copy.width, height: copy.height }));
      return memory.at(-1);
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const picture = pictureOf();
    await graded(picture, "a").ready();
    await graded(picture, "broken").ready();
    expect(memory.map(({ width, height }) => [width, height])).toEqual([[0, 0]]);
    expect(copies()).toEqual([[900, 300], [0, 0]]);
  });

  it("that can't be made leave it as it is on the stage, and are tried again by who asks next", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const picture = pictureOf();
    await made(graded(picture, "a").ready());
    const it = graded(picture, "gone");
    const asked = it.ready();
    await Promise.resolve();
    gradings.shift().fail();
    expect(await asked).toBe(true);
    // Not with the LUT before it, which is not to come; and nobody waits for it.
    expect([it.isPending, shownOf(it)]).toEqual([false, ["picture"]]);
    expect(warn).toHaveBeenCalledTimes(1);
    await made(it.ready());
    expect(shownOf(it)).toEqual(["by gone"]);
  });

  it("that can't be made keep a file from being made", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const it = graded(pictureOf(), "gone");
    const [stage, file] = [it.ready(), it.ready({ full: true })];
    const refused = expect(file).rejects.toThrow("no such file");
    await Promise.resolve();
    gradings.forEach(({ fail }) => fail());
    await refused;
    expect(await stage).toBe(true);
    gradePicturesWith(null); // no LUT tool here
    await expect(it.ready({ full: true })).rejects.toThrow();
    expect(await it.ready()).toBe(true);
  });
});
