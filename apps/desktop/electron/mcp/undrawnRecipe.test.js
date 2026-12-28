// What of an agent's document would not be drawn as it says (undrawnRecipe.js), where groups
// are in it: what a group has no use for, and which side what is in one is on. What a layer by
// itself is refused for, givenRecipe.test.js has, by the whole way a recipe comes in.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createGroup, createShapeLayer, findNode, validateDoc } = require("../../shared/editDocument.mjs");
const { groups } = require("../../shared/fixtures/edit-document.json");
const { undrawnIn } = require("./undrawnRecipe");

const [ON_PHOTO, BESIDE] = ["group-1", "group-3"];
const node = (doc, id) => findNode(doc, id).node;
const PLACE = { h: { edge: "left", d: 0 }, v: { edge: "top", d: 0 }, of: "parent" };
const LOGO = { kind: "brand-logo", logoRef: { variant: "symbol" }, bind: "driver" };

// What is said of the example once it is changed, null where all of it is drawn.
function said(change) {
  const doc = JSON.parse(JSON.stringify(groups));
  change(doc);
  assert.deepEqual(validateDoc(doc, { forWrite: true }), [], "it is sound, and no other check has a word to say of it");
  return undrawnIn(doc, doc);
}
const saidOf = (id, patch) => said((doc) => Object.assign(node(doc, id), patch));
const pathOf = (id) => findNode(groups, id).path;

test("groups with layers in them, on the photo and beside it, are drawn", () => {
  assert.equal(said(() => {}), null);
  for (const id of [ON_PHOTO, "group-2", BESIDE]) {
    for (const patch of [{ opacity: 0 }, { opacity: 1 }, { opacity: 62.5 }, { visible: false }, { locked: true }, { name: "Title" }, { rotation: null }]) assert.equal(saidOf(id, patch), null);
  }
});

test("a group has nothing of its own to be put, sized, turned or styled by", () => {
  const why = "a group has an opacity and may be hidden, and nothing else of its own: all else is said of each layer in it";
  for (const [field, value] of Object.entries({
    place: PLACE, anchor: { u: 0.5, v: 0.5 }, width: 0.4, height: 0.2, scale: 0.5, rotation: 12, radius: 8, adjustments: [], x: 0.5, shadow: true, fillColor: "#ffffff",
  })) for (const id of [ON_PHOTO, "group-2", BESIDE]) assert.deepEqual(saidOf(id, { [field]: value }), { at: `${pathOf(id)}.${field}`, why });
});

test("a group's opacity is of 100, as a layer's is", () => {
  for (const id of [ON_PHOTO, BESIDE]) {
    assert.deepEqual(saidOf(id, { opacity: 0.5 }), { at: `${pathOf(id)}.opacity`, why: "an opacity is a number from 0 to 100, and this is 0.5" });
  }
});

test("a group with nothing in it is refused, and one with only such a one in it", () => {
  const why = "a group has a layer in it, or there is no group";
  for (const id of [ON_PHOTO, BESIDE]) {
    assert.deepEqual(saidOf(id, { children: [] }), { at: `${pathOf(id)}.children`, why });
    assert.deepEqual(saidOf(id, { children: [createGroup({ id: "empty" })] }), { at: `${pathOf(id)}.children[0].children`, why });
  }
});

test("a picture in a group is sized, and a logo drawn, by the side the group is on, however deep it is in it", () => {
  // k1 is in a group in one on the photo, k2 in one beside it.
  const sizes = "a picture has a size: its scale on the photo, its width or height on the artboard";
  assert.deepEqual(saidOf("k1", { scale: undefined, width: 0.2, height: 0.2 }), { at: pathOf("k1"), why: sizes });
  assert.equal(saidOf("k2", { scale: undefined, width: undefined, height: 0.2 }), null);
  assert.deepEqual(saidOf("k2", { scale: undefined, width: undefined, height: undefined }), { at: pathOf("k2"), why: sizes });
  assert.deepEqual(saidOf("k1", { source: LOGO }), { at: `${pathOf("k1")}.pixels`, why: "a logo on the photo is drawn of its pixels" });
  assert.equal(saidOf("k2", { source: LOGO }), null);
});

test("a layer has where it is on its own side, and not on the one it was taken from", () => {
  const why = "a layer is put there by its anchor on the photo, by its place on the artboard, and by no other";
  const ANCHOR = { u: 0.5, v: 0.5 };
  for (const id of ["k1", "t1"]) assert.deepEqual(saidOf(id, { place: PLACE }), { at: `${pathOf(id)}.place`, why });
  for (const id of ["k2", "sig"]) assert.deepEqual(saidOf(id, { anchor: ANCHOR }), { at: `${pathOf(id)}.anchor`, why });
  // In no group too, a wash with them.
  const loose = (parent, id, patch) => said((doc) => { const { children } = parent(doc); children.push({ ...node(doc, id), id: "loose", ...patch }); });
  const photo = (doc) => node(doc, "photo");
  assert.deepEqual(loose(photo, "t1", { place: PLACE }), { at: "artboards[0].children[0].children[1].place", why });
  assert.deepEqual(loose((doc) => doc.artboards[0], "sig", { anchor: ANCHOR }), { at: "artboards[0].children[2].anchor", why });
  assert.deepEqual(said((doc) => { photo(doc).children.push({ ...createShapeLayer({ id: "wash" }), place: PLACE }); }), { at: "artboards[0].children[0].children[1].place", why });
  assert.equal(saidOf("k1", { place: null }), null);
});

test("a shape has a size, a line its length, and is put on its side as a text is; a wash has neither", () => {
  const why = "a shape has a width and a height, in the unit of the sizes, and a line a width, its length";
  const ANCHOR = { u: 0.5, v: 0.5 };
  const given = (patch, on = "photo") => said((doc) => {
    (on === "photo" ? node(doc, "photo") : doc.artboards[0]).children.push(createShapeLayer({ id: "s", shape: "star", ...(on === "photo" ? { anchor: ANCHOR } : { place: PLACE }), ...patch }));
  });
  const at = "artboards[0].children[0].children[1]";
  for (const on of ["photo", "board"]) {
    assert.equal(given({ width: 100, height: 80 }, on), null);
    assert.equal(given({ shape: "arrow", width: 100 }, on), null);
  }
  assert.deepEqual(given({ width: 100 }), { at: `${at}.height`, why });
  assert.deepEqual(given({ width: 0, height: 80 }), { at: `${at}.width`, why });
  assert.deepEqual(given({ shape: "line" }), { at: `${at}.width`, why });
  assert.deepEqual(given({ width: 100, height: 80, fillOpacity: 0.5 }), { at: `${at}.fillOpacity`, why: "an opacity is a number from 0 to 100, and this is 0.5" });
  assert.equal(given({ shape: "wash" }), null);
});

test("what is in a group is looked at as what is in none", () => {
  assert.deepEqual(saidOf("t2", { content: "Hi" }), { at: `${pathOf("t2")}.content`, why: "the words are its text" });
  assert.deepEqual(saidOf("sig", { fillOpacity: 0.5 }), { at: `${pathOf("sig")}.fillOpacity`, why: "an opacity is a number from 0 to 100, and this is 0.5" });
  const lut = { id: "lut", kind: "lut", v: 1, enabled: true, mask: null, strength: 1, lut: { id: "k", name: "K", hash: null, input: "display" } };
  for (const id of ["k1", "k2"]) {
    assert.equal(saidOf(id, { adjustments: [lut] }), null, "a picture has a LUT of its own, in a group too");
    assert.deepEqual(saidOf(id, { adjustments: [lut, { ...lut, id: "again" }] }), { at: `${pathOf(id)}.adjustments[1]`, why: "a picture has one LUT, over all of it" });
    assert.deepEqual(saidOf(id, { adjustments: [lut], source: LOGO, pixels: { kind: "blob", sha1: "ink" } }), {
      at: `${pathOf(id)}.adjustments[0]`, why: "a LUT is of the photo or of a picture added to it: a logo and handwriting have none",
    });
  }
});

test("a picture beside the photo has no layers in it: they would be left out", () => {
  const why = "only the photo and a group have layers in them";
  assert.deepEqual(said((doc) => { node(doc, "k2").children = [{ ...node(doc, "t2"), id: "on it" }]; }), { at: `${pathOf("k2")}.children`, why });
});
