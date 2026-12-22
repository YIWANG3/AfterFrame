// Which box crop_assets' arguments cut (./cropGeometry.js), and the whole pixels it
// comes to (shared/editGeometry.mjs sharpLattice, as ../ipc/saveFile.js has it).
// cropAssets.test.js runs the tool itself.
const test = require("node:test");
const assert = require("node:assert/strict");

const { cropBox, cropRequest } = require("./cropGeometry");
const { geometryFromLegacy, makeFrames, sharpLattice } = require("../../shared/editGeometry.mjs");
const { createArtboard, createDoc, createImageLayer, stableHash, validateDoc } = require("../../shared/editDocument.mjs");

const legacy = ({ quarterTurns, flipX, flipY, freeAngle }, crop) =>
  geometryFromLegacy({ quarterTurns, flipX, flipY, freeAngle, normalizedCrop: crop });

// The pixels [left, top, right, bottom] cut out of a w × h photo.
function pixels(args, w, h) {
  const request = cropRequest(args);
  const { crop } = cropBox(request, { w, h });
  const { extract } = sharpLattice(makeFrames(legacy(request, crop), { s1: { w, h } }));
  return [extract.left, extract.top, extract.left + extract.width, extract.top + extract.height];
}

// The ratio mode's cases from when the sidecar cut it (tests/test_derived.py).
test("a ratio cuts the largest box of it, where gravity says", () => {
  // 800 × 600 to 16:9 keeps the full width, 450 rows of it in the middle.
  assert.deepEqual(pixels({ ratio: "16:9" }, 800, 600), [0, 75, 800, 525]);
  assert.deepEqual(pixels({ ratio: "16:9", gravity: "center" }, 800, 600), [0, 75, 800, 525]);
  assert.deepEqual(pixels({ ratio: "16:9", gravity: "top" }, 800, 600), [0, 0, 800, 450]);
  assert.deepEqual(pixels({ ratio: "16:9", gravity: "bottom" }, 800, 600), [0, 150, 800, 600]);
  // 600 × 800 to 1:1 keeps the full width: left and right have nothing to choose.
  assert.deepEqual(pixels({ ratio: "1:1", gravity: "left" }, 600, 800), [0, 100, 600, 700]);
  assert.deepEqual(pixels({ ratio: "16:9" }, 1600, 900), [0, 0, 1600, 900]);
  assert.deepEqual(pixels({ ratio: "1:1", gravity: "left" }, 1000, 500), [0, 0, 500, 500]);
  assert.deepEqual(pixels({ ratio: "1:1", gravity: "right" }, 1000, 500), [500, 0, 1000, 500]);
});

test("a ratio's odd spare pixel is cut from the right or the bottom, and a sliver is a pixel wide", () => {
  assert.deepEqual(pixels({ ratio: "1:1" }, 7, 4), [1, 0, 5, 4]);
  assert.deepEqual(pixels({ ratio: "1:1" }, 4, 7), [0, 1, 4, 5]);
  // 2201 × 1201 to 3:2 is 1801.5 wide: a half goes up. The 399 to spare are 199 and 200.
  assert.deepEqual(pixels({ ratio: "3:2" }, 2201, 1201), [199, 0, 2001, 1201]);
  assert.deepEqual(pixels({ ratio: "1:10000", gravity: "left" }, 300, 200), [0, 0, 1, 200]);
});

test("a ratio is two numbers above 0, with ':' or 'x' between", () => {
  for (const [ratio, of] of [["4:3", 4 / 3], ["16:9", 16 / 9], ["1:1", 1], ["3x4", 3 / 4], ["2.35:1", 2.35]]) {
    assert.equal(cropRequest({ ratio }).ratio, of);
  }
  for (const ratio of ["4", "4:3:2", "0:3", "-1:1", "a:b", ":", "4:", "Infinity:1"]) {
    assert.throws(() => cropRequest({ ratio }), /^Error: invalid ratio ".*"; expected like '4:3'/, ratio);
  }
  assert.throws(() => cropRequest({ ratio: "1:1", gravity: "middle" }), /gravity must be one of center, top, bottom, left, right, not "middle"/);
});

test("without an angle a rect is clipped to the photo, then put on whole pixels once", () => {
  const cut = (x, y, w, h) => pixels({ rect: { x, y, w, h } }, 6000, 4000);
  assert.deepEqual(cut(0.25, 0.25, 0.5, 0.5), [1500, 1000, 4500, 3000]);
  // Past the right: cut short, not moved back.
  assert.deepEqual(cut(0.7, 0, 0.5, 1), [4200, 0, 6000, 4000]);
  // Before the left: moved in, as wide as asked for. Past the bottom: cut short.
  assert.deepEqual(cut(-0.1, 0.2, 0.7, 0.9), [0, 800, 4200, 4000]);
  assert.deepEqual(cut(-0.5, -0.5, 2, 2), [0, 0, 6000, 4000]);
  // An exact half pixel: the box keeps its size, up to the edge (7 × 5's right half).
  assert.deepEqual(pixels({ rect: { x: 0.5, y: 0, w: 0.5, h: 1 } }, 7, 5), [3, 0, 7, 5]);
  for (const box of [{ x: 0.7, y: 0, w: 0.5, h: 1 }, { x: -0.1, y: 0.2, w: 0.7, h: 0.9 }]) {
    assert.equal(cropBox(cropRequest({ rect: box }), { w: 6000, h: 4000 }).overflow, false);
  }
});

test("under an angle a rect stays as it was asked for, and says where it leaves the photo", () => {
  const box = (args) => cropBox(cropRequest(args), { w: 6000, h: 4000 });
  const rect = { x: 0.7, y: 0.2, w: 0.5, h: 0.5 };
  assert.deepEqual(box({ rect, free_angle: 6 }), { crop: { x: 0.7, y: 0.2, width: 0.5, height: 0.5 }, overflow: true });
  assert.deepEqual(box({ rect: { ...rect, x: 0.2 }, free_angle: 6 }).overflow, false);
  // No rect: the whole photo, its corners empty.
  assert.deepEqual(box({ free_angle: 6 }), { crop: null, overflow: true });
  assert.deepEqual(box({ quarter_turns: 1 }), { crop: null, overflow: false });
});

test("a rect with nothing of the photo in it is refused", () => {
  const cut = (args) => cropBox(cropRequest(args), { w: 6000, h: 4000 });
  for (const rect of [
    { x: 1, y: 0, w: 0.5, h: 1 }, { x: 0, y: 1.2, w: 1, h: 0.5 },
    { x: -0.5, y: 0, w: 0.5, h: 1 }, { x: 0, y: -0.3, w: 1, h: 0.3 }, { x: -0.7, y: 0.1, w: 0.7, h: 0.1 },
  ]) {
    assert.throws(() => cut({ rect }), new RangeError(`rect is outside the photo: ${JSON.stringify(rect)}`));
    assert.throws(() => cut({ rect, quarter_turns: 1, flip_x: true }), RangeError);
  }
  // Under an angle the photo turns below the box: into a wide one above it, but not into a
  // narrow one as far up.
  assert.throws(() => cut({ rect: { x: 0, y: -0.3, w: 1, h: 0.28 } }), RangeError);
  assert.equal(cut({ rect: { x: 0, y: -0.3, w: 1, h: 0.28 }, free_angle: 6 }).overflow, true);
  assert.throws(() => cut({ rect: { x: 0.4, y: -0.3, w: 0.2, h: 0.28 }, free_angle: 6 }), RangeError);
  // A box on its corner off the photo's corner, 200 px and then 600 px out each way: what is
  // around the box reaches the photo both times, the box itself only the first.
  assert.equal(cut({ rect: { x: 5600 / 6000, y: 3800 / 4000, w: 0.2, h: 0.2 }, free_angle: 45 }).overflow, true);
  assert.throws(() => cut({ rect: { x: 6000 / 6000, y: 4200 / 4000, w: 0.2, h: 0.2 }, free_angle: 45 }), RangeError);
});

test("the arguments are checked before any photo: half a quarter turn, a rect without a size", () => {
  // In edit_asset's words (../../src/components/editor/doc/agentRecipe.js).
  assert.throws(() => cropRequest({ quarter_turns: 1.5 }), /^Error: quarter_turns must be a whole number: 1.5$/);
  for (const rect of [{ x: 0.1, y: 0.1 }, { x: 0, y: 0, w: 0, h: 1 }, { x: 0, y: 0, w: 1, h: -0.5 }, { x: Infinity, y: 0, w: 1, h: 1 }]) {
    assert.throws(() => cropRequest({ rect }), /^Error: rect needs a w and an h above 0/, JSON.stringify(rect));
  }
  assert.deepEqual(cropRequest({ rect: { w: 0.5, h: 1 }, quarter_turns: -1, flip_y: true }), {
    quarterTurns: -1, freeAngle: 0, flipX: false, flipY: true, rect: { x: 0, y: 0, width: 0.5, height: 1 }, ratio: null, gravity: "center",
  });
});

// Nothing in the main process reads documents yet. A crop will be one of only a
// geometry (docs/edit-document.md, 9.5), so the module has to load here too, over the
// geometry already loaded, and take every box a crop cuts.
test("a crop as a document: every box validates, one that leaves the photo by its overflow", () => {
  assert.equal(stableHash, require("../../shared/editGeometry.mjs").stableHash);
  const s1 = { w: 6000, h: 4000 };
  const documentOf = (geometry) => createDoc({
    sources: { s1: { assetId: "a", path: "/a.jpg", rendition: "original", fingerprint: null, s1Aspect: s1.w / s1.h, orientation: 1 } },
    artboards: [createArtboard({
      id: "artboard", driver: "photo",
      children: [createImageLayer({ id: "photo", source: { kind: "source", sid: "s1" }, geometry })],
    })],
  });
  for (const args of [
    { ratio: "4:5" }, { rect: { x: 0.1, y: 0.2, w: 0.5, h: 0.4 }, quarter_turns: 1 },
    { rect: { x: 0.7, y: -0.1, w: 0.5, h: 0.5 }, quarter_turns: 1 },
    { free_angle: 6 }, { rect: { x: 0.7, y: 0.2, w: 0.5, h: 0.5 }, free_angle: -12, flip_x: true },
  ]) {
    const request = cropRequest(args);
    const { crop, overflow } = cropBox(request, s1);
    const geometry = legacy(request, crop);
    assert.deepEqual(validateDoc(documentOf({ ...geometry, overflow }), { forWrite: true }), [], JSON.stringify(args));
    if (overflow) assert.notDeepEqual(validateDoc(documentOf(geometry), { forWrite: true }), [], JSON.stringify(args));
  }
});
