import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { deepFreeze, docEquals, validateDoc } from "../../../../shared/editDocument.mjs";
import { geometryFromLegacy, mirrorGeometry, turnGeometry } from "../../../../shared/editGeometry.mjs";
import { aspectCrop } from "../state/cropGestures";
import {
  backgroundMode, isOfPhoto, lutOf, sameEditAs, sameEditState, sameFill, sameGeometryAs, sameOutputShape,
  setBackground, setCrop, setFill, setLut, setMargins, setPhotoStyle, setRatio,
} from "./canvasCommands";
import { boardOf, featherOf, frameOf, patchBoard, patchFeather, patchPhoto, photoOf, setGeometry, setNodeFields } from "./commands";
import { UPRIGHT, blankDoc, photoDoc } from "./photoDoc";
import { framed } from "./testing/boardEdit";

const lut = (patch, file) => ({ id: "lut", kind: "lut", v: 1, enabled: true, mask: null, strength: 0.8, lut: { id: "a", name: "A", hash: null, input: "display", ...file }, ...patch });

describe("lutOf", () => {
  it("is what the photo is graded with", () => {
    expect(lutOf([lut()])).toStrictEqual({ id: "a", name: "A", strength: 0.8 });
    expect(lutOf([lut({}, { hash: "h" })])).toStrictEqual({ id: "a", name: "A", strength: 0.8, hash: "h" });
  });

  it("is the first that is on, whatever else there is", () => {
    const others = [{ id: "x", kind: "levels", enabled: true, strength: 1 }, lut({ enabled: false }), lut({ lut: undefined })];
    expect(lutOf([...others, lut({}, { id: "b", name: "B" }), lut()])).toStrictEqual({ id: "b", name: "B", strength: 0.8 });
    expect(lutOf(others)).toBe(null);
    expect(lutOf([])).toBe(null);
  });

  it("is the same object for the same adjustments", () => {
    const adjustments = deepFreeze([lut()]);
    expect(lutOf(adjustments)).toBe(lutOf(adjustments));
    expect(lutOf([...adjustments])).not.toBe(lutOf(adjustments));
  });
});

describe("a background", () => {
  it.each([
    ["none", null, null, false],
    ["none said", undefined, null, false],
    ["a colour", { color: "#ffffff", kind: "solid" }, "solid", false],
    ["a gradient", { gradient: {}, kind: "gradient" }, "gradient", false],
    ["the photo's colours", { kind: "derived", from: "photo", mode: "palette" }, "palette", true],
    ["the photo, soft", { blur: 40, kind: "derived", from: "photo", mode: "blur" }, "blur", true],
    // What a colour keeps of what it was before says nothing of what it is.
    ["a colour that was a gradient", { gradient: {}, color: "#ffffff", kind: "solid" }, "solid", false],
  ])("%s", (_what, fill, mode, ofPhoto) => {
    expect(backgroundMode(fill)).toBe(mode);
    expect(isOfPhoto(fill)).toBe(ofPhoto);
  });
});

const GRADIENT = { from: "#000000", to: "#ffffff", fromOpacity: 100, toOpacity: 50, angle: 90, stops: [{ pos: 0, color: "#000000", opacity: 100 }, { pos: 1, color: "#ffffff", opacity: 50 }] };
const SOLID = { color: "#ffffff", kind: "solid" };
const PALETTE = { color: "#ffffff", kind: "derived", from: "photo", mode: "palette" };
const BLUR = { blur: 50, kind: "derived", from: "photo", mode: "blur" };

describe("sameFill", () => {
  // Both ways round.
  const expectSame = (same, a, b, expected, what) => {
    expect(same(a, b), what).toBe(expected);
    expect(same(b, a), what).toBe(expected);
  };

  it("is by what it is, and by all it keeps", () => {
    expectSame(sameFill, SOLID, { ...SOLID }, true);
    const others = { kind: "gradient", color: "#000000", blur: 20, angle: 45, gradient: GRADIENT };
    for (const [key, value] of Object.entries(others)) expectSame(sameFill, SOLID, { ...SOLID, [key]: value }, false, key);
    expectSame(sameFill, { ...SOLID, gradient: GRADIENT }, { ...SOLID, gradient: structuredClone(GRADIENT) }, true);
  });

  it("made of the photo is by what is made of it, whichever photo it says", () => {
    expectSame(sameFill, PALETTE, { ...PALETTE, from: "another" }, true);
    expectSame(sameFill, PALETTE, { ...PALETTE, mode: "blur" }, false);
    expectSame(sameFill, PALETTE, SOLID, false);
  });

  it("is of none and none, and of nothing else", () => {
    expectSame(sameFill, null, undefined, true);
    expectSame(sameFill, SOLID, null, false);
  });
});

// ── What sets it ─────────────────────────────────────────────────────────────

const S1 = { w: 6048, h: 4024 };
const PAD = { top: 0.1, right: 0.2, bottom: 0.3, left: 0.4 };
const NO_PAD = { top: 0, right: 0, bottom: 0, left: 0 };
const LUT = { id: "k", name: "K", strength: 0.4 };
const boxOf = (cx, cy, w, h) => ({ cx, cy, w, h });
const cropped = (crop, more) => ({ ...UPRIGHT, crop, ...more });

// Frozen through and through: what wrote in one would throw. And sound.
function checked(doc) {
  expect(validateDoc(doc)).toEqual([]);
  return deepFreeze(doc);
}
const blank = checked(blankDoc({ s1: S1, source: { assetId: 1, path: "/a.jpg" } }));
const EVERYTHING = checked(photoDoc({
  s1: S1, source: { assetId: 1, path: "/a.jpg" },
  photo: { geometry: cropped(boxOf(0.52, 0.47, 0.5, 0.5), { angle: 7 }), adjustments: [lut({ strength: LUT.strength }, { id: "k", name: "K", hash: "h" })], style: { radius: 3, shadow: 4 } },
  size: { pad: PAD, aspect: "4:5" },
  artboard: { fill: BLUR, slices: { kind: "row", aspectKey: "1:1", custom: { w: 3, h: 4 }, count: 3, auto: false, region: { x: 0.1, y: 0.2, w: 0.5, h: 0.6 } } },
}));

const changedKeys = (before, after) => Object.keys({ ...before, ...after }).filter((key) => before[key] !== after[key]).sort();
const geometryIn = (doc) => photoOf(doc).geometry;
const lutIn = (doc) => lutOf(photoOf(doc).adjustments);
const withCrop = (geometry) => (doc, head) => setCrop(doc, geometry, { head });

// [what, the command with another value, with the one EVERYTHING has said otherwise,
//  what of the photo and of the artboard is another object, what is there then]
const COMMANDS = [
  ["the LUT", (doc, head) => setLut(doc, { ...LUT, strength: 0.41 }, head), (doc, head) => setLut(doc, { ...LUT, name: "K2" }, head), ["adjustments"], ["children"], (doc) => expect(lutIn(doc)).toEqual({ ...LUT, strength: 0.41 })],
  ["no LUT", (doc, head) => setLut(doc, null, head), (doc, head) => setLut(doc, { ...LUT, hash: "another" }, head), ["adjustments"], ["children"], (doc) => expect(photoOf(doc).adjustments).toEqual([])],
  ["the margins", (doc, head) => setMargins(doc, { ...PAD, top: 0.5 }, head), (doc, head) => setMargins(doc, { ...PAD }, head), [], ["size"], (doc) => expect(boardOf(doc).size).toEqual({ ...boardOf(EVERYTHING).size, pad: { ...PAD, top: 0.5 } })],
  ["the ratio", (doc, head) => setRatio(doc, { w: 5, h: 4 }, head), (doc, head) => setRatio(doc, { w: 4, h: 5 }, head), [], ["size"], (doc) => expect(boardOf(doc).size).toEqual({ ...boardOf(EVERYTHING).size, aspect: { w: 5, h: 4 } })],
  ["no ratio", (doc, head) => setRatio(doc, null, head), (doc, head) => setRatio(doc, "4:5", head), [], ["size"], (doc) => expect(boardOf(doc).size.aspect).toBe(null)],
  ["the background", (doc, head) => setFill(doc, { kind: "gradient", gradient: GRADIENT }, head), (doc, head) => setFill(doc, { ...BLUR, gradient: null, from: "another" }, head), [], ["fill"], (doc) => expect(boardOf(doc).fill).toEqual({ kind: "gradient", gradient: GRADIENT })],
  ["no background", (doc, head) => setFill(doc, null, head), (doc, head) => setFill(doc, { ...BLUR }, head), [], ["fill"], (doc) => expect(boardOf(doc).fill).toBe(null)],
  ["the photo's corners", (doc, head) => setPhotoStyle(doc, { radius: 9, shadow: 4 }, head), (doc, head) => setPhotoStyle(doc, { radius: 3, shadow: 4, innerBorderWidth: 0, name: "soft" }, head), ["style"], ["children"], (doc) => expect(photoOf(doc).style).toEqual({ radius: 9, shadow: 4 })],
  ["no style", (doc, head) => setPhotoStyle(doc, null, head), (doc, head) => setPhotoStyle(doc, { radius: 3, shadow: 4 }, head), ["style"], ["children"], (doc) => expect(photoOf(doc).style).toBe(null)],
  ["the angle", withCrop(cropped(boxOf(0.5, 0.5, 0.7, 0.7), { angle: 3 })), withCrop(structuredClone(geometryIn(EVERYTHING))), ["geometry"], ["children"], (doc) => expect(geometryIn(doc)).toEqual(cropped(boxOf(0.5, 0.5, 0.7, 0.7), { angle: 3 }))],
  ["a turn", withCrop(turnGeometry(geometryIn(EVERYTHING), 1)), withCrop(turnGeometry(turnGeometry(geometryIn(EVERYTHING), 1), -1)), ["geometry"], ["children"], (doc) => expect(geometryIn(doc)).toEqual(turnGeometry(geometryIn(EVERYTHING), 1))],
  ["the ratio of the crop", withCrop({ ...geometryIn(EVERYTHING), aspect: "1:1" }), withCrop({ ...structuredClone(geometryIn(EVERYTHING)), overflow: true }), ["geometry"], ["children"], (doc) => expect(geometryIn(doc)).toEqual({ ...geometryIn(EVERYTHING), aspect: "1:1" })],
];

describe.each(COMMANDS)("%s", (_what, change, again, ofPhoto, ofBoard, expectThere) => {
  it("is set, and nothing else is another object", () => {
    const out = checked(change(EVERYTHING, null));
    expectThere(out);
    expect(changedKeys(photoOf(EVERYTHING), photoOf(out))).toEqual(ofPhoto);
    expect(changedKeys(boardOf(EVERYTHING), boardOf(out))).toEqual(ofBoard);
    expect(change(EVERYTHING, EVERYTHING)).toEqual(out);
    expect(change(out, EVERYTHING)).toBe(out);
  });

  it("as it is there, however it is said, is no change", () => {
    expect(again(EVERYTHING, null)).toBe(EVERYTHING);
    expect(again(EVERYTHING, blank)).toBe(EVERYTHING);
  });

  it("as the step has it is the step's very object", () => {
    const back = again(change(EVERYTHING, EVERYTHING), EVERYTHING);
    expect(changedKeys(photoOf(EVERYTHING), photoOf(back))).toEqual([]);
    expect(changedKeys(boardOf(EVERYTHING), boardOf(back))).toEqual(ofPhoto.length ? ["children"] : []);
    expect(docEquals(back, EVERYTHING)).toBe(true);
  });

  it("is what there is, whatever the step calls the same", () => {
    const [one, other] = [change(EVERYTHING, null), change(structuredClone(EVERYTHING), null)];
    expect(change(one, other)).toBe(one);
  });
});

// A slider let go of where it was is no step only where the command is told what the step has.
// What the editor gives them no unit test runs, so it is read.
it("each is given the step's document by the editor and its hooks", () => {
  const COMPONENTS = new URL("../../", import.meta.url);
  const hooks = readdirSync(new URL("editor/state/", COMPONENTS)).filter((name) => /^[^.]+\.js$/.test(name));
  const calls = ["EditorOverlay.jsx", ...hooks.map((name) => `editor/state/${name}`)].flatMap((path) => (
    readFileSync(new URL(path, COMPONENTS), "utf8").match(/\bset(Margins|Ratio|Background|Fill|PhotoStyle|Lut|Crop)\(doc,.*/g) ?? []));
  expect(calls.map((call) => call.split("(")[0])).toEqual(expect.arrayContaining(["setMargins", "setRatio", "setBackground", "setFill", "setPhotoStyle", "setCrop"]));
  expect(calls.filter((call) => !/\bhead\b/.test(call))).toEqual([]);
});

describe("a LUT", () => {
  it("has no hash of its file until it is saved, and keeps the one it is given", () => {
    const [made] = photoOf(setLut(blank, LUT)).adjustments;
    expect(made).toEqual(lut({ strength: 0.4 }, { id: "k", name: "K" }));
    const stronger = setLut(EVERYTHING, { ...lutIn(EVERYTHING), strength: 1 });
    expect(photoOf(stronger).adjustments).toEqual([lut({ strength: 1 }, { id: "k", name: "K", hash: "h" })]);
    expect(lutIn(stronger)).toEqual({ ...LUT, strength: 1, hash: "h" });
  });

  it("is an edit by its strength and by which it is", () => {
    for (const other of [{ ...LUT, id: "l" }, { ...LUT, strength: 0.4 + 2 ** -50 }]) expect(setLut(EVERYTHING, other)).not.toBe(EVERYTHING);
  });
});

describe("the margins and the ratio", () => {
  it("are of the step's own size once both are again, and not of another target's", () => {
    const { size } = boardOf(EVERYTHING);
    const away = setRatio(setMargins(EVERYTHING, NO_PAD), null);
    const half = setMargins(away, { ...PAD }, EVERYTHING);
    expect(boardOf(half).size.pad).toBe(size.pad);
    expect(boardOf(half).size.aspect).toBe(null);
    expect(boardOf(setRatio(half, { w: 4, h: 5 }, EVERYTHING)).size).toBe(size);
    const elsewhere = patchBoard(half, { size: { ...boardOf(half).size, target: "another" } });
    expect(boardOf(setRatio(elsewhere, "4:5", EVERYTHING)).size).toEqual({ ...size, target: "another" });
  });

  it("an edge that is not said is none", () => {
    expect(setMargins(blank, {})).toBe(blank);
    expect(setMargins(EVERYTHING, { top: 0.1 })).not.toBe(EVERYTHING);
  });

  // It is the same ratio in words or in numbers, and the way it is stored is left alone.
  it("a ratio is the same in words and in numbers", () => {
    const having = (aspect) => setRatio(blank, aspect);
    expect(setRatio(having({ w: 4, h: 5 }), "4:5")).toEqual(having({ w: 4, h: 5 }));
    expect(boardOf(setMargins(having({ w: 4, h: 5 }), PAD)).size.aspect).toEqual({ w: 4, h: 5 });
    for (const other of ["5:4", null]) expect(boardOf(setRatio(having({ w: 4, h: 5 }), other)).size.aspect).toBe(other);
    expect(boardOf(setRatio(having({ w: 4, h: 5 }), undefined)).size.aspect).toBe(null);
  });
});

describe("a background that is set", () => {
  // The recipe is text: what is written has one order, whoever made it.
  it.each([
    [{ kind: "solid", color: "#111111" }, '{"color":"#111111","kind":"solid"}'],
    [{ kind: "derived", from: "photo", mode: "blur", blur: 20 }, '{"blur":20,"kind":"derived","from":"photo","mode":"blur"}'],
    [{ mode: "palette", kind: "derived", color: "#111111" }, '{"color":"#111111","kind":"derived","from":"photo","mode":"palette"}'],
    // What another kind has left on it says nothing of what a colour is of.
    [{ ...BLUR, kind: "solid", color: "#111111" }, '{"blur":50,"color":"#111111","kind":"solid"}'],
  ])("%j has what it is last", (fill, text) => {
    expect(JSON.stringify(boardOf(setFill(blank, fill)).fill)).toBe(text);
  });

  const margins = (doc) => boardOf(doc).size.pad;
  const EVEN = { top: 0.08, right: 0.08, bottom: 0.08, left: 0.08 };
  const STYLE = { radius: 15, shadow: 45 };
  const on = (fill, { pad = NO_PAD, style = null } = {}) => setPhotoStyle(setMargins(setFill(blank, fill), pad), style);

  it("made from the photo has a margin, corners and a shadow, where there were none", () => {
    for (const before of [null, SOLID]) {
      const out = checked(setBackground(on(before), BLUR));
      expect([boardOf(out).fill, margins(out), photoOf(out).style]).toEqual([BLUR, EVEN, STYLE]);
    }
  });

  it("keeps a margin there is, and a style there is", () => {
    const bar = { top: 0, right: 0, bottom: 0.122, left: 0 };
    const of = (doc) => [margins(doc), photoOf(doc).style];
    expect(of(setBackground(on(SOLID, { pad: bar }), BLUR))).toEqual([bar, STYLE]);
    expect(of(setBackground(on(SOLID, { pad: bar, style: { radius: 0, shadow: 20 } }), BLUR))).toEqual([bar, { radius: 0, shadow: 20 }]);
    expect(of(setBackground(on(SOLID, { style: { radius: 3, shadow: 0 } }), BLUR))).toEqual([EVEN, { radius: 3, shadow: 0 }]);
  });

  it("from one made from the photo to another, and to a colour, is the background alone", () => {
    for (const [before, fill] of [[BLUR, PALETTE], [BLUR, SOLID], [SOLID, { ...SOLID, color: "#000000" }], [BLUR, null]]) {
      expect(setBackground(on(before), fill)).toEqual(on(fill));
    }
  });

  it("does not count a ratio as a margin", () => {
    const out = setBackground(setRatio(blank, "1:1"), BLUR);
    expect(boardOf(out).size).toMatchObject({ aspect: "1:1", pad: EVEN });
  });

  it("goes by the margins and the background a template has", () => {
    for (const [id, pad, style] of [["overlay-exif", EVEN, STYLE], ["bar-id", null, STYLE], ["blur-card", null, null]]) {
      const { doc } = framed(id);
      const out = setBackground(doc, BLUR);
      expect([margins(out), photoOf(out).style], id).toEqual([pad ?? margins(doc), style ?? photoOf(doc).style]);
    }
  });

  it("there and back is the step's: the background, the margins and the style", () => {
    const step = setBackground(blank, BLUR);
    const away = setPhotoStyle(setMargins(setFill(step, SOLID, step), NO_PAD, step), null, step);
    expect(changedKeys(boardOf(step), boardOf(setBackground(away, { ...BLUR }, step)))).toEqual(["children"]);
    expect(changedKeys(photoOf(step), photoOf(setBackground(away, { ...BLUR }, step)))).toEqual([]);
  });
});

// ── The crop ─────────────────────────────────────────────────────────────────

describe("a crop", () => {
  const CROP = boxOf(0.4, 0.5, 0.3, 0.6);
  const doc = setGeometry(blank, cropped(CROP));

  it("is an edit by any of its four numbers, to the last digit", () => {
    expect(setCrop(doc, cropped({ ...CROP }))).toBe(doc);
    for (const key of Object.keys(CROP)) {
      const other = setCrop(doc, cropped({ ...CROP, [key]: CROP[key] + 2 ** -50 }));
      expect(other, key).not.toBe(doc);
      expect(geometryIn(other).crop[key], key).toBe(CROP[key] + 2 ** -50);
    }
  });

  it("of a ratio of its own is an edit by either of its numbers", () => {
    const own = setGeometry(blank, cropped(CROP, { aspect: "custom", customAspect: { w: 1, h: 2.35 } }));
    expect(setCrop(own, structuredClone(geometryIn(own)))).toBe(own);
    for (const customAspect of [{ w: 1, h: 2.4 }, { w: 2, h: 2.35 }]) expect(geometryIn(setCrop(own, { ...geometryIn(own), customAspect })).customAspect).toEqual(customAspect);
  });

  it("while it is the same, is the same object", () => {
    const { crop } = geometryIn(EVERYTHING);
    for (const patch of [{ angle: 5 }, { aspect: "1:1" }, { orient: { q: 1, flop: false } }]) {
      expect(geometryIn(setCrop(EVERYTHING, { ...geometryIn(EVERYTHING), crop: { ...crop }, ...patch })).crop).toBe(crop);
    }
  });

  it("leaves the slices, and what else is on the photo and the artboard", () => {
    const edit = framed("bar-id");
    const before = patchFeather(edit.doc, 0.3);
    const out = setCrop(before, cropped(CROP));
    expect([frameOf(out), boardOf(out).slices, featherOf(out)]).toEqual([frameOf(before), boardOf(before).slices, 0.3]);
    expect(frameOf(out)).toBe(frameOf(before));
    expect(boardOf(setCrop(EVERYTHING, cropped(CROP))).slices).toBe(boardOf(EVERYTHING).slices);
  });
});

// What it began with, over whatever an undo or another edit in the middle of the drag made.
describe("a crop that is dragged", () => {
  const BOX = boxOf(0.5, 0.5, 0.3, 0.3);
  const dragged = { ...geometryIn(EVERYTHING), crop: BOX };
  const meanwhile = setLut(setPhotoStyle(setFill(setRatio(setMargins(EVERYTHING, NO_PAD), null), SOLID), null), null);

  it("has all of the photo and the canvas it began with", () => {
    const out = checked(setCrop(meanwhile, dragged, { from: EVERYTHING }));
    expect(out).toEqual(setGeometry(EVERYTHING, dragged));
    // As the step has it, the step's.
    const again = setCrop(meanwhile, dragged, { from: structuredClone(EVERYTHING), head: EVERYTHING });
    expect(changedKeys(boardOf(EVERYTHING), boardOf(again))).toEqual(["children"]);
    expect(changedKeys(photoOf(EVERYTHING), photoOf(again))).toEqual(["geometry"]);
  });

  it("where nothing else was done is the crop alone", () => {
    const out = setCrop(EVERYTHING, dragged, { from: EVERYTHING });
    expect(changedKeys(boardOf(EVERYTHING), boardOf(out))).toEqual(["children"]);
    expect(changedKeys(photoOf(EVERYTHING), photoOf(out))).toEqual(["geometry"]);
    expect(setCrop(out, structuredClone(geometryIn(EVERYTHING)), { from: EVERYTHING, head: EVERYTHING })).toEqual(EVERYTHING);
  });

  it("leaves the camera, the slices and what is on them as they are by now", () => {
    const { doc } = framed("camera-screen");
    const by = setNodeFields(doc, frameOf(doc).id, { params: { mockup: { ...frameOf(doc).params.mockup, reflection: true } } });
    const now = patchFeather(patchBoard(by, { slices: boardOf(EVERYTHING).slices }), 0.3);
    const out = setCrop(now, cropped(BOX), { from: doc });
    expect(frameOf(out)).toBe(frameOf(now));
    expect([boardOf(out).slices, featherOf(out)]).toEqual([boardOf(now).slices, 0.3]);
  });
});

// An agent's crop may leave the photo (docFromAgentRecipe's `overflow`), and stays where it
// is for as long as no tool has made another of it: validateDoc refuses one out there that
// may not be.
describe("a crop out past the photo", () => {
  // The numbers of a run, the same in every run.
  let seed;
  const random = () => {
    seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x297a2d39) | 0;
    return ((seed ^ (seed >>> 13)) >>> 0) / 2 ** 32;
  };
  const between = (from, to) => from + random() * (to - from);
  const outOf = (patch) => ({ ...geometryFromLegacy(patch), overflow: true });
  const whole = setLut(blank, LUT);
  const OUT = outOf({ normalizedCrop: { x: -0.1, y: 0.2, width: 0.7, height: 0.9 } });
  const at = (geometry) => setGeometry(whole, geometry);
  // As a tool gives it: it knows nothing of `overflow`.
  const given = (geometry) => ({ ...structuredClone(geometry), overflow: false });

  it("is the same crop of a sound document, whatever else is written, for any crop and angle", () => {
    seed = 7;
    const others = [
      (doc) => setMargins(doc, { top: 0, right: 0, bottom: 0.2, left: 0 }),
      (doc) => setLut(doc, null),
      (doc) => setCrop(doc, { ...given(geometryIn(doc)), aspect: "1:1" }),
    ];
    let out = 0;
    for (let i = 0; i < 300; i += 1) {
      const [width, height] = [between(0.05, 1.3), between(0.05, 1.3)];
      const tools = geometryFromLegacy({
        quarterTurns: Math.floor(between(0, 4)), flipX: random() < 0.5, freeAngle: random() < 0.4 ? 0 : between(-45, 45),
        normalizedCrop: random() < 0.2 ? null : { x: between(-0.3, 0.8), y: between(-0.3, 0.8), width, height },
      });
      const doc = at({ ...tools, overflow: true });
      out += validateDoc(at(tools)).length ? 1 : 0;
      // As it is, copied (a drag's), and with something else changed: with the document and
      // its geometry the head's or not.
      expect(setCrop(doc, given(geometryIn(doc)), { head: doc })).toBe(doc);
      const next = others[i % 3](doc);
      expect(geometryIn(next)).toEqual({ ...geometryIn(doc), aspect: i % 3 === 2 ? "1:1" : "free" });
      expect(geometryIn(next).crop).toBe(geometryIn(doc).crop);
    }
    expect(out).toBeGreaterThan(200); // most are out past the photo
  });

  it("is inside, and may not leave, once a tool has made another of it", () => {
    const doc = at(OUT);
    const moved = setCrop(doc, { ...given(OUT), crop: boxOf(0.4, 0.5, 0.7, 0.9) }, { head: doc });
    expect(geometryIn(moved).overflow).toBe(false);
    // Straightened alone, it is as much another one.
    const small = at(outOf({ freeAngle: 3, normalizedCrop: { x: 0.3, y: 0.3, width: 0.3, height: 0.3 } }));
    expect(geometryIn(setCrop(small, { ...given(geometryIn(small)), angle: 4 }, { head: small })).overflow).toBe(false);
  });

  it("may again where it is the head's, or the one a drag began on", () => {
    const doc = at(OUT);
    const moved = setCrop(doc, { ...given(OUT), crop: boxOf(0.4, 0.5, 0.7, 0.9) }, { head: doc });
    expect(geometryIn(setCrop(moved, given(OUT), { head: doc }))).toBe(geometryIn(doc));
    expect(geometryIn(setCrop(moved, given(OUT), { head: whole, from: doc }))).toEqual(OUT);
    expect(geometryIn(setCrop(moved, given(OUT), { head: whole })).overflow).toBe(false);
  });

  it("carried over to another rendition is the one it was, of that rendition's fractions", () => {
    const crop = { ...OUT.crop, cy: 0.67, h: 0.95 };
    expect(geometryIn(setCrop(at(OUT), { ...given(OUT), crop }, { carried: true }))).toEqual({ ...OUT, crop });
    expect(geometryIn(setCrop(whole, { ...given(OUT), crop }, { carried: true })).overflow).toBe(false);
  });
});

// ── Whether two edits are alike ──────────────────────────────────────────────

describe("the geometry of another edit", () => {
  const GEOMETRY = cropped(boxOf(0.4, 0.5, 0.3, 0.6), { orient: { q: 1, flop: true }, angle: 12, aspect: "custom", customAspect: { w: 1, h: 2.35 } });

  it("is the same by all it says, but not by whether it may leave the photo", () => {
    expect(sameGeometryAs(GEOMETRY, structuredClone(GEOMETRY))).toBe(true);
    expect(sameGeometryAs(GEOMETRY, { ...GEOMETRY, overflow: true })).toBe(true);
    const others = { orient: { q: 3, flop: true }, angle: 11, crop: boxOf(0.4, 0.5, 0.3, 0.6 + 2 ** -50), aspect: "1:1", customAspect: { w: 1, h: 2.4 } };
    for (const [key, value] of Object.entries(others)) {
      expect(sameGeometryAs(GEOMETRY, { ...GEOMETRY, [key]: value }), key).toBe(false);
      expect(sameGeometryAs({ ...GEOMETRY, [key]: value }, GEOMETRY), key).toBe(false);
    }
  });

  it("set, is the crop panel's Reset: the rest stays the same objects", () => {
    const edited = setGeometry(EVERYTHING, GEOMETRY);
    const reset = setCrop(edited, geometryIn(blank));
    expect(geometryIn(reset)).toEqual(UPRIGHT);
    expect(changedKeys(photoOf(edited), photoOf(reset))).toEqual(["geometry"]);
    expect(changedKeys(boardOf(edited), boardOf(reset))).toEqual(["children"]);
    expect(setCrop(reset, geometryIn(blank))).toBe(reset);
  });

  it("is, of a photo nothing is done to, all of it, and in no ratio", () => {
    expect(geometryIn(blank)).toMatchObject({ orient: { q: 0, flop: false }, angle: 0, crop: boxOf(0.5, 0.5, 1, 1), aspect: "free", customAspect: null });
  });

  it("is a change by any one of its slots", () => {
    for (const slot of ["orient", "angle", "crop", "aspect", "customAspect"]) {
      const edited = setGeometry(EVERYTHING, { ...geometryIn(blank), [slot]: GEOMETRY[slot] });
      const reset = setCrop(edited, geometryIn(blank));
      expect(reset, slot).not.toBe(edited);
      expect(geometryIn(reset), slot).toEqual(UPRIGHT);
      expect(changedKeys(photoOf(edited), photoOf(reset)), slot).toEqual(["geometry"]);
      expect(changedKeys(boardOf(edited), boardOf(reset)), slot).toEqual(["children"]);
    }
  });

  // A RAW's other rendition can be of another shape: what the photo was opened with is its crop
  // carried over then, and no longer all of the picture.
  it("is of the crop it was opened with, not of a whole one", () => {
    const carried = cropped(boxOf(0.5, 0.5, 1, 0.96));
    expect(geometryIn(setCrop(setGeometry(EVERYTHING, GEOMETRY), carried)).crop).toEqual(carried.crop);
    expect(setCrop(blank, carried)).not.toBe(blank);
  });
});

describe("the very same photo and artboard", () => {
  const { doc } = framed("camera-screen");
  const mockupWith = (patch) => setNodeFields(doc, frameOf(doc).id, { params: { mockup: { ...frameOf(doc).params.mockup, ...patch } } });

  it("is whatever is on them", () => {
    expect(sameEditState(doc, doc)).toBe(true);
    expect(sameEditState(doc, setNodeFields(doc, frameOf(doc).id, { locked: true }))).toBe(true);
    expect(sameEditState(doc, patchFeather(doc, 0.3))).toBe(true);
    expect(sameEditState(EVERYTHING, patchBoard(EVERYTHING, { slices: null, name: "b" }))).toBe(true);
    // Two that are graded with nothing, each in its own way of saying so.
    expect(sameEditState(blank, patchPhoto(blank, { adjustments: [] }))).toBe(true);
  });

  it("is no other object of any of it, though it says the same", () => {
    const others = [
      ...COMMANDS.map(([, change]) => change(EVERYTHING, null)),
      ...["geometry", "style", "adjustments"].map((key) => patchPhoto(EVERYTHING, { [key]: structuredClone(photoOf(EVERYTHING)[key]) })),
      ...["size", "fill"].map((key) => patchBoard(EVERYTHING, { [key]: structuredClone(boardOf(EVERYTHING)[key]) })),
    ];
    for (const other of others) {
      expect(sameEditState(EVERYTHING, other)).toBe(false);
      expect(sameEditState(other, EVERYTHING)).toBe(false);
    }
    expect(sameEditState(doc, mockupWith({ reflection: !frameOf(doc).params.mockup.reflection }))).toBe(false);
    expect(sameEditState(doc, setNodeFields(doc, frameOf(doc).id, { visible: false }))).toBe(false);
  });
});

// Whether a drag, let go of, has changed anything.
describe("an edit that says the same of the photo and the artboard", () => {
  const { doc } = framed("camera-screen");
  const withMockup = (patch) => setNodeFields(doc, frameOf(doc).id, { params: { mockup: { ...frameOf(doc).params.mockup, ...patch } } });
  const withGeometry = (patch) => setGeometry(EVERYTHING, { ...geometryIn(EVERYTHING), ...patch });

  it("is that whichever objects say it, and whatever is on them", () => {
    expect(sameEditAs(EVERYTHING, structuredClone(EVERYTHING))).toBe(true);
    expect(sameEditAs(doc, structuredClone(doc))).toBe(true);
    expect(sameEditAs(doc, setNodeFields(doc, frameOf(doc).id, { locked: true }))).toBe(true);
    expect(sameEditAs(doc, patchFeather(doc, 0.3))).toBe(true);
    expect(sameEditAs(EVERYTHING, withGeometry({ overflow: !geometryIn(EVERYTHING).overflow }))).toBe(true);
  });

  it.each([
    ["the geometry", EVERYTHING, withGeometry({ angle: geometryIn(EVERYTHING).angle + 1e-9 })],
    ["the margins", EVERYTHING, setMargins(EVERYTHING, { ...boardOf(EVERYTHING).size.pad, top: 0.7 })],
    ["the ratio", blank, setRatio(blank, "4:5")],
    ["the background", blank, setFill(blank, SOLID)],
    ["the photo's style", blank, setPhotoStyle(blank, { radius: 10, shadow: 0 })],
    ["the LUT", blank, setLut(blank, LUT)],
    ["its strength", setLut(blank, LUT), setLut(blank, { ...LUT, strength: LUT.strength / 2 })],
    ["the camera", doc, withMockup({ reflection: !frameOf(doc).params.mockup.reflection })],
    ["whether the camera is seen", doc, setNodeFields(doc, frameOf(doc).id, { visible: false })],
  ])("is another by %s", (_what, one, other) => {
    expect(sameEditAs(one, other)).toBe(false);
    expect(sameEditAs(other, one)).toBe(false);
  });
});

// Which steps an undo or redo fits the view anew for (viewAfterStep in state/editorView.js).
describe("outputs of one shape", () => {
  const base = setGeometry(blank, cropped(boxOf(0.4, 0.5, 0.6, 0.4)));
  const changed = (patch) => sameOutputShape(base, setGeometry(base, { ...geometryIn(base), ...patch }));
  const box = (w, h) => changed({ crop: { ...geometryIn(base).crop, w, h } });

  it("where the box is, its angle and what is done to the photo do not count", () => {
    expect(changed({})).toBe(true);
    expect(changed({ orient: { q: 0, flop: true }, angle: 4 })).toBe(true);
    expect(sameOutputShape(base, setLut(base, LUT))).toBe(true);
    expect(changed({ crop: { ...geometryIn(base).crop, cx: 0.7, cy: 0.3 } })).toBe(true);
  });

  it("a smaller crop, or another ratio, does", () => {
    for (const [w, h] of [[0.3, 0.4], [0.6, 0.3], [0.4, 0.4], [0.3, 0.2]]) expect(box(w, h)).toBe(false);
  });

  it("one that is off by less than half a percent does not", () => {
    expect(box(0.6 * 1.0027, 0.4 * 1.0027)).toBe(true);
    expect(box(0.6 * 1.006, 0.4 * 1.006)).toBe(false);
    // A preview of 2200×1467, as a camera's 3:2 comes out: 3:2 is 1466.67 of it high.
    const { crop } = aspectCrop({ crop: UPRIGHT.crop, zoom: 1, angle: 0 }, "3:2", { width: 2200, height: 1467 });
    expect(crop).not.toEqual(UPRIGHT.crop);
    expect(sameOutputShape(blank, setGeometry(blank, cropped(crop)))).toBe(true);
  });

  it("a turn onto its side does, half a turn does not", () => {
    for (const [q, equal] of [[1, false], [2, true], [3, false]]) expect(changed({ orient: { q, flop: false } }), `${q}`).toBe(equal);
    const [left, right] = [1, -1].map((dir) => setGeometry(base, { ...turnGeometry(geometryIn(base), dir) }));
    expect(sameOutputShape(left, right)).toBe(true);
    expect(sameOutputShape(left, setGeometry(left, mirrorGeometry(geometryIn(left), "h")))).toBe(true);
  });

  it("margins and a ratio do, by what they say; the background and the photo's style do not", () => {
    expect(sameOutputShape(base, setMargins(base, { ...NO_PAD, bottom: 0.1 }))).toBe(false);
    const square = setRatio(base, "4:5");
    expect(sameOutputShape(base, square)).toBe(false);
    expect(sameOutputShape(square, patchBoard(square, { size: { ...boardOf(square).size, aspect: { w: 4, h: 5 } } }))).toBe(true);
    expect(sameOutputShape(base, setPhotoStyle(setFill(base, SOLID), { radius: 10, shadow: 10 }))).toBe(true);
  });

  // Turned, an artboard has its ratio in numbers (doc/artboardCommands.js rotateArtboard).
  it("a ratio in words is that one in numbers, and another the other way round", () => {
    const of = (aspect) => patchBoard(blank, { size: { ...boardOf(blank).size, aspect } });
    for (const [words, numbers] of [["4:5", { w: 4, h: 5 }], ["1:1.5", { w: 1, h: 1.5 }], [`${4004 / 4000}:1`, { w: 4004 / 4000, h: 1 }]]) {
      expect(sameOutputShape(of(numbers), of({ ...numbers }))).toBe(true);
      expect(sameOutputShape(of(numbers), of(words))).toBe(true);
    }
    expect(sameOutputShape(of({ w: 4, h: 5 }), of({ w: 5, h: 4 }))).toBe(false);
    expect(sameOutputShape(of({ w: 4, h: 5 }), blank)).toBe(false);
  });

  it("a camera does, and how it is held; not its display, nor one that is hidden", () => {
    const { doc } = framed("camera-screen");
    const frame = frameOf(doc);
    const having = (patch) => setNodeFields(doc, frame.id, { params: { mockup: { ...frame.params.mockup, ...patch } } });
    const hidden = setNodeFields(doc, frame.id, { visible: false });
    expect(sameOutputShape(doc, having({ reflection: !frame.params.mockup.reflection, radius: 4, exposure: 20 }))).toBe(true);
    for (const patch of [{ id: "another" }, { fit: "another" }, { rotation: 90 }, { layout: "stack" }]) expect(sameOutputShape(doc, having(patch))).toBe(false);
    expect(sameOutputShape(doc, hidden)).toBe(false);
    expect(sameOutputShape(hidden, setNodeFields(hidden, frame.id, { params: {} }))).toBe(true);
  });
});
