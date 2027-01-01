import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { URL } from "node:url";
import {
  ADJUSTMENT_KINDS, BIND_EXIF_FIELDS, BIND_TOKENS, COMPONENT_FORMATS, DEFAULT_FEATHER, DEFAULT_GEOMETRY, DOC_SCHEMA, DOC_VERSION,
  LAYER_SIZE_FIELDS, LINE_KINDS, MASK_KINDS, MAX_GLOWS, SHAPE_KINDS, SOURCE_KINDS,
  adjustmentProblem, createArtboard, createDoc, createGroup, createImageLayer, createInstance, createShapeLayer, createTextLayer,
  docEquals, findNode, isAddedPicture, isLine, isShape, isWash, migrateDoc, normalizeDoc, sizeFieldsOf, stableHash, validateDoc, valueEquals, walkNodes, withoutIds,
} from "./editDocument.mjs";

// The two documents of section 3.12: a framed photo with text behind its
// subject, and a 2×2 collage; and one with a group on the photo and one beside it.
const EXAMPLES = JSON.parse(fs.readFileSync(new URL("./fixtures/edit-document.json", import.meta.url), "utf8"));

const copy = (value) => JSON.parse(JSON.stringify(value));
const board = (doc) => doc.artboards[0];
const node = (doc, id) => findNode(doc, id).node;
const photo = (doc) => node(doc, "photo");

// One of the examples after `change`.
function changed(change, name = "framed") {
  const doc = copy(EXAMPLES[name]);
  change(doc);
  return doc;
}

const slicesOver = (region, patch) => ({ kind: "row", aspectKey: "3:4", custom: null, count: 3, region, auto: false, ...patch });
const BAR = "builtin:bar-id@1"; // the framed example's template
const place = () => copy(node(EXAMPLES.framed, "sig").place);
const text = (patch) => createTextLayer({ id: "x", place: { h: { edge: "left", d: 0 }, v: { edge: "top", d: 0 }, of: "parent" }, ...patch });
const logo = (source, patch) => createImageLayer({ id: "x", source, height: 0.1, place: place(), ...patch });
const NO_WORD = { toString: 1, valueOf: 1 }; // not a string, and none can be made of it
const attached = (patch) => createTextLayer({ id: "x", anchor: { u: 0.5, v: 0.5 }, ...patch });
// The photo's sources with a repaint of it, `sid`, which it is drawn from; `version` is what
// is otherwise in the photo's list of them.
function repaint(doc, { sid = "s2", ...version } = {}) {
  doc.sources[sid] ??= { ...copy(doc.sources.s1), assetId: 9, path: "/photos/a_repaint.png" };
  photo(doc).source = { kind: "source", sid };
  photo(doc).sourceVersions.push({ source: { kind: "source", sid }, via: "repaint", at: "2026-12-23T09:00:00.000Z", job: "job-1", ...version });
}
const wash = (patch) => createShapeLayer({ id: "w", mode: "solid", color: "#000000", gradient: null, edge: "bottom", coverage: 1, ...patch });

// ── The examples ─────────────────────────────────────────────────────────────

for (const [name, doc] of Object.entries(EXAMPLES)) {
  test(`the ${name} example is sound, and reads as it is`, () => {
    assert.deepEqual(validateDoc(doc), []);
    assert.deepEqual(validateDoc(doc, { forWrite: true }), []);
    assert.deepEqual(normalizeDoc(doc), { doc, readOnly: null });
    assert.deepEqual(migrateDoc(doc), { doc, readOnly: null });
  });
}

// ── Section 3.10, one document for each rule it breaks ───────────────────────

const BROKEN = [
  ["another schema", (d) => { d.schema = "x"; }, "schema", "schema"],
  ["another version", (d) => { d.version = 1; }, "version", "version"],
  ["no artboard", (d) => { d.artboards = []; }, "artboards", "artboard-count"],
  ["two artboards", (d) => { d.artboards.push({ ...copy(board(d)), id: "ab2", children: [] }); }, "artboards", "artboard-count", "driver"],
  ["an artboard that is not one", (d) => { d.artboards = [null]; }, "artboards[0]", "bad-node"],
  ["a picture made of the photo that is not there", (d) => { repaint(d); photo(d).source.sid = "s1"; delete d.sources.s2; }, "artboards[0].children[0].sourceVersions[0].source", "source"],
  ["a picture made of the photo by a name every object has", (d) => { repaint(d, { source: { kind: "source", sid: "constructor" } }); }, "artboards[0].children[0].sourceVersions[0].source", "source"],
  ["the photo itself among the pictures made of it", (d) => { repaint(d, { source: { kind: "source", sid: "s1" } }); }, "artboards[0].children[0].sourceVersions[0].source", "source-version"],
  ["a picture made of the photo that is there twice", (d) => { repaint(d); repaint(d, { via: "flatten" }); }, "artboards[0].children[0].sourceVersions[1].source", "source-version"],
  ["a picture made of the photo nobody says how", (d) => { repaint(d, { via: undefined }); }, "artboards[0].children[0].sourceVersions[0].via", "via"],
  ["a source without a shape", (d) => { d.sources.s1.s1Aspect = 0; }, 'sources["s1"].s1Aspect', "s1-aspect"],
  ["a source that is not there", (d) => { photo(d).source.sid = "s9"; }, "artboards[0].children[0].source", "source"],
  ["something that is not a node", (d) => { board(d).children.push(null); }, "artboards[0].children[3]", "bad-node"],
  ["a node without an id", (d) => { delete node(d, "sig").id; }, "artboards[0].children[2]", "node-id"],
  ["two nodes with one id", (d) => { node(d, "k1").id = "sig"; }, "artboards[0].children[2]", "duplicate-id"],
  ["two adjustments with one id", (d) => { photo(d).adjustments.push(copy(photo(d).adjustments[0])); }, "artboards[0].children[0].adjustments[1]", "adjustment-id"],
  ["an adjustment without a version", (d) => { photo(d).adjustments[0].v = 0; }, "artboards[0].children[0].adjustments[0]", "adjustment-v"],
  ["two masks with one id", (d) => { photo(d).masks.push(copy(photo(d).masks[0])); }, "artboards[0].children[0].masks[1]", "mask-id"],
  ["a mask with half a version", (d) => { photo(d).masks[0].v = 1.5; }, "artboards[0].children[0].masks[0]", "mask-v"],
  ["no photo to hug", (d) => { board(d).driver = null; }, "artboards[0].driver", "driver"],
  ["a photo to hug over what is on the artboard", (d) => { board(d).children.push(board(d).children.shift()); }, "artboards[0].children", "driver-order"],
  ["a photo to hug between what is on the artboard", (d) => { board(d).children.reverse(); }, "artboards[0].children", "driver-order"],
  ["a photo to hug that is a text", (d) => { board(d).driver = "sig"; }, "artboards[0].driver", "driver"],
  ["a photo to hug that fills a box", (d) => { photo(d).fit = "fill"; }, "artboards[0].driver", "driver-fit"],
  ["a photo to hug that is turned as a layer", (d) => { photo(d).rotation = 3; }, "artboards[0].driver", "driver-rotation"],
  ["hugging an instance that does not hold the photo", (d) => { board(d).size.target = "frame"; node(d, "frame").slots = {}; }, "artboards[0].size.target", "hug-target"],
  ["margins that are not numbers", (d) => { board(d).size.pad.left = null; }, "artboards[0].size.pad", "pad"],
  ["a ratio that is not one", (d) => { board(d).size.aspect = "1:0"; }, "artboards[0].size.aspect", "size-aspect"],
  ["an attached layer without an anchor", (d) => { delete node(d, "t1").anchor; }, "artboards[0].children[0].children[0].anchor", "anchor"],
  ["an attached picture with layers of its own", (d) => { node(d, "k1").children = []; }, "artboards[0].children[0].children[1].children", "attached-children"],
  ["an attached clip group", (d) => { photo(d).children.push(createGroup({ id: "g", kind: "clip", width: 1, height: 1, place: place() })); }, "artboards[0].children[0].children[2]", "attached-type"],
  ["an attached group behind something", (d) => { photo(d).children.push(createGroup({ id: "g", occlusion: { mask: "depth", invert: false, z: 0.4 } })); }, "artboards[0].children[0].children[2].occlusion", "occlusion"],
  ["a text in an attached group without an anchor", (d) => { photo(d).children.push(createGroup({ id: "g", children: [attached({ anchor: undefined })] })); }, "artboards[0].children[0].children[2].children[0].anchor", "anchor"],
  ["a text in two attached groups, behind a mask the photo has not", (d) => { photo(d).children.push(createGroup({ id: "g", children: [createGroup({ id: "h", children: [attached({ occlusion: { mask: "m9", invert: false, z: 0.4 } })] })] })); }, "artboards[0].children[0].children[2].children[0].children[0].occlusion", "mask-ref"],
  ["a picture in an attached group with layers of its own", (d) => { photo(d).children.push(createGroup({ id: "g", children: [{ ...copy(node(d, "k1")), id: "x", children: [] }] })); }, "artboards[0].children[0].children[2].children[0].children", "attached-children"],
  ["an instance in an attached group", (d) => { photo(d).children.push(createGroup({ id: "g", children: [createInstance({ id: "x", component: BAR })] })); }, "artboards[0].children[0].children[2].children[0]", "attached-type"],
  ["a group more than all there", (d) => { board(d).children.push(createGroup({ id: "g", opacity: 101 })); }, "artboards[0].children[3].opacity", "bad-number"],
  ["an attached group less than not there", (d) => { photo(d).children.push(createGroup({ id: "g", opacity: -1 })); }, "artboards[0].children[0].children[2].opacity", "bad-number"],
  ["a group as opaque as a word", (d) => { board(d).children.push(createGroup({ id: "g", opacity: "50" })); }, "artboards[0].children[3].opacity", "bad-number"],
  ["an attached instance", (d) => { photo(d).children.push(createInstance({ id: "i", component: "builtin:bar-id@1" })); }, "artboards[0].children[0].children[2]", "attached-type"],
  ["behind a mask the photo does not have", (d) => { node(d, "t1").occlusion.mask = "other"; }, "artboards[0].children[0].children[0].occlusion", "mask-ref"],
  ["behind a depth mask at no depth", (d) => { delete node(d, "t1").occlusion.z; }, "artboards[0].children[0].children[0].occlusion", "mask-z"],
  ["behind a depth mask past the end of it", (d) => { node(d, "t1").occlusion.z = 1.1; }, "artboards[0].children[0].children[0].occlusion", "mask-z"],
  ["behind another mask at a depth", (d) => { photo(d).masks[0].kind = "subject"; }, "artboards[0].children[0].children[0].occlusion", "mask-z"],
  ["an adjustment in a mask the photo does not have", (d) => { photo(d).adjustments[0].mask = { mask: "other", invert: false, z: 0.5 }; }, "artboards[0].children[0].adjustments[0].mask", "mask-ref"],
  ["an adjustment in a depth mask at no depth", (d) => { photo(d).adjustments[0].mask = { mask: "depth", invert: false }; }, "artboards[0].children[0].adjustments[0].mask", "mask-z"],
  ["behind something, on the artboard", (d) => { node(d, "sig").occlusion = { mask: "depth", invert: false, z: 0.4 }; }, "artboards[0].children[2].occlusion", "occlusion"],
  ["a text on the artboard without a place", (d) => { delete node(d, "sig").place; }, "artboards[0].children[2].place", "place"],
  ["a place on an edge that is not one", (d) => { node(d, "sig").place.v.edge = "middle"; }, "artboards[0].children[2].place", "place"],
  ["a place from something that is not the parent", (d) => { node(d, "sig").place.of = { layer: "photo" }; }, "artboards[0].children[2].place", "place"],
  ["a picture without a place, not the photo and in no slot", (d) => { board(d).children.push(createImageLayer({ id: "x", source: { kind: "source", sid: "s1" } })); }, "artboards[0].children[3].place", "place"],
  ["a text in a group without a place", (d) => { board(d).children.push(createGroup({ id: "g", children: [text({ place: undefined })] })); }, "artboards[0].children[3].children[0].place", "place"],
  ["a clip group without a size", (d) => { board(d).children.push(createGroup({ id: "g", kind: "clip", place: copy(node(d, "sig").place) })); }, "artboards[0].children[3]", "clip-size"],
  ["a clip group without a place", (d) => { board(d).children.push(createGroup({ id: "g", kind: "clip", width: 1, height: 1 })); }, "artboards[0].children[3].place", "place"],
  ["an instance of a template that is not there", (d) => { node(d, "frame").component = "builtin:other@1"; }, "artboards[0].children[1].component", "component"],
  ["a slot that holds a text", (d) => { node(d, "frame").slots.photo = "sig"; }, "artboards[0].children[1].slots.photo", "slot-target"],
  ["a slot that holds an attached picture", (d) => { node(d, "frame").slots.photo = "k1"; }, "artboards[0].children[1].slots.photo", "slot-target"],
  ["a slot that holds a picture in a group", (d) => { board(d).children.push(createGroup({ id: "g", children: [createImageLayer({ id: "q", source: { kind: "source", sid: "s1" } })] })); node(d, "frame").slots.photo = "q"; }, "artboards[0].children[1].slots.photo", "slot-target", "place"],
  ["a photo in two slots", (d) => { board(d).children.push({ ...copy(node(d, "frame")), id: "frame2" }); }, "artboards[0].children[3].slots.photo", "slot-shared"],
  ["a blend mode", (d) => { node(d, "sig").blend = "multiply"; }, "artboards[0].children[2].blend", "blend"],
  ["a crop past the photo", (d) => { photo(d).geometry.crop.cx = 0.9; }, "artboards[0].children[0].geometry.crop", "crop-fits"],
  ["a straightened crop with empty corners", (d) => { photo(d).geometry.angle = -30; }, "artboards[0].children[0].geometry.crop", "crop-fits"],
  ["an attached picture cropped past itself", (d) => { node(d, "k1").geometry.crop.w = 1.5; }, "artboards[0].children[0].children[1].geometry.crop", "crop-fits"],
  ["half a quarter turn", (d) => { photo(d).geometry.orient.q = 0.5; }, "artboards[0].children[0].geometry", "geometry"],
  ["a slice region past the artboard", (d) => { board(d).slices = { kind: "row", aspectKey: "3:4", custom: null, count: 3, region: { x: 0.2, y: 0, w: 0.9, h: 1 }, auto: false }; }, "artboards[0].slices.region", "slices-region"],
  ["an empty slice region", (d) => { board(d).slices = { kind: "row", aspectKey: "3:4", custom: null, count: 3, region: { x: 0, y: 0, w: 0, h: 1 }, auto: true }; }, "artboards[0].slices.region", "slices-region"],
  ["no slice region, though the user dragged one", (d) => { board(d).slices = { kind: "row", aspectKey: "3:4", custom: null, count: 3, auto: false }; }, "artboards[0].slices.region", "slices-region"],
  ["today's split", (d) => { board(d).slices = { kind: "row", aspectKey: "3:4", custom: null, count: 3, region: { x: 0, y: 0, w: 1, h: 1 }, auto: false, legacy: true }; }, "artboards[0].slices", "slices-legacy"],
  ["more slices than there may be", (d) => { board(d).slices = slicesOver(null, { count: 11, auto: true }); }, "artboards[0].slices.count", "slices-count"],
  ["a slice count that is a fraction", (d) => { board(d).slices = slicesOver(null, { count: 2.5, auto: true }); }, "artboards[0].slices.count", "slices-count"],
  ["a ratio of one's own for slices that has no width", (d) => { board(d).slices = slicesOver(null, { aspectKey: "custom", custom: { w: 0, h: 1 }, auto: true }); }, "artboards[0].slices.custom", "slices-aspect"],
  ["slices of a ratio that is none of them", (d) => { board(d).slices = slicesOver(null, { aspectKey: "16:9", auto: true }); }, "artboards[0].slices.aspectKey", "slices-aspect"],
  ["a region for slices over the default one", (d) => { board(d).slices = slicesOver({ x: 0, y: 0, w: 1, h: 1 }, { auto: true }); }, "artboards[0].slices.region", "slices-region"],
  ["a margin that is no number, on top", (d) => { board(d).size.pad.top = NaN; }, "artboards[0].size.pad", "pad"],
  ["a margin that is no number, on the right", (d) => { board(d).size.pad.right = "0"; }, "artboards[0].size.pad", "pad"],
  ["a margin that is no number, at the bottom", (d) => { board(d).size.pad.bottom = Infinity; }, "artboards[0].size.pad", "pad"],
  ["a ratio without a height", (d) => { board(d).size.aspect = { w: 4, h: 0 }; }, "artboards[0].size.aspect", "size-aspect"],
  ["a ratio of more digits than a number has", (d) => { board(d).size.aspect = `${"9".repeat(400)}:1`; }, "artboards[0].size.aspect", "size-aspect"],
  ["hugging a text, though there is an instance that holds the photo", (d) => { board(d).size.target = "sig"; }, "artboards[0].size.target", "hug-target"],
  ["a clip group without a width", (d) => { board(d).children.push(createGroup({ id: "g", kind: "clip", height: 1, place: place() })); }, "artboards[0].children[3]", "clip-size"],
  ["an anchor that is nowhere", (d) => { node(d, "t1").anchor.u = NaN; }, "artboards[0].children[0].children[0].anchor", "anchor"],
  ["a source infinitely wide", (d) => { d.sources.s1.s1Aspect = Infinity; }, 'sources["s1"].s1Aspect', "s1-aspect"],
  ["a template that is nothing but its format", (d) => { delete d.components[BAR].def; }, `components["${BAR}"].def`, "not-an-object"],
  ["no size at all", (d) => { delete board(d).size; }, "artboards[0].size", "size"],
  ["a photo to hug that is turned by no number", (d) => { photo(d).rotation = NaN; }, "artboards[0].driver", "driver-rotation"],
  ["a photo to hug that is turned by an empty text", (d) => { photo(d).rotation = ""; }, "artboards[0].driver", "driver-rotation"],
  ["an empty id", (d) => { node(d, "sig").id = ""; }, "artboards[0].children[2]", "node-id"],
  ["an adjustment without an id", (d) => { photo(d).adjustments[0].id = ""; }, "artboards[0].children[0].adjustments[0]", "adjustment-id"],
  ["half an anchor", (d) => { delete node(d, "t1").anchor.v; }, "artboards[0].children[0].children[0].anchor", "anchor"],
  ["behind a depth mask before the start of it", (d) => { node(d, "t1").occlusion.z = -0.1; }, "artboards[0].children[0].children[0].occlusion", "mask-z"],
  ["a place infinitely far from its edge", (d) => { node(d, "sig").place.h.d = Infinity; }, "artboards[0].children[2].place", "place"],
  ["a place no distance from its edge", (d) => { delete node(d, "sig").place.v.d; }, "artboards[0].children[2].place", "place"],
  ["a place on a side that is not one", (d) => { node(d, "sig").place.h.edge = "middle"; }, "artboards[0].children[2].place", "place"],
  ["a clip group without a height", (d) => { board(d).children.push(createGroup({ id: "g", kind: "clip", width: 1, place: place() })); }, "artboards[0].children[3]", "clip-size"],
  ["a text with layers of its own", (d) => { node(d, "sig").children = [text()]; }, "artboards[0].children[2].children", "children"],
  ["an instance with layers of its own", (d) => { node(d, "frame").children = [text()]; }, "artboards[0].children[1].children", "children"],
  ["an element detached twice", (d) => { node(d, "frame").detached = ["model", "model"]; }, "artboards[0].children[1].detached", "detached-duplicate"],
  ["an element both detached and deleted", (d) => { node(d, "frame").detached = ["lens"]; }, "artboards[0].children[1].detached", "detached-hidden"],
  ["a wash with layers of its own", (d) => { board(d).children.push(wash({ children: [createGroup({ id: "g" })] })); }, "artboards[0].children[3].children", "children"],
  ["a mirror that is neither", (d) => { photo(d).geometry.orient.flop = "yes"; }, "artboards[0].children[0].geometry", "geometry"],
  ["an angle that is no number", (d) => { photo(d).geometry.angle = NaN; }, "artboards[0].children[0].geometry", "geometry"],
  ["an empty crop", (d) => { photo(d).geometry.crop.w = 0; }, "artboards[0].children[0].geometry", "geometry"],
  ["a crop that is nowhere", (d) => { photo(d).geometry.crop.cx = NaN; }, "artboards[0].children[0].geometry", "geometry"],
  ["a crop that may leave the photo, not in so many words", (d) => { Object.assign(photo(d).geometry, { overflow: "no" }).crop.cx = 0.9; }, "artboards[0].children[0].geometry", "geometry"],
  ["a straightened crop that would fit a square photo, or this one unturned", (d) => { Object.assign(photo(d).geometry, { angle: 5, crop: { cx: 0.5, cy: 0.5, w: 0.8, h: 0.9 } }); }, "artboards[0].children[0].geometry.crop", "crop-fits"],
  ["a straightened sticker cropped past itself, whatever its shape", (d) => { Object.assign(node(d, "k1").geometry, { angle: 5, crop: { cx: 0.5, cy: 0.5, w: 1, h: 1.1 } }); }, "artboards[0].children[0].children[1].geometry.crop", "crop-fits"],
  ["a straightened sticker cropped beside itself", (d) => { Object.assign(node(d, "k1").geometry, { angle: 5, crop: { cx: 40, cy: 0.5, w: 1, h: 1 } }); }, "artboards[0].children[0].children[1].geometry.crop", "crop-fits"],
  ["a source called like something every object has", (d) => { photo(d).source.sid = "constructor"; }, "artboards[0].children[0].source", "source"],
  ["a template called like something every object has", (d) => { node(d, "frame").component = "constructor"; }, "artboards[0].children[1].component", "component"],
  ["a slice region that starts before the artboard", (d) => { board(d).slices = slicesOver({ x: -0.2, y: 0, w: 0.5, h: 1 }); }, "artboards[0].slices.region", "slices-region"],
  ["a slice region that ends below the artboard", (d) => { board(d).slices = slicesOver({ x: 0, y: 0.5, w: 1, h: 0.9 }); }, "artboards[0].slices.region", "slices-region"],
  ...["constructor", "toString", "hasOwnProperty", "__proto__"].flatMap((id) => [
    [`a node called like something every object has: ${id}`, (d) => { node(d, "sig").id = id; }, "artboards[0].children[2]", "node-id"],
    [`a source's photo called like something every object has: ${id}`, (d) => { d.sources = { [id]: d.sources.s1 }; photo(d).source.sid = id; }, `sources["${id}"]`, "source-id"],
  ]),
  ["a node called like one the template's instance makes", (d) => { node(d, "sig").id = "frame/model"; }, "artboards[0].children[2]", "duplicate-id"],
  ["an attached one called so, whether the template makes it or not", (d) => { node(d, "t1").id = "frame/lens"; }, "artboards[0].children[0].children[0]", "duplicate-id"],
  ["an instance called like what another makes", (d) => { board(d).children.push(createInstance({ id: "frame/other", component: BAR })); }, "artboards[0].children[3]", "duplicate-id"],
  ["margins that take away all of the photo's height", (d) => { board(d).size.pad.bottom = -1; }, "artboards[0].size.pad", "pad"],
  ["margins that take away all of its width, between them", (d) => { Object.assign(board(d).size.pad, { left: -0.5, right: -0.5 }); }, "artboards[0].size.pad", "pad"],
  ["an export of a width that is not there", (d) => { board(d).export.scale = { mode: "width" }; }, "artboards[0].export.scale.px", "export-scale"],
  ["an export of a width of words", (d) => { board(d).export.scale = { mode: "width", px: "4096" }; }, "artboards[0].export.scale.px", "export-scale"],
  ["an export of no long edge", (d) => { board(d).export.scale = { mode: "long-edge", px: 0 }; }, "artboards[0].export.scale.px", "export-scale"],
  ["an export of a factor that is a table", (d) => { board(d).export.scale = { mode: "factor", k: {} }; }, "artboards[0].export.scale.k", "export-scale"],
  ["a text turned by a table", (d) => { node(d, "sig").rotation = {}; }, "artboards[0].children[2].rotation", "bad-number"],
  ["a photo of its own turned by a word", (d) => { board(d).children.push(createImageLayer({ id: "x", source: { kind: "source", sid: "s1" }, width: 0.5, rotation: "90", place: place() })); }, "artboards[0].children[3].rotation", "bad-number"],
  ["a wash turned by a list", (d) => { photo(d).children.push(wash({ rotation: [] })); }, "artboards[0].children[0].children[2].rotation", "bad-number"],
  ["a sticker of a size that is a word", (d) => { node(d, "k1").scale = "big"; }, "artboards[0].children[0].children[1].scale", "bad-number"],
  ["a photo less than nothing wide", (d) => { board(d).children.push(createImageLayer({ id: "x", source: { kind: "source", sid: "s1" }, width: -0.5, place: place() })); }, "artboards[0].children[3].width", "bad-number"],
  ["a logo of a height that is a list", (d) => { board(d).children.push(createImageLayer({ id: "x", source: { kind: "source", sid: "s1" }, height: [1], place: place() })); }, "artboards[0].children[3].height", "bad-number"],
  ["a text of a size that is a word", (d) => { node(d, "t1").fontSize = "220"; }, "artboards[0].children[0].children[0].fontSize", "bad-number"],
  ["lines as far apart as a word", (d) => { node(d, "sig").lineHeight = "1.2"; }, "artboards[0].children[2].lineHeight", "bad-number"],
  ["a template's text the user turned by a word", (d) => { node(d, "frame").overrides.model.rotation = "x"; }, 'artboards[0].children[1].overrides["model"].rotation', "bad-number"],
  ["a template's logo the user made less than nothing high", (d) => { node(d, "frame").overrides.logo = { height: -1 }; }, 'artboards[0].children[1].overrides["logo"].height', "bad-number"],
  ["a template's text the user put nowhere", (d) => { node(d, "frame").overrides.model.place = { h: { edge: "left" }, v: { edge: "top", d: 0 }, of: "parent" }; }, 'artboards[0].children[1].overrides["model"].place', "place"],
  ["a template's text the user put along no axis", (d) => { node(d, "frame").overrides.model.place = { of: "parent" }; }, 'artboards[0].children[1].overrides["model"].place', "place"],
  ["a template's text the user put along two axes that are nothing", (d) => { node(d, "frame").overrides.model.place = { h: null, v: null, of: "parent" }; }, 'artboards[0].children[1].overrides["model"].place', "place"],
  ["a template's text the user put on a side that is a height", (d) => { node(d, "frame").overrides.model.place = { h: { edge: "top", d: 0 }, of: "parent" }; }, 'artboards[0].children[1].overrides["model"].place', "place"],
  ["a template's text the user put well along one axis and nowhere along the other", (d) => { node(d, "frame").overrides.model.place = { h: { edge: "left", d: 0 }, v: { edge: "top" }, of: "parent" }; }, 'artboards[0].children[1].overrides["model"].place', "place"],
  ["a template's text the user put from nothing", (d) => { node(d, "frame").overrides.model.place = { h: { edge: "left", d: 0 } }; }, 'artboards[0].children[1].overrides["model"].place', "place"],
  ["a template's text the user put in a word", (d) => { node(d, "frame").overrides.model.place = "left"; }, 'artboards[0].children[1].overrides["model"].place', "place"],
  ["a text on the artboard with a place along one axis", (d) => { delete node(d, "sig").place.v; }, "artboards[0].children[2].place", "place"],
  ["a template's element as far from the edge as a word", (d) => { d.components[BAR].def.elements[0].anchor.inset = "x"; }, `components["${BAR}"].def.elements[0].anchor.inset`, "bad-number"],
  ["a template's element of a size that is a table", (d) => { d.components[BAR].def.elements[0].style.size = {}; }, `components["${BAR}"].def.elements[0].style.size`, "bad-number"],
  ["a template's logo alone as far up as a word", (d) => { d.components[BAR].def.elements[2].soloAnchor = { dy: "x" }; }, `components["${BAR}"].def.elements[2].soloAnchor.dy`, "bad-number"],
  ["a template's element as far down as no number goes", (d) => { d.components[BAR].def.elements[0].anchor.v = 1e300; }, `components["${BAR}"].def.elements[0].anchor.v`, "bad-number"],
  ["two of a template's elements with one key", (d) => { d.components[BAR].def.elements[2].key = "model"; }, `components["${BAR}"].def.elements[2].key`, "element-key"],
  ["a template's element without a key", (d) => { delete d.components[BAR].def.elements[1].key; }, `components["${BAR}"].def.elements[1].key`, "element-key"],
  ["a template's element with an empty key", (d) => { d.components[BAR].def.elements[1].key = ""; }, `components["${BAR}"].def.elements[1].key`, "element-key"],
  ["a template's element with a table for a key", (d) => { d.components[BAR].def.elements[1].key = NO_WORD; }, `components["${BAR}"].def.elements[1].key`, "element-key"],
  ["a template's element called like its wash", (d) => { const { def } = d.components[BAR]; def.canvas.scrim = { gradient: { stops: [] } }; def.elements[0].key = "scrim"; }, `components["${BAR}"].def.elements[0].key`, "element-key"],
  ["a template's wash with nothing for a colour", (d) => { d.components[BAR].def.canvas.scrim = { gradient: { stops: [null, null] } }; }, `components["${BAR}"].def.canvas.scrim.gradient.stops[0]`, "not-an-object"],
  ...["content", "sep", "color"].map((field) => [`a template's element with a list for its ${field}`, (d) => { d.components[BAR].def.elements[0][field] = ["x"]; }, `components["${BAR}"].def.elements[0].${field}`, "not-a-string"]),
  ["a template's element in a font called by a table", (d) => { d.components[BAR].def.elements[0].style.font = NO_WORD; }, `components["${BAR}"].def.elements[0].style.font`, "not-a-string"],
  ["a template's element as heavy as a list", (d) => { d.components[BAR].def.elements[0].style.weight = [400]; }, `components["${BAR}"].def.elements[0].style.weight`, "font-weight"],
  ["a text of what is no words", (d) => { node(d, "sig").text = NO_WORD; }, "artboards[0].children[2].text", "not-a-string"],
  ["a text of a number", (d) => { node(d, "t1").text = 5; }, "artboards[0].children[0].children[0].text", "not-a-string"],
  ["a text in a font called by a list", (d) => { node(d, "sig").fontFamily = ["Outfit"]; }, "artboards[0].children[2].fontFamily", "not-a-string"],
  ["a text as heavy as a table", (d) => { node(d, "sig").fontWeight = NO_WORD; }, "artboards[0].children[2].fontWeight", "font-weight"],
  ...["content", "from", "resolved"].map((field) => [`a binding with a table for its ${field}`, (d) => { node(d, "sig").bind = { content: "{date}", from: "driver", resolved: "", [field]: NO_WORD }; }, `artboards[0].children[2].bind.${field}`, "not-a-string"]),
  ["a binding to EXIF set apart by a number", (d) => { node(d, "sig").bind = { exif: { fields: ["iso"], labeled: false, sep: 5 }, from: "driver", resolved: "" }; }, "artboards[0].children[2].bind.exif.sep", "not-a-string"],
  ["a template's text the user made no words of", (d) => { node(d, "frame").overrides.model.text = NO_WORD; }, 'artboards[0].children[1].overrides["model"].text', "not-a-string"],
  ["a template's text the user bound to no photo", (d) => { node(d, "frame").overrides.model = { bind: { content: "{date}", from: {}, resolved: "" } }; }, 'artboards[0].children[1].overrides["model"].bind.from', "not-a-string"],
  ["a template's logo the user put in no colour", (d) => { node(d, "frame").overrides.logo = { tint: { color: [] } }; }, 'artboards[0].children[1].overrides["logo"].tint.color', "not-a-string"],
  ["a template's logo the user made one of theirs of no name", (d) => { node(d, "frame").overrides.logo = { source: { kind: "personal-logo", key: {} } }; }, 'artboards[0].children[1].overrides["logo"].source.key', "not-a-string"],
  ["a camera's logo of no photo", (d) => { board(d).children.push(logo({ kind: "brand-logo", logoRef: {}, bind: NO_WORD })); }, "artboards[0].children[3].source.bind", "not-a-string"],
  ["a camera's logo that says it is one of mine, of no name", (d) => { board(d).children.push(logo({ kind: "brand-logo", logoRef: { source: "personal", id: {} }, bind: "driver" })); }, "artboards[0].children[3].source.logoRef.id", "not-a-string"],
  ["one of my logos called by a number", (d) => { board(d).children.push(logo({ kind: "personal-logo", key: 5 })); }, "artboards[0].children[3].source.key", "not-a-string"],
  ["a logo in no colour there is", (d) => { board(d).children.push(logo({ kind: "personal-logo", key: "me" }, { tint: { color: 5 } })); }, "artboards[0].children[3].tint.color", "not-a-string"],
  ["a picture of a shape that is words", (d) => { node(d, "k1").natural = { w: "300", h: 100 }; }, "artboards[0].children[0].children[1].natural.w", "bad-number"],
  ["a camera lit by a table", (d) => { node(d, "frame").params.mockup = { id: "auto", exposure: {} }; }, "artboards[0].children[1].params.mockup.exposure", "bad-number"],
  ["a camera's corners round by a word", (d) => { node(d, "frame").params.mockup = { id: "auto", radius: "x" }; }, "artboards[0].children[1].params.mockup.radius", "bad-number"],
  // Numbers nothing can be drawn at.
  ["margins no artboard goes to", (d) => { board(d).size.pad.top = 1e300; }, "artboards[0].size.pad", "pad"],
  ["margins that leave next to nothing of the photo's height", (d) => { board(d).size.pad.bottom = -1 + 1e-12; }, "artboards[0].size.pad", "pad"],
  ["margins that leave next to nothing of its width", (d) => { Object.assign(board(d).size.pad, { left: -0.5, right: -0.5 + 1e-12 }); }, "artboards[0].size.pad", "pad"],
  ["a crop of next to nothing", (d) => { photo(d).geometry.crop.w = 1e-300; }, "artboards[0].children[0].geometry", "geometry"],
  ["a photo of next to no shape", (d) => { d.sources.s1.s1Aspect = 1e-300; }, 'sources["s1"].s1Aspect', "s1-aspect"],
  ["a place further from its edge than anything is", (d) => { node(d, "sig").place.h.d = -1e300; }, "artboards[0].children[2].place", "place"],
  ["a text of a size there is none of", (d) => { node(d, "sig").fontSize = 1e300; }, "artboards[0].children[2].fontSize", "bad-number"],
  ["a glow over itself more often than there is time for", (d) => { node(d, "t1").glowIntensity = MAX_GLOWS + 1; }, "artboards[0].children[0].children[0].glowIntensity", "bad-number"],
  ["a glow drawn less than never", (d) => { node(d, "k1").glowIntensity = -1; }, "artboards[0].children[0].children[1].glowIntensity", "bad-number"],
  ["a template's text the user had glow without end", (d) => { node(d, "frame").overrides.model.glowIntensity = 2e6; }, 'artboards[0].children[1].overrides["model"].glowIntensity', "bad-number"],
  ["a text turned further than a turn can be told from", (d) => { node(d, "sig").rotation = -1e300; }, "artboards[0].children[2].rotation", "bad-number"],
  ["an export of next to nothing", (d) => { board(d).export.scale = { mode: "factor", k: 1e-300 }; }, "artboards[0].export.scale.k", "export-scale"],
  ["an export wider than anything is", (d) => { board(d).export.scale = { mode: "width", px: 1e300 }; }, "artboards[0].export.scale.px", "export-scale"],
  ...[
    ["a size that is a word", { type: "text", sizeS: { fontSize: "x" } }, ".sizeS.fontSize", "bad-number"],
    ["a size of its style that is a word", { type: "text", shadowBlur: "x" }, ".shadowBlur", "bad-number"],
    ["a height that is a word", { type: "sticker", heightS: "x" }, ".heightS", "bad-number"],
    ["a glow without end", { type: "sticker", glowIntensity: 50 }, ".glowIntensity", "bad-number"],
    ["a turn that is a table", { type: "sticker", rotation: {} }, ".rotation", "bad-number"],
    ["a pin that is none", { type: "text", pin: { h: { edge: "left", d: 0 }, v: { edge: "bottom" } } }, ".pin.v", "place"],
    ["nothing for a colour of its wash", { type: "overlay", gradient: { stops: [{ pos: 0 }, null] } }, ".gradient.stops[1]", "not-an-object"],
    ["words that are none", { type: "text", text: NO_WORD }, ".text", "not-a-string"],
    ["a picture's path that is a number", { type: "sticker", stickerPath: 5 }, ".stickerPath", "not-a-string"],
    ["a picture as wide as a table", { type: "sticker", naturalWidth: {} }, ".naturalWidth", "bad-number"],
    ["a picture as high as a word", { type: "sticker", naturalHeight: "9" }, ".naturalHeight", "bad-number"],
    ["one of my logos called by a number", { type: "sticker", logoRef: { source: "personal", id: 5, color: null } }, ".logoRef.id", "not-a-string"],
    ["a logo in no colour there is", { type: "sticker", logoRef: { variant: "wordmark", color: {} } }, ".logoRef.color", "not-a-string"],
    ["an EXIF row set apart by a table", { type: "text", tokenSource: { exif: { fields: ["iso"], sep: {} } } }, ".tokenSource.exif.sep", "not-a-string"],
    ["a template's token that is a list", { type: "text", tokenSource: { content: ["{date}"] } }, ".tokenSource.content", "not-a-string"],
  ].map(([what, layer, at, code]) => [
    `a template of the user's with ${what}`, (d) => { Object.assign(d.components[BAR], { format: "frame-user@1", def: { layers: [layer] } }); }, `components["${BAR}"].def.layers[0]${at}`, code,
  ]),
];

// A part that is not of its type is not an empty one.
const MISTYPED = [
  ["sources that are no table", (d) => { d.sources = [copy(d.sources.s1)]; }, "sources", "not-an-object", "source"],
  ["templates that are no table", (d) => { d.components = "none"; }, "components", "not-an-object", "component"],
  ["an encoding that is a word", (d) => { d.encode = "png"; }, "encode", "not-an-object"],
  ["a size that is a word", (d) => { board(d).size = "fixed"; }, "artboards[0].size", "size"],
  ["an export that is a word", (d) => { board(d).export = "native"; }, "artboards[0].export", "not-an-object"],
  ["margins that are a list", (d) => { board(d).size.pad = [0, 0, 0, 0]; }, "artboards[0].size.pad", "pad"],
  ["layers that are no list", (d) => { board(d).children = { 0: copy(node(d, "sig")) }; }, "artboards[0].children", "not-a-list", "driver"],
  ["attached layers that are no list", (d) => { photo(d).children = { a: 1 }; }, "artboards[0].children[0].children", "not-a-list"],
  ["a group of a word", (d) => { board(d).children.push(createGroup({ id: "g", children: "x" })); }, "artboards[0].children[3].children", "not-a-list"],
  ["adjustments that are no list", (d) => { photo(d).adjustments = { 0: { id: "e", kind: "exposure", v: 9 } }; }, "artboards[0].children[0].adjustments", "not-a-list"],
  ["masks that are no list", (d) => { photo(d).masks = {}; node(d, "t1").occlusion = null; }, "artboards[0].children[0].masks", "not-a-list"],
  ["earlier sources that are no list", (d) => { photo(d).sourceVersions = { 0: { source: { kind: "cloud" } } }; }, "artboards[0].children[0].sourceVersions", "not-a-list"],
  ["a geometry that is a word", (d) => { photo(d).geometry = "whole"; }, "artboards[0].children[0].geometry", "geometry"],
  ["a turn that is a number", (d) => { photo(d).geometry.orient = 1; }, "artboards[0].children[0].geometry", "geometry"],
  ["a crop that is a list", (d) => { photo(d).geometry.crop = [0, 0, 1, 1]; }, "artboards[0].children[0].geometry", "geometry"],
  ["slots that are no table", (d) => { node(d, "frame").slots = "photo"; }, "artboards[0].children[1].slots", "not-an-object"],
  ["cells that are no table", (d) => { node(d, "frame").slots.cells = ["photo"]; }, "artboards[0].children[1].slots.cells", "not-an-object"],
  ["parameters that are no table", (d) => { node(d, "frame").params = []; }, "artboards[0].children[1].params", "not-an-object"],
  ["overrides that are no table", (d) => { node(d, "frame").overrides = []; }, "artboards[0].children[1].overrides", "not-an-object"],
  ["an element's overrides that are a list", (d) => { node(d, "frame").overrides.model = [{ bind: { content: "{weather}" } }]; }, 'artboards[0].children[1].overrides["model"]', "not-an-object"],
  ["a template that is a word", (d) => { d.components[BAR] = "bar"; }, `components["${BAR}"]`, "not-an-object"],
  ["a template of a word", (d) => { d.components[BAR].def = "bar"; }, `components["${BAR}"].def`, "not-an-object"],
  ["a template of a list", (d) => { d.components[BAR].def = d.components[BAR].def.elements; }, `components["${BAR}"].def`, "not-an-object"],
  ["a template's elements that are no list", (d) => { d.components[BAR].def.elements = { 0: { type: "text", content: "{weather}" } }; }, `components["${BAR}"].def.elements`, "not-a-list"],
  ["a template's element that is a word", (d) => { d.components[BAR].def.elements[1] = "{weather}"; }, `components["${BAR}"].def.elements[1]`, "not-an-object"],
  ["a layer shown by a word", (d) => { node(d, "sig").visible = "yes"; }, "artboards[0].children[2].visible", "not-a-boolean"],
  ["an attached layer locked by a number", (d) => { node(d, "t1").locked = 1; }, "artboards[0].children[0].children[0].locked", "not-a-boolean"],
  ["a template hidden by a list", (d) => { node(d, "frame").visible = []; }, "artboards[0].children[1].visible", "not-a-boolean"],
  ["a layer named by a number", (d) => { node(d, "k1").name = 5; }, "artboards[0].children[0].children[1].name", "not-a-string"],
  ["a photo with a style that is a word", (d) => { photo(d).style = "soft"; }, "artboards[0].children[0].style", "not-an-object"],
  ["a photo's corners that are a word", (d) => { photo(d).style = { radius: "15", shadow: 0 }; }, "artboards[0].children[0].style.radius", "bad-number"],
  ["an inner border as wide as a word", (d) => { photo(d).style = { innerBorderWidth: "20" }; }, "artboards[0].children[0].style.innerBorderWidth", "bad-number"],
  ["an inner border of less than no width", (d) => { photo(d).style = { innerBorderWidth: -1 }; }, "artboards[0].children[0].style.innerBorderWidth", "bad-number"],
  ["an inner border of less than no width on a side", (d) => { photo(d).style = { innerBorderWidths: { top: -1 } }; }, "artboards[0].children[0].style.innerBorderWidths.top", "bad-number"],
  ["an inner border whose sides are a number", (d) => { photo(d).style = { innerBorderWidths: 20 }; }, "artboards[0].children[0].style.innerBorderWidths", "not-an-object"],
  ["an inner border in no colour there is", (d) => { photo(d).style = { innerBorderWidth: 20, innerBorderColor: 5 }; }, "artboards[0].children[0].style.innerBorderColor", "not-a-string"],
  ["an inner border on a side that is a word", (d) => { photo(d).style = { innerBorderWidth: 20, innerBorderSides: "top" }; }, "artboards[0].children[0].style.innerBorderSides", "not-a-list"],
  ["an inner border on no side there is", (d) => { photo(d).style = { innerBorderWidth: 20, innerBorderSides: ["top", "start"] }; }, "artboards[0].children[0].style.innerBorderSides[1]", "side"],
  ["an inner border on one side twice", (d) => { photo(d).style = { innerBorderWidth: 20, innerBorderSides: ["top", "top"] }; }, "artboards[0].children[0].style.innerBorderSides[1]", "side"],
  ["a template that gives a photo no such border", (d) => { d.components[BAR].def.canvas.photo = { innerBorderSides: [{}] }; }, `components["${BAR}"].def.canvas.photo.innerBorderSides[0]`, "side"],
  ["a photo named by a table", (d) => { photo(d).name = NO_WORD; }, "artboards[0].children[0].name", "not-a-string"],
  ["a template of the user's whose layers are no list", (d) => { Object.assign(d.components[BAR], { format: "frame-user@1", def: { layers: { 0: { type: "text", tokenSource: { content: "{weather}" } } } } }); }, `components["${BAR}"].def.layers`, "not-a-list"],
  ["a template of the user's with nothing for a layer", (d) => { Object.assign(d.components[BAR], { format: "frame-user@1", def: { layers: [null] } }); }, `components["${BAR}"].def.layers[0]`, "not-an-object"],
  ["deleted elements that are no list", (d) => { node(d, "frame").hidden = { lens: true }; }, "artboards[0].children[1].hidden", "not-a-list"],
  ["detached elements that are no list", (d) => { node(d, "frame").detached = "model"; }, "artboards[0].children[1].detached", "detached-key"],
  ["a detached element that is no key", (d) => { node(d, "frame").detached = ["model", 5]; }, "artboards[0].children[1].detached", "detached-key"],
];

const BROKEN_COLLAGE = [
  ["a fixed artboard without a ratio", (d) => { board(d).size.aspect = { w: 0, h: 5 }; }, "artboards[0].size.aspect", "size-aspect"],
  ["a text on a collage", (d) => { board(d).children.push(text()); }, "artboards[0].children[5]", "fixed-children"],
  ["a photo in no cell", (d) => { delete node(d, "grid").slots.cells.c3; }, "artboards[0].children[3]", "fixed-children", "place"],
  ["two collages", (d) => { board(d).children.push(createInstance({ id: "grid2", component: "builtin:collage-4-grid@1" })); }, "artboards[0].children[5]", "fixed-children"],
  ["no collage", (d) => { d.components["builtin:collage-4-grid@1"].format = "frame-user@1"; }, "artboards[0]", "fixed-children"],
  ["a cell that is turned", (d) => { node(d, "p2").geometry.orient.q = 2; }, "artboards[0].children[1]", "fixed-locked"],
  ["a cell that is straightened", (d) => { node(d, "p1").geometry.angle = 1; }, "artboards[0].children[0]", "fixed-locked"],
  ["a cell with a LUT", (d) => { node(d, "p1").adjustments = copy(photo(EXAMPLES.framed).adjustments); }, "artboards[0].children[0]", "fixed-locked"],
  ["a cell with a mask", (d) => { node(d, "p1").masks = copy(photo(EXAMPLES.framed).masks); }, "artboards[0].children[0]", "fixed-locked"],
  ["text on a cell's photo", (d) => { node(d, "p1").children = [createTextLayer({ id: "t", anchor: { u: 0.5, v: 0.5 } })]; }, "artboards[0].children[0]", "fixed-locked"],
  ["a cell that is mirrored", (d) => { node(d, "p2").geometry.orient.flop = true; }, "artboards[0].children[1]", "fixed-locked"],
  ["a cell whose crop may leave the photo", (d) => { node(d, "p2").geometry.overflow = true; }, "artboards[0].children[1]", "fixed-locked"],
  ["a warped cell", (d) => { node(d, "p2").geometry.warp = {}; }, "artboards[0].children[1]", "fixed-locked"],
  ["a photo in two cells", (d) => { node(d, "grid").slots.cells.c4 = "p1"; }, 'artboards[0].children[4].slots.cells["c4"]', "slot-shared"],
  ["a photo in the collage and in no cell of it", (d) => { const { slots } = node(d, "grid"); slots.photo = slots.cells.c3; delete slots.cells.c3; }, "artboards[0].children[3]", "fixed-children"],
  ["a photo in no cell, which does not fill one either", (d) => { const { slots } = node(d, "grid"); slots.photo = slots.cells.c3; delete slots.cells.c3; node(d, "p4").fit = "crop"; }, "artboards[0].children[3]", "fixed-children"],
  ["a layout's cells that are no list", (d) => { const { def } = d.components["builtin:collage-4-grid@1"]; def.cells = { ...def.cells }; }, 'components["builtin:collage-4-grid@1"].def.cells', "not-a-list"],
  ["a cell's photo that does not fill it", (d) => { node(d, "p3").fit = "crop"; }, 'artboards[0].children[4].slots.cells["c2"]', "cell-fit"],
];

// And nothing else: a check that trips over its neighbours says nothing about
// the rule it is named for. `also` is what cannot be broken alone.
for (const [name, rows] of [["framed", BROKEN], ["framed", MISTYPED], ["collage", BROKEN_COLLAGE]]) {
  for (const [what, change, path, code, ...also] of rows) {
    test(`not sound: ${what}`, () => {
      const problems = validateDoc(changed(change, name));
      assert.ok(problems.some((p) => p.code === code && p.path === path), JSON.stringify(problems));
      assert.deepEqual([...new Set(problems.map((p) => p.code))].sort(), [code, ...also].sort());
    });
  }
}

for (const [what, change, path] of MISTYPED) {
  test(`kept as it is, for the check to refuse: ${what}`, () => {
    const raw = changed(change);
    assert.deepEqual(normalizeDoc(raw).doc, raw);
    assert.ok(validateDoc(normalizeDoc(raw).doc).some((p) => p.path === path));
  });
}

test("sound: what looks like one of those and is not", () => {
  const SOUND = [
    ["keys of elements the template no longer has", (d) => { node(d, "frame").hidden.push("gone"); node(d, "frame").overrides.gone = { text: "x" }; }],
    ["elements detached, one the template no longer has, and none", (d) => { node(d, "frame").detached = ["model", "gone"]; }],
    ["no element detached", (d) => { node(d, "frame").detached = []; }],
    ["a mask nothing refers to", (d) => { node(d, "t1").occlusion = null; }],
    ["slots, overrides and a template's elements that are left out as null", (d) => { Object.assign(node(d, "frame").slots, { photo: null, cells: null }); node(d, "frame").overrides.model = null; d.components[BAR].def.elements = null; }],
  ["a template of a format this app does not know, whatever it is", (d) => { Object.assign(d.components[BAR], { format: "frame-builtin@2", def: ["x"] }); }],
  ["nothing in front of it, on the artboard", (d) => { node(d, "sig").occlusion = null; }],
    ["depth 0", (d) => { node(d, "t1").occlusion.z = 0; }],
    ["a wash, on the photo and on the artboard", (d) => { photo(d).children.push(wash()); board(d).children.push(wash({ id: "w2" })); }],
    ...["left", "center", "right"].map((edge) => [`a text from the ${edge}`, (d) => { node(d, "sig").place.h.edge = edge; }]),
    ...["top", "center", "bottom"].map((edge) => [`a text from the ${edge}`, (d) => { node(d, "sig").place.v.edge = edge; }]),
    ["a group, with a text in it", (d) => { board(d).children.push(createGroup({ id: "g", children: [text()] })); }],
    ["a group on the photo, one in it, and a text in that behind the subject", (d) => { photo(d).children.push(createGroup({ id: "g", children: [wash(), createGroup({ id: "h", children: [attached({ occlusion: { mask: "depth", invert: true, z: 0.4 } })] })] })); }],
    ["a group with nothing in it, on either side", (d) => { photo(d).children.push(createGroup({ id: "g" })); board(d).children.push(createGroup({ id: "h" })); }],
    ["a group that is not there at all, and one that has not said", (d) => { board(d).children.push(createGroup({ id: "g", opacity: 0 }), createGroup({ id: "h" })); delete node(d, "h").opacity; }],
    ["a clip group", (d) => { board(d).children.push(createGroup({ id: "g", kind: "clip", width: 1, height: 1, place: copy(node(d, "sig").place) })); }],
    ["hugging the instance the photo is in", (d) => { board(d).size.target = "frame"; }],
    ["a ratio", (d) => { board(d).size.aspect = "4:5"; }],
    ["a ratio of one's own", (d) => { board(d).size.aspect = { w: 2.35, h: 1 }; }],
    ["an anchor the crop's slack off the photo", (d) => { node(d, "t1").anchor.u = -4e-4; }],
    ["anchors off the photo, past each of its edges", (d) => { node(d, "t1").anchor = { u: 1.2, v: -0.2 }; node(d, "k1").anchor = { u: -0.2, v: 1.2 }; }],
    ["a template's text the user moved along one axis, and one along the other", (d) => { Object.assign(node(d, "frame").overrides, { model: { place: { h: { edge: "left", d: 0.4 }, of: "parent" } }, lens: { place: { h: null, v: { edge: "bottom", d: 0.1 }, of: "parent" } } }); }],
    ["an agent's straightened photo with empty corners, and a text in one", (d) => { photo(d).geometry = { ...copy(DEFAULT_GEOMETRY), angle: 20, overflow: true }; node(d, "t1").anchor.u = 1.1; }],
    ["slices over the default region", (d) => { board(d).slices = { kind: "row", aspectKey: "3:4", custom: null, count: null, auto: true }; }],
    ["slices over a region at the edge", (d) => { board(d).slices = { kind: "row", aspectKey: "3:4", custom: null, count: 2, auto: false, region: { x: 0.3, y: -2e-16, w: 0.7 + 1e-16, h: 1 } }; }],
    ["a straightened crop that fits this photo, and neither a square one nor this one unturned", (d) => { Object.assign(photo(d).geometry, { angle: 5, crop: { cx: 0.5, cy: 0.5, w: 0.95, h: 0.8 } }); }],
    ["a camera's picture, whose shape is not in the document", (d) => { node(d, "k1").geometry.angle = 5; }],
    ["ids that only look like those of a template's nodes", (d) => { node(d, "t1").id = "frames/model"; node(d, "k1").id = "photo/cat"; }],
    ["margins that take away less than that", (d) => { board(d).size.pad = { top: -0.4, right: -0.5, bottom: -0.5, left: -0.4 }; }],
    ["every export there is", (d) => { board(d).export.scale = { mode: "factor", k: 0.5 }; }],
    ["an export in what another mode is in", (d) => { board(d).export.scale = { mode: "native", px: "x", k: {} }; }],
    ["a sticker of no size, and one that has not said", (d) => { node(d, "k1").scale = 0; photo(d).children.push(createImageLayer({ id: "x", anchor: { u: 0, v: 0 }, source: { kind: "file", path: "/s.png" } })); }],
    ["a number of nothing", (d) => { Object.assign(node(d, "sig"), { lineHeight: null, tracking: null, shadowX: -4 }); node(d, "frame").overrides.model = { fontSize: null, place: null, rotation: -4 }; }],
    ["what a template's element leaves out, and one called like the wash it does not have", (d) => { const { elements } = d.components[BAR].def; Object.assign(elements[0], { key: "scrim", content: null, sep: null, color: null, style: { font: null, weight: null } }); elements[1].anchor.v = 0.4; }],
    ["words that are left out, and weights there are", (d) => { Object.assign(node(d, "sig"), { text: null, fontFamily: null, fontWeight: "bold" }); Object.assign(node(d, "t1"), { fontWeight: null, bind: { exif: { fields: ["iso"], labeled: false, sep: null }, from: null, resolved: null } }); }],
    ["a logo of no colour, a picture that has not said its shape, and a source of another kind", (d) => { board(d).children.push(logo({ kind: "personal-logo", key: "me", bind: null }, { tint: { color: null }, natural: { w: 0, h: 0 } }), logo({ kind: "cloud", key: 5, bind: {} }, { id: "other" })); }],
    ["a picture of next to no size", (d) => { board(d).children.push(createImageLayer({ id: "x", source: { kind: "source", sid: "s1" }, width: 1e-300, place: place() })); }],
    ["a pin of a template of the user's that is left out", (d) => { Object.assign(d.components[BAR], { format: "frame-user@1", def: { layers: [{ type: "text", pin: { h: null } }, { type: "text", pin: null, sizeS: null }] } }); }],
    ["a crop wider than its picture, turned: on a 3:2 picture it fits", (d) => { Object.assign(node(d, "k1").geometry, { angle: 30, crop: { cx: 0.5, cy: 0.5, w: 1.1, h: 0.1 } }); }],
    ["hidden, locked and named, and none of it said", (d) => { Object.assign(node(d, "sig"), { visible: false, locked: true, name: "Mine" }); Object.assign(node(d, "frame"), { visible: false, name: "" }); Object.assign(node(d, "t1"), { visible: null, locked: null, name: null }); delete node(d, "k1").visible; delete node(d, "k1").locked; delete node(d, "k1").name; }],
  ];
  for (const [what, change] of SOUND) assert.deepEqual(validateDoc(changed(change)), [], what);
});

test("a photo that is drawn from a repaint of it, or itself with some there, is sound", () => {
  const doc = changed((d) => { repaint(d); repaint(d, { sid: "s3", via: "flatten", job: null }); });
  for (const sid of ["s1", "s2", "s3"]) {
    photo(doc).source.sid = sid;
    assert.deepEqual([validateDoc(doc, { forWrite: true }), normalizeDoc(copy(doc))], [[], { doc, readOnly: null }]);
  }
  // It is told by the picture's own kind: what a sticker was before says nothing of a photo.
  const sticker = changed((d) => { node(d, "k1").sourceVersions = [{ source: { kind: "source", sid: "s1" } }, { source: { kind: "file", path: "/a.png" } }]; });
  assert.deepEqual(validateDoc(sticker), []);
  const others = changed((d) => { photo(d).sourceVersions = [{ source: { kind: "file", path: "/a.png" } }, { source: { kind: "blob", sha1: "b1" }, at: 1 }]; });
  assert.deepEqual(validateDoc(others), []);
});

test("an instance has detached elements only where it is given them, and only a frame's are looked at", () => {
  assert.equal("detached" in createInstance({ id: "i", component: BAR }), false);
  assert.deepEqual(createInstance({ id: "i", component: BAR, detached: ["model"] }).detached, ["model"]);
  const framed = changed((d) => { node(d, "frame").detached = ["model"]; });
  assert.deepEqual(normalizeDoc(framed).doc, framed);
  // What a collage's instance has of it is not a frame's: nothing says what it is there.
  assert.deepEqual(validateDoc(changed((d) => { node(d, "grid").detached = "c1"; }, "collage")), []);
});

// R3's slices (3.3): what is wrong with one is said once, where it is.
test("slices of the artboard are sound in every way they may be, and each mistake is said once", () => {
  const problems = (slices) => validateDoc(changed((d) => { board(d).slices = slices; })).map(({ path, code }) => `${path} ${code}`);
  const at = (side, code) => `artboards[0].slices.${side} ${code}`;
  const SOUND = [
    slicesOver(null, { count: null, auto: true }),
    slicesOver({ x: 0.1, y: 0.2, w: 0.3, h: 0.5 }, { aspectKey: "custom", custom: { w: 7, h: 5 }, count: 10 }),
    slicesOver({ x: 0, y: 0, w: 1, h: 1 }, { aspectKey: "custom", custom: { w: 1, h: 100 }, count: 2 }),
    ...["1:1", "3:4", "2:3", "9:16", "4:5"].map((aspectKey) => slicesOver(null, { aspectKey, custom: { w: 3, h: 4 }, auto: true })),
  ];
  for (const slices of SOUND) assert.deepEqual(problems(slices), [], JSON.stringify(slices));
  assert.deepEqual(problems(slicesOver(null, { count: 11, auto: true })), [at("count", "slices-count")]);
  assert.deepEqual(problems(slicesOver(null, { count: 1, auto: true })), [at("count", "slices-count")]);
  assert.deepEqual(problems(slicesOver(null, { aspectKey: "custom", custom: { w: 0, h: 1 }, auto: true })), [at("custom", "slices-aspect")]);
  assert.deepEqual(problems(slicesOver(null, { custom: { w: 3, h: 101 }, auto: true })), [at("custom", "slices-aspect")]);
  assert.deepEqual(problems(slicesOver(null, { aspectKey: "free", auto: true })), [at("aspectKey", "slices-aspect")]);
  // A region where the default one is, inside the artboard or not: once.
  for (const region of [{ x: 0, y: 0, w: 1, h: 1 }, { x: 0.2, y: 0, w: 0.9, h: 1 }]) {
    assert.deepEqual(problems(slicesOver(region, { auto: true })), [at("region", "slices-region")], JSON.stringify(region));
  }
  // Each where it is, all together.
  assert.deepEqual(problems(slicesOver({ x: 0.2, y: 0, w: 0.9, h: 1 }, { aspectKey: "custom", custom: { w: 0, h: 1 }, count: 11 })),
    [at("custom", "slices-aspect"), at("count", "slices-count"), at("region", "slices-region")]);
});

// Before R3 the split tool kept a region of the turned photo in memory, made on a preview of
// `basis` pixels (`legacy`): no part of a document, nor let through any more.
test("the split from before R3 is no part of a document", () => {
  const problems = (slices) => validateDoc(changed((d) => { board(d).slices = slices; })).map(({ path, code }) => `${path} ${code}`);
  const legacy = "artboards[0].slices slices-legacy";
  const off = "artboards[0].slices.region slices-region";
  assert.deepEqual(problems(slicesOver(null, { custom: { w: 3, h: 4 }, count: null, legacy: true, auto: true })), [legacy]);
  assert.deepEqual(problems(slicesOver(null, { custom: { w: 3, h: 4 }, count: null, basis: { width: 2200, height: 733 }, auto: true })), [legacy]);
  // Its region may not reach past the artboard either, as one of the photo turned could.
  for (const region of [{ x: -0.07, y: 0, w: 1.14, h: 1 }, { x: 0.6, y: 0, w: 0.5, h: 1 }, { x: 0, y: -0.2071, w: 1, h: 1.4142 }]) {
    assert.deepEqual(problems(slicesOver(region, { legacy: true })), [legacy, off], JSON.stringify(region));
  }
  // Each of BROKEN and MISTYPED is said with no option, as it was in the transition.
  for (const [what, change, , code] of [...BROKEN, ...MISTYPED]) {
    assert.ok(validateDoc(changed(change)).some((p) => p.code === code), what);
  }
});

// ── Kinds ────────────────────────────────────────────────────────────────────

const READ_ONLY = [
  ["version 3", (d) => { d.version = 3; }, "newer-version", "version"],
  ["an adjustment layer", (d) => { board(d).children.push({ id: "a", type: "adjustment", blend: "normal", adjustments: [] }); }, "adjustment-layer", "artboards[0].children[3]"],
  ["a node of another type", (d) => { board(d).children.push({ id: "a", type: "video", blend: "normal" }); }, "unknown-node", "artboards[0].children[3]"],
  ["a shape of another kind", (d) => { board(d).children.push(wash({ shape: "blob", place: copy(node(d, "sig").place) })); }, "unknown-node", "artboards[0].children[3].shape"],
  ["a group of another kind", (d) => { board(d).children.push(createGroup({ id: "g", kind: "boolean" })); }, "unknown-group", "artboards[0].children[3]"],
  ["a source of another kind", (d) => { node(d, "k1").source = { kind: "cloud", id: "x" }; }, "unknown-source", "artboards[0].children[0].children[1].source"],
  ["an earlier source of another kind", (d) => { photo(d).sourceVersions = [{ source: { kind: "cloud" }, via: "repaint", at: "2026-12-01" }]; }, "unknown-source", "artboards[0].children[0].sourceVersions[0]"],
  ["a picture made of the photo in a way nobody knows", (d) => { repaint(d, { via: "upscale" }); }, "unknown-source", "artboards[0].children[0].sourceVersions[0].via"],
  ["a template of a newer format", (d) => { d.components["builtin:bar-id@1"].format = "frame-builtin@2"; }, "unknown-format", 'components["builtin:bar-id@1"].format'],
  ["a binding to a token of another name", (d) => { node(d, "sig").bind = { content: "{camera_model} {weather}", from: "driver", resolved: "" }; }, "unknown-token", "artboards[0].children[2].bind"],
  ["a binding to another EXIF field", (d) => { node(d, "sig").bind = { exif: { fields: ["iso", "flash"], labeled: false }, from: "driver", resolved: "" }; }, "unknown-token", "artboards[0].children[2].bind"],
  ["a binding to something else", (d) => { node(d, "sig").bind = { place: true, from: "driver", resolved: "" }; }, "unknown-token", "artboards[0].children[2].bind"],
  ["a binding to EXIF fields that are no list", (d) => { node(d, "sig").bind = { exif: { fields: { 0: "flash" }, labeled: false }, from: "driver", resolved: "" }; }, "unknown-token", "artboards[0].children[2].bind"],
  ["a binding to EXIF that is an empty text, beside one to the date", (d) => { node(d, "sig").bind = { exif: "", content: "{date}", from: "driver", resolved: "" }; }, "unknown-token", "artboards[0].children[2].bind"],
  ["a binding to an empty text of EXIF fields", (d) => { node(d, "sig").bind = { exif: { fields: "", labeled: false }, from: "driver", resolved: "" }; }, "unknown-token", "artboards[0].children[2].bind"],
  ["a binding to EXIF that is a list", (d) => { node(d, "sig").bind = { exif: ["iso"], from: "driver", resolved: "" }; }, "unknown-token", "artboards[0].children[2].bind"],
  ["a binding to EXIF that is a word", (d) => { node(d, "sig").bind = { exif: "iso", from: "driver", resolved: "" }; }, "unknown-token", "artboards[0].children[2].bind"],
  ["an adjustment of another kind", (d) => { photo(d).adjustments[0].kind = "dehaze"; }, "unknown-adjustment", "artboards[0].children[0].adjustments[0]"],
  ["an adjustment called like something every object has", (d) => { photo(d).adjustments[0].kind = "constructor"; }, "unknown-adjustment", "artboards[0].children[0].adjustments[0]"],
  ["a newer LUT", (d) => { photo(d).adjustments[0].v = 2; }, "newer-adjustment", "artboards[0].children[0].adjustments[0]"],
  ["a mask of another kind", (d) => { photo(d).masks[0].kind = "sky"; delete node(d, "t1").occlusion.z; }, "unknown-mask", "artboards[0].children[0].masks[0]"],
  ["a mask called like something every object has", (d) => { photo(d).masks[0].kind = "constructor"; delete node(d, "t1").occlusion.z; }, "unknown-mask", "artboards[0].children[0].masks[0]"],
  ["a newer depth mask", (d) => { photo(d).masks[0].v = 2; }, "newer-mask", "artboards[0].children[0].masks[0]"],
  ["a LUT of a version that is no number", (d) => { photo(d).adjustments[0].v = "1"; }, "newer-adjustment", "artboards[0].children[0].adjustments[0]"],
  ["a process of a version that is no number", (d) => { photo(d).process = { toString: 1, valueOf: 1 }; }, "newer-process", "artboards[0].children[0].process"],
  ["a newer process", (d) => { photo(d).process = 3; }, "newer-process", "artboards[0].children[0].process"],
  ["a warp", (d) => { photo(d).geometry.warp = { corners: [] }; }, "warp", "artboards[0].children[0].geometry.warp"],
  ["two artboards", (d) => { d.artboards.push({ ...copy(board(d)), id: "ab2", children: [] }); }, "unsupported", "artboards"],
  ["a size of another mode", (d) => { board(d).size = { mode: "infinite" }; }, "unsupported", "artboards[0].size.mode"],
  ["a fill of another kind", (d) => { board(d).fill = { kind: "image" }; }, "unsupported", "artboards[0].fill.kind"],
  ["a fill from the photo of another kind", (d) => { board(d).fill = { kind: "derived", from: "photo", mode: "mesh" }; }, "unsupported", "artboards[0].fill.mode"],
  ["a fill that is nothing", (d) => { board(d).fill = ""; }, "unsupported", "artboards[0].fill.kind"],
  ["another file format", (d) => { d.encode.format = "avif"; }, "unsupported", "encode.format"],
  ["an encoding that is a word", (d) => { d.encode = "png"; }, "unsupported", "encode.format"],
  ["a size that is a word", (d) => { board(d).size = "fixed"; }, "unsupported", "artboards[0].size.mode"],
  ["an export size that is a word", (d) => { board(d).export.scale = "native"; }, "unsupported", "artboards[0].export.scale.mode"],
  ["a template with a text of another token", (d) => { d.components["builtin:bar-id@1"].def.elements[0].content = "{weather}"; }, "unknown-token", 'components["builtin:bar-id@1"].def.elements[0].content'],
  ["a template with a row of another EXIF field", (d) => { d.components["builtin:bar-id@1"].def.elements.push({ key: "row", type: "exif", fields: ["iso", "flash"] }); }, "unknown-token", 'components["builtin:bar-id@1"].def.elements[3].fields'],
  ["a template with a row of EXIF fields that are no list", (d) => { d.components[BAR].def.elements.push({ key: "row", type: "exif", fields: { 0: "flash" } }); }, "unknown-token", `components["${BAR}"].def.elements[3].fields`],
  ["a template with a text that is a list", (d) => { d.components[BAR].def.elements[0].content = ["{weather}"]; }, "unknown-token", `components["${BAR}"].def.elements[0].content`],
  ["a template of the user's with a text of another token", (d) => { Object.assign(d.components["builtin:bar-id@1"], { format: "frame-user@1", def: { layers: [{ type: "overlay" }, { type: "text", tokenSource: { content: "{weather}" } }] } }); }, "unknown-token", 'components["builtin:bar-id@1"].def.layers[1].tokenSource'],
  ["a template's text the user bound to another token", (d) => { node(d, "frame").overrides.model = { bind: { content: "{weather}", from: "driver", resolved: "" } }; }, "unknown-token", 'artboards[0].children[1].overrides["model"].bind'],
  ["a template's logo the user took from another kind of source", (d) => { node(d, "frame").overrides.logo = { source: { kind: "cloud", id: "x" } }; }, "unknown-source", 'artboards[0].children[1].overrides["logo"].source'],
  ["an export size of another kind", (d) => { board(d).export.scale = { mode: "megapixels", mp: 12 }; }, "unsupported", "artboards[0].export.scale.mode"],
  ["slices of another kind", (d) => { board(d).slices = { kind: "grid" }; }, "unsupported", "artboards[0].slices.kind"],
  ["a blend mode", (d) => { node(d, "sig").blend = "multiply"; }, "unsupported", "artboards[0].children[2].blend"],
  ["a place from another layer", (d) => { node(d, "sig").place.of = { layer: "photo" }; }, "unsupported", "artboards[0].children[2].place.of"],
  ["a picture that fits another way", (d) => { node(d, "k1").fit = "stretch"; }, "unsupported", "artboards[0].children[0].children[1].fit"],
  ["a matte of another kind", (d) => { node(d, "k1").matte = { kind: "chroma" }; }, "unsupported", "artboards[0].children[0].children[1].matte.kind"],
  ...Object.entries(ADJUSTMENT_KINDS).filter(([, kind]) => !kind.implemented).map(([kind]) => (
    [`${kind}, registered and not made`, (d) => { photo(d).adjustments[0].kind = kind; }, "unimplemented-adjustment", "artboards[0].children[0].adjustments[0]"]
  )),
  ...Object.entries(MASK_KINDS).filter(([, kind]) => !kind.implemented).map(([kind]) => (
    [`a ${kind} mask, registered and not made`, (d) => { photo(d).masks[0].kind = kind; delete node(d, "t1").occlusion.z; }, "unimplemented-mask", "artboards[0].children[0].masks[0]"]
  )),
];

for (const [what, change, reason, at] of READ_ONLY) {
  test(`read-only, kept as it is, and not written: ${what}`, () => {
    const raw = changed(change);
    const { doc, readOnly } = normalizeDoc(raw);
    assert.deepEqual(readOnly, { reason, at });
    assert.deepEqual(doc, raw);
    assert.deepEqual(migrateDoc(raw), { doc, readOnly });
    const refused = validateDoc(raw, { forWrite: true });
    assert.ok(refused.some((p) => p.path === at && (p.code === reason || at === "version")), JSON.stringify(refused));
  });
}

test("a newer version is not filled in", () => {
  const raw = { schema: DOC_SCHEMA, version: 3, artboards: [{ id: "ab" }] };
  assert.deepEqual(migrateDoc(raw), { doc: raw, readOnly: { reason: "newer-version", at: "version" } });
});

test("every file format, every fill from the photo, and every token a template may have", () => {
  for (const change of [
    ...[null, "jpeg", "png", "webp"].map((format) => (d) => { d.encode.format = format; }),
    ...["blur", "palette"].map((mode) => (d) => { board(d).fill = { kind: "derived", from: "photo", mode }; }),
    (d) => { d.components["builtin:bar-id@1"].def.elements.push({ key: "row", type: "exif", fields: BIND_EXIF_FIELDS }, { key: "all", type: "text", content: BIND_TOKENS.map((token) => `{${token}}`).join(" ") }, { key: "logo2", type: "logo", content: "{weather}" }); },
    (d) => { Object.assign(d.components["builtin:bar-id@1"], { format: "frame-user@1", def: { layers: [{ type: "overlay" }, { type: "text", tokenSource: { exif: { fields: ["iso"], labeled: true } } }] } }); },
    (d) => { node(d, "frame").overrides.model = { bind: null, content: "{weather}" }; },
    (d) => { node(d, "sig").bind = { exif: null, content: "{date}", from: "driver", resolved: "" }; },
    (d) => { node(d, "sig").bind = { exif: { fields: null, labeled: false }, from: "driver", resolved: "" }; },
    (d) => { d.components[BAR].def.elements.push({ key: "row", type: "exif", fields: null }, { key: "none", type: "text", content: null }); },
  ]) {
    const doc = changed(change);
    assert.equal(normalizeDoc(doc).readOnly, null, String(change));
    assert.deepEqual(validateDoc(doc, { forWrite: true }), [], String(change));
  }
});

// N18: a flat colour as the built-in templates write one is the document's solid fill.
test("a background of { type: \"solid\" } is read as a fill of kind solid", () => {
  const raw = changed((d) => { board(d).fill = { type: "solid", color: "#fafafa" }; });
  const { doc, readOnly } = normalizeDoc(raw);
  assert.equal(readOnly, null);
  assert.deepEqual(board(doc).fill, { kind: "solid", color: "#fafafa" });
  assert.deepEqual(validateDoc(doc, { forWrite: true }), []);
  // One that says its kind keeps it, and so does what is no fill.
  const gradient = { kind: "gradient", type: "solid", gradient: { angle: 0, stops: [] } };
  assert.deepEqual(board(normalizeDoc(changed((d) => { board(d).fill = gradient; })).doc).fill, gradient);
  assert.equal(board(normalizeDoc(changed((d) => { board(d).fill = null; })).doc).fill, null);
});

test("registered kinds are no structural mistake, only not to be written", () => {
  for (const change of [
    (d) => { board(d).children.push({ id: "a", type: "adjustment", blend: "normal", adjustments: [] }); },
    (d) => { photo(d).adjustments[0].kind = "exposure"; },
  ]) {
    assert.deepEqual(validateDoc(changed(change)), []);
    assert.equal(validateDoc(changed(change), { forWrite: true }).length, 1);
  }
});

test("what this build cannot do is read-only too", () => {
  const doc = EXAMPLES.framed;
  assert.equal(normalizeDoc(doc, { capabilities: {} }).readOnly, null);
  assert.deepEqual(normalizeDoc(doc, { capabilities: { lut: false } }).readOnly, { reason: "no-executor", at: "artboards[0].children[0].adjustments[0]" });
  assert.deepEqual(normalizeDoc(doc, { capabilities: { depth: false } }).readOnly, { reason: "mask-unavailable", at: "artboards[0].children[0].children[0].occlusion" });
  // An adjustment in a depth mask as well, but not a mask nothing uses.
  const local = changed((d) => { node(d, "t1").occlusion = null; photo(d).adjustments[0].mask = { mask: "depth", invert: true, z: 0.5 }; });
  assert.deepEqual(normalizeDoc(local, { capabilities: { depth: false } }).readOnly, { reason: "mask-unavailable", at: "artboards[0].children[0].adjustments[0].mask" });
  // And behind the photo's mask in a group on it; not in one beside it, which has none.
  const grouped = EXAMPLES.groups;
  assert.deepEqual(normalizeDoc(grouped, { capabilities: { depth: false } }).readOnly, { reason: "mask-unavailable", at: "artboards[0].children[0].children[0].children[0].occlusion" });
  const nested = changed((d) => { node(d, "t2").occlusion = node(d, "t1").occlusion; node(d, "t1").occlusion = null; }, "groups");
  assert.deepEqual(normalizeDoc(nested, { capabilities: { depth: false } }).readOnly, { reason: "mask-unavailable", at: "artboards[0].children[0].children[0].children[1].children[1].occlusion" });
  assert.equal(normalizeDoc(changed((d) => { node(d, "t1").occlusion = null; }, "groups"), { capabilities: { depth: false } }).readOnly, null);
  const unused = changed((d) => { node(d, "t1").occlusion = null; });
  assert.equal(normalizeDoc(unused, { capabilities: { depth: false } }).readOnly, null);
});

test("a LUT on a RAW is read-only where a RAW takes none, and on any other picture it is not", () => {
  const capabilities = { lutRaw: false };
  const at = "artboards[0].children[0].adjustments[0]";
  const readOnly = (change, flags = capabilities) => normalizeDoc(changed(change), { capabilities: flags }).readOnly;
  const of = (rendition) => (d) => { d.sources.s1.rendition = rendition; };
  for (const rendition of ["raw-hd", "raw-render", "raw-neutral"]) {
    assert.deepEqual(readOnly(of(rendition)), { reason: "no-executor", at }, rendition);
    for (const flags of [{}, { lutRaw: true }, null]) assert.equal(readOnly(of(rendition), flags), null);
    // None on it, or one that is turned off and draws nothing: only the render that is a LUT's is
    // not to be had.
    const without = rendition === "raw-neutral" ? { reason: "no-executor", at: "artboards[0].children[0].source" } : null;
    for (const off of [(d) => { photo(d).adjustments = []; }, (d) => { photo(d).adjustments[0].enabled = false; }]) {
      assert.deepEqual(readOnly((d) => { of(rendition)(d); off(d); }), without, rendition);
      assert.equal(readOnly((d) => { of(rendition)(d); off(d); }, { lutRaw: true }), null);
    }
    // On a picture made of the RAW, which is there still.
    assert.equal(readOnly((d) => {
      of(rendition)(d);
      d.sources.s2 = { ...d.sources.s1, rendition: "original" };
      photo(d).source = { kind: "source", sid: "s2" };
      photo(d).sourceVersions = [{ source: { kind: "source", sid: "s2" }, via: "repaint" }];
    }), null);
  }
  for (const rendition of ["original", "transcode", undefined]) assert.equal(readOnly(of(rendition)), null);
});

// The render executors choose by the same function (render/executors/index.js).
test("why an adjustment cannot be drawn is one function's answer", () => {
  const lut = { kind: "lut", v: 1, enabled: true };
  assert.equal(adjustmentProblem(lut), null);
  assert.equal(adjustmentProblem(lut, { lut: true }), null);
  assert.equal(adjustmentProblem(lut, { lut: false }), "no-executor");
  assert.equal(adjustmentProblem({ ...lut, v: 2 }), "newer-adjustment");
  assert.equal(adjustmentProblem({ kind: "exposure", v: 1 }), "unimplemented-adjustment");
  assert.equal(adjustmentProblem({ kind: "later", v: 1 }), "unknown-adjustment");
  assert.equal(adjustmentProblem(null), "unknown-adjustment");
});

test("fields nobody knows stay, everywhere", () => {
  const raw = changed((d) => {
    d.later = { a: 1 };
    d.encode.chroma = "4:4:4";
    d.sources.s1.colour = "P3";
    d.components["builtin:bar-id@1"].thumbnail = "x";
    board(d).guides = [1, 2];
    board(d).size.gap = 0.1;
    board(d).export.colorSpace = "p3";
    photo(d).geometry.lens = { k1: 0.1 };
    photo(d).adjustments[0].lut.gamut = "x";
    photo(d).masks[0].later = true;
    node(d, "t1").warpText = 3;
    node(d, "frame").params.later = 4;
    node(d, "sig").place.snap = true;
  });
  assert.deepEqual(normalizeDoc(raw), { doc: raw, readOnly: null });
  assert.deepEqual(validateDoc(raw), []);
});

test("what is left out is filled in, and the document given is not touched", () => {
  const sparse = {
    schema: DOC_SCHEMA, version: DOC_VERSION,
    sources: { s1: { assetId: null, path: "/a.jpg", rendition: "original", fingerprint: null, s1Aspect: 1.5, orientation: 1 } },
    artboards: [{
      id: "ab", driver: "p", children: [
        { id: "p", type: "image", source: { kind: "source", sid: "s1" }, geometry: { angle: 2, crop: { w: 0.5, h: 0.5 } },
          adjustments: [{ id: "lut", kind: "lut", v: 1, lut: { id: "k" } }],
          children: [
            { id: "t", type: "text", anchor: { u: 0.5, v: 0.5 }, text: "a" },
            { id: "k", type: "image", anchor: { u: 0.5, v: 0.5 }, source: { kind: "file", path: "/s.png" }, scale: 0.2 },
            { id: "w", type: "shape", mode: "solid" },
            { id: "gp", type: "group", children: [
              { id: "kg", type: "image", anchor: { u: 0.5, v: 0.5 }, source: { kind: "file", path: "/s.png" }, scale: 0.2 },
              { id: "gg", type: "group", children: [{ id: "tg", type: "text", anchor: { u: 0.5, v: 0.5 }, text: "a" }] },
            ] },
          ] },
        { id: "g", type: "group", children: [{ id: "q", type: "image", source: { kind: "source", sid: "s1" }, width: 0.5, place: { h: { edge: "left", d: 0 }, v: { edge: "top", d: 0 }, of: "parent" } }] },
      ],
    }],
  };
  const before = copy(sparse);
  const { doc, readOnly } = normalizeDoc(sparse);
  assert.deepEqual(sparse, before);
  assert.equal(readOnly, null);
  assert.deepEqual(validateDoc(doc), []);
  assert.deepEqual(doc.encode, { format: null, quality: 92 });
  assert.deepEqual(doc.components, {});
  assert.deepEqual(board(doc).size, { mode: "hug", target: "p", pad: { top: 0, right: 0, bottom: 0, left: 0 }, aspect: null });
  assert.deepEqual(board(doc).export, { scale: { mode: "native" } });
  assert.deepEqual(node(doc, "p").geometry, { ...DEFAULT_GEOMETRY, angle: 2, crop: { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 } });
  assert.deepEqual(node(doc, "p").adjustments[0], { enabled: true, mask: null, strength: 1, id: "lut", kind: "lut", v: 1, lut: { id: "k" } });
  assert.equal(node(doc, "t").occlusion, null);
  assert.equal("children" in node(doc, "k"), false, "an attached picture has no layers");
  assert.equal("children" in node(doc, "kg"), false, "nor has one in a group there");
  assert.deepEqual([node(doc, "kg").occlusion, node(doc, "tg").occlusion], [null, null]);
  assert.deepEqual(node(doc, "gg"), createGroup({ id: "gg", children: [node(doc, "tg")] }));
  assert.equal("occlusion" in node(doc, "gp"), false, "a group is behind nothing itself");
  assert.deepEqual(node(doc, "q").children, [], "one on the artboard has, though empty");
  assert.equal("occlusion" in node(doc, "q"), false);
  assert.equal(node(doc, "w").shape, "wash");
  // Filling in again changes nothing.
  assert.deepEqual(normalizeDoc(doc).doc, doc);
});

test("null, where it says nothing, and undefined are left out", () => {
  const filled = createDoc({ artboards: [createArtboard({ id: "ab" })] });
  for (const nothing of [null, undefined]) {
    assert.deepEqual(createDoc({ sources: nothing, components: nothing, encode: nothing, schema: nothing, version: nothing, artboards: filled.artboards }), filled);
    const bare = createArtboard({ id: "ab", name: nothing, driver: nothing, fill: nothing, slices: nothing, children: nothing, size: nothing, export: nothing });
    assert.deepEqual(bare, filled.artboards[0]);
    assert.deepEqual(createArtboard({ id: "ab", size: { mode: nothing, target: nothing, aspect: nothing, pad: { left: nothing } }, export: { scale: nothing } }), filled.artboards[0]);
    assert.ok(docEquals(filled, createDoc({ artboards: [bare] })));
    assert.deepEqual(createImageLayer({ geometry: { orient: nothing, crop: { w: nothing }, overflow: nothing }, adjustments: nothing, masks: nothing, sourceVersions: nothing }), createImageLayer({}));
    assert.equal(createImageLayer({ adjustments: [{ id: "lut", kind: "lut", v: 1, enabled: nothing, strength: nothing }] }).adjustments[0].enabled, true);
  }
  const given = { ...EXAMPLES.framed, sources: null, components: null };
  assert.deepEqual([normalizeDoc(given).doc.sources, normalizeDoc(given).doc.components], [{}, {}]);
  assert.deepEqual(normalizeDoc({ ...EXAMPLES.framed, version: null }), { doc: EXAMPLES.framed, readOnly: null });
});

test("a depth mask is as soft as it is until told otherwise", () => {
  const masks = (mask) => createImageLayer({ masks: [mask] }).masks[0];
  assert.deepEqual(masks({ id: "depth", kind: "depth", v: 1 }), { id: "depth", kind: "depth", v: 1, feather: DEFAULT_FEATHER, model: null });
  assert.equal(masks({ id: "depth", kind: "depth", v: 1, feather: 0 }).feather, 0);
  assert.deepEqual(masks({ id: "s", kind: "subject", v: 1 }), { id: "s", kind: "subject", v: 1 });
});

test("only a document is one", () => {
  for (const raw of [null, undefined, 3, "x", []]) {
    assert.throws(() => normalizeDoc(raw), TypeError);
    assert.throws(() => migrateDoc(raw), TypeError);
    assert.deepEqual(validateDoc(raw), [{ path: "", code: "not-a-document" }]);
  }
  assert.throws(() => migrateDoc({ schema: "other", version: 2 }), TypeError);
  // Version 1 was only ever in memory.
  for (const version of [undefined, "2", 0, 1, 1.5]) assert.throws(() => migrateDoc({ ...EXAMPLES.framed, version }), RangeError);
});

// Everything `raw` says is in `doc` too; what it has as null may be filled in.
function keeps(doc, raw) {
  if (raw == null) return true;
  if (typeof raw !== "object") return Object.is(doc, raw);
  if (doc === null || typeof doc !== "object" || Array.isArray(doc) !== Array.isArray(raw)) return false;
  return (!Array.isArray(raw) || raw.length === doc.length) && Object.keys(raw).every((key) => keeps(doc[key], raw[key]));
}

for (const [name, example] of Object.entries(EXAMPLES)) {
  test(`the check takes anything, in any place of the ${name} example, and does not throw; reading keeps it`, () => {
    const JUNK = [null, 0, "x", true, [], [null], {}, { id: "photo" }, { toString: 1, valueOf: 1 }, undefined];
    // Every member of the document, as a list of keys to it.
    const paths = [];
    const collect = (value, path) => {
      if (value === null || typeof value !== "object") return;
      for (const key of Object.keys(value)) {
        paths.push([...path, key]);
        collect(value[key], [...path, key]);
      }
    };
    collect(example, []);
    for (const path of paths) {
      for (const junk of JUNK) {
        const doc = changed((d) => {
          const parent = path.slice(0, -1).reduce((value, key) => value[key], d);
          parent[path.at(-1)] = junk;
        }, name);
        assert.doesNotThrow(() => validateDoc(doc, { forWrite: true }), `${path.join(".")} = ${JSON.stringify(junk)}`);
        assert.doesNotThrow(() => normalizeDoc(doc, { capabilities: { lut: false, depth: false } }), `${path.join(".")} = ${JSON.stringify(junk)}`);
        assert.ok(keeps(normalizeDoc(doc).doc, doc), `${path.join(".")} = ${JSON.stringify(junk)}`);
      }
    }
  });
}

test("layers nested without end are not followed there", () => {
  const nested = (depth) => {
    let inner = text();
    for (let i = depth - 1; i > 0; i -= 1) inner = createGroup({ id: `g${i}`, children: [inner] });
    return changed((d) => { board(d).children.push(inner); });
  };
  const at = `artboards[0].children[3]${".children[0]".repeat(99)}`;
  // A hundred deep is as deep as it goes, and all of it is read.
  assert.deepEqual(validateDoc(nested(100), { forWrite: true }), []);
  assert.equal(normalizeDoc(nested(100)).readOnly, null);
  const bare = nested(100);
  delete findNode(bare, "x").node.locked;
  assert.equal(findNode(normalizeDoc(bare).doc, "x").node.locked, false);
  for (const depth of [101, 20000]) {
    const doc = nested(101);
    // `changed` copies through JSON, which has a limit of its own.
    if (depth > 101) for (let i = 101; i < depth; i += 1) board(doc).children[3] = createGroup({ id: `h${i}`, children: [board(doc).children[3]] });
    for (const options of [{}, { forWrite: true }]) assert.deepEqual(validateDoc(doc, options), [{ path: at, code: "too-deep" }]);
    const read = normalizeDoc(doc);
    assert.deepEqual(read.readOnly, { reason: "too-deep", at });
    assert.equal(findNode(read.doc, "x"), null);
    // Further down nothing is filled in, nor lost.
    let [before, after] = [board(doc).children[3], board(read.doc).children[3]];
    for (let i = 1; i < 100; i += 1) [before, after] = [before.children[0], after.children[0]];
    assert.equal(after.children, before.children);
  }
});

test("a number JSON has no word for is not written, wherever it is", () => {
  for (const [change, path] of [
    [(d) => { node(d, "k1").scale = NaN; }, "artboards[0].children[0].children[1].scale"],
    [(d) => { node(d, "t1").fontSize = NaN; }, "artboards[0].children[0].children[0].fontSize"],
    [(d) => { node(d, "sig").opacity = -Infinity; }, "artboards[0].children[2].opacity"],
    [(d) => { photo(d).adjustments[0].strength = Infinity; }, "artboards[0].children[0].adjustments[0].strength"],
    [(d) => { d.encode.quality = NaN; }, "encode.quality"],
    [(d) => { board(d).export.scale = { mode: "width", px: NaN }; }, "artboards[0].export.scale.px"],
    [(d) => { d.later = [[{ a: NaN }]]; }, "later[0][0].a"],
  ]) {
    assert.deepEqual(validateDoc(changed(change)), []);
    assert.deepEqual(validateDoc(changed(change), { forWrite: true }), [{ path, code: "not-finite" }]);
  }
});

test("the registered kinds", () => {
  assert.deepEqual(Object.entries(ADJUSTMENT_KINDS).filter(([, kind]) => kind.implemented).map(([name, kind]) => [name, kind.slot, kind.v]), [["lut", 5, 1]]);
  assert.deepEqual(Object.entries(MASK_KINDS).filter(([, kind]) => kind.implemented).map(([name]) => name), ["depth"]);
  for (const kinds of [ADJUSTMENT_KINDS, MASK_KINDS, SOURCE_KINDS, COMPONENT_FORMATS, BIND_TOKENS, BIND_EXIF_FIELDS, LAYER_SIZE_FIELDS, LAYER_SIZE_FIELDS.text, DEFAULT_GEOMETRY.crop]) {
    assert.ok(Object.isFrozen(kinds));
  }
});

// ── Shapes (3.7) ─────────────────────────────────────────────────────────────

const shape = (kind, patch) => createShapeLayer({ id: "s", shape: kind, width: 100, ...(LINE_KINDS.includes(kind) ? null : { height: 80 }), ...patch });
const ON_PHOTO = "artboards[0].children[0].children[2]";

test("a shape is a wash, which covers what it is in, or one that is put somewhere; a kind not known is no shape of the app's", () => {
  assert.deepEqual(SHAPE_KINDS, ["wash", "rect", "ellipse", "triangle", "polygon", "star", "line", "arrow"]);
  for (const kind of SHAPE_KINDS) {
    const node = { type: "shape", shape: kind };
    assert.deepEqual([isWash(node), isShape(node), isLine(node)], [kind === "wash", kind !== "wash", ["line", "arrow"].includes(kind)], kind);
  }
  for (const node of [{ type: "shape", shape: "blob" }, { type: "shape" }]) assert.deepEqual([isWash(node), isShape(node), isLine(node)], [true, false, false]);
  for (const node of [null, undefined, { type: "text", shape: "rect" }, { type: "image" }]) assert.deepEqual([isWash(node), isShape(node), isLine(node)], [false, false, false]);
});

test("a picture that was added can be edited as the photo is: no photo, no logo, no handwriting, and nothing but a picture", () => {
  const of = (source, more) => isAddedPicture({ type: "image", source, ...more });
  for (const kind of ["file", "library", "asset", "blob"]) assert.equal(of({ kind }), true, kind);
  for (const kind of ["source", "brand-logo", "personal-logo"]) assert.equal(of({ kind }), false, kind);
  assert.equal(of({ kind: "file" }, { generation: { kind: "handwriting" } }), false);
  for (const other of [null, undefined, { type: "text" }, { type: "image" }, { type: "group", children: [] }]) assert.equal(isAddedPicture(other), false);
});

test("the sizes a shape has: a line no height, an ellipse no corners, a wash none", () => {
  const sizes = Object.fromEntries(SHAPE_KINDS.map((kind) => [kind, sizeFieldsOf({ type: "shape", shape: kind }).slice(0, -3)]));
  const all = ["width", "height", "cornerRadius", "strokeWidth"];
  assert.deepEqual(sizes, {
    wash: [], rect: all, triangle: all, polygon: all, star: all, ellipse: ["width", "height", "strokeWidth"], line: ["width", "strokeWidth"], arrow: ["width", "strokeWidth"],
  });
  assert.deepEqual(sizeFieldsOf({ type: "text" }), LAYER_SIZE_FIELDS.text);
  for (const node of [{ type: "group" }, { type: "instance" }, null]) assert.deepEqual(sizeFieldsOf(node), []);
});

test("a shape on the photo has an anchor and may be behind its subject, one beside it a place, as a text has", () => {
  const attachedOne = (kind, patch) => validateDoc(changed((d) => { photo(d).children.push(shape(kind, { anchor: { u: 0.5, v: 0.5 }, ...patch })); }), { forWrite: true });
  const placedOne = (kind, patch) => validateDoc(changed((d) => { board(d).children.push(shape(kind, { place: place(), ...patch })); }), { forWrite: true });
  for (const kind of SHAPE_KINDS.filter((name) => name !== "wash")) {
    assert.deepEqual(attachedOne(kind), [], kind);
    assert.deepEqual(attachedOne(kind, { occlusion: { mask: photo(EXAMPLES.framed).masks[0].id, invert: false, z: 0.5 } }), [], kind);
    assert.deepEqual(attachedOne(kind, { anchor: undefined }), [{ path: `${ON_PHOTO}.anchor`, code: "anchor" }], kind);
    assert.deepEqual(placedOne(kind), [], kind);
    assert.deepEqual(placedOne(kind, { place: undefined }), [{ path: "artboards[0].children[3].place", code: "place" }], kind);
  }
});

test("what is not sound of a shape: how many corners, how far in, a size that is none", () => {
  const problems = (kind, patch) => validateDoc(changed((d) => { photo(d).children.push(shape(kind, { anchor: { u: 0.5, v: 0.5 }, ...patch })); }));
  for (const [kind, field, value, code] of [
    ["polygon", "sides", 2, "shape-corners"], ["polygon", "sides", 5.5, "shape-corners"], ["polygon", "sides", "6", "shape-corners"], ["star", "points", 61, "shape-corners"],
    ["star", "inner", 1.2, "bad-number"], ["star", "inner", -0.1, "bad-number"], ["rect", "cornerRadius", -1, "bad-number"], ["rect", "strokeWidth", -1, "bad-number"],
  ]) assert.deepEqual(problems(kind, { [field]: value }), [{ path: `${ON_PHOTO}.${field}`, code }], `${field} ${value}`);
  for (const [kind, patch] of [["polygon", { sides: 3 }], ["star", { points: 60, inner: 1 }], ["star", { points: null, inner: 0 }], ["rect", { cornerRadius: 0 }]]) assert.deepEqual(problems(kind, patch), []);
  // Another kind of node has no use for them, and says nothing by them.
  assert.deepEqual(validateDoc(changed((d) => { node(d, "t1").sides = 2; })), []);
});

test("a shape of each kind is read as it was written", () => {
  for (const kind of SHAPE_KINDS) {
    const doc = changed((d) => { photo(d).children.push(kind === "wash" ? wash() : shape(kind, { anchor: { u: 0.5, v: 0.5 } })); });
    assert.deepEqual(normalizeDoc(copy(doc)), { doc, readOnly: null }, kind);
  }
});

// ── The tree ─────────────────────────────────────────────────────────────────

test("walking visits every node in drawing order, with its parent", () => {
  const doc = changed((d) => { board(d).children.push(createGroup({ id: "g", children: [text({ id: "in" })] })); });
  const seen = [];
  walkNodes(doc, ({ id }, { parent, path }) => seen.push([id, parent.id, path]));
  assert.deepEqual(seen, [
    ["photo", "ab1", "artboards[0].children[0]"],
    ["t1", "photo", "artboards[0].children[0].children[0]"],
    ["k1", "photo", "artboards[0].children[0].children[1]"],
    ["frame", "ab1", "artboards[0].children[1]"],
    ["sig", "ab1", "artboards[0].children[2]"],
    ["g", "ab1", "artboards[0].children[3]"],
    ["in", "g", "artboards[0].children[3].children[0]"],
  ]);
  assert.equal(findNode(doc, "in").node.text, "");
  assert.equal(findNode(doc, "in").parent.id, "g");
  assert.equal(findNode(doc, "nothing"), null);
});

test("made parts are sound, whatever is left out", () => {
  const doc = createDoc({
    sources: { s1: { assetId: null, path: "/a.jpg", rendition: "original", fingerprint: null, s1Aspect: 1.5, orientation: 1 } },
    artboards: [createArtboard({
      id: "ab", driver: "p",
      children: [
        createImageLayer({ id: "p", source: { kind: "source", sid: "s1" }, children: [
          wash(),
          createTextLayer({ id: "t", anchor: { u: 0, v: 1 } }),
          createImageLayer({ id: "k", anchor: { u: 0, v: 1 }, source: { kind: "file", path: "/s.png" }, scale: 0.1 }),
        ] }),
        createGroup({ id: "g" }),
        text(),
      ],
    })],
  });
  assert.deepEqual(validateDoc(doc, { forWrite: true }), []);
  assert.deepEqual(normalizeDoc(doc), { doc, readOnly: null });
});

// ── Comparing ────────────────────────────────────────────────────────────────

// The same value with every object's keys the other way round.
const reversed = (value) => {
  if (Array.isArray(value)) return value.map(reversed);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).reverse().map(([key, member]) => [key, reversed(member)]));
};

test("equal: key order, undefined members, sources and where 0 came from make no difference", () => {
  const doc = EXAMPLES.framed;
  assert.ok(docEquals(doc, doc));
  assert.ok(docEquals(doc, copy(doc)));
  assert.ok(docEquals(doc, reversed(doc)));
  assert.ok(docEquals(doc, changed((d) => { node(d, "t1").later = undefined; d.extra = undefined; })));
  assert.ok(docEquals(doc, changed((d) => { d.sources.s1.rendition = "raw-hd"; d.sources.s2 = {}; })));
  assert.ok(docEquals(doc, changed((d) => { node(d, "t1").shadowX = -0; })));
  const broken = () => changed((d) => { node(d, "t1").shadowX = NaN; });
  assert.ok(docEquals(broken(), broken()));
});

test("not equal: anything else, to the last bit", () => {
  const doc = EXAMPLES.framed;
  for (const change of [
    (d) => { node(d, "t1").anchor.u = 0.31 + Number.EPSILON / 4; },
    (d) => { node(d, "t1").text = "KYOTO"; },
    (d) => { node(d, "t1").later = null; },
    (d) => { photo(d).children.reverse(); },
    (d) => { board(d).children.pop(); },
    (d) => { photo(d).adjustments[0].strength = 0.71; },
    (d) => { d.components["builtin:bar-id@1"].version = 2; },
    (d) => { d.encode.quality = 90; },
    (d) => { board(d).slices = { kind: "row", aspectKey: "3:4", custom: null, count: null, auto: true }; },
    (d) => { d.artboards = []; },
    (d) => { board(d).children.push(text()); },
    (d) => { d.artboards.push(copy(board(d))); },
    (d) => { photo(d).masks.push({ id: "m2", kind: "depth", v: 1 }); },
  ]) {
    assert.equal(docEquals(doc, changed(change)), false, String(change));
    assert.equal(docEquals(changed(change), doc), false, String(change));
  }
  const having = (later) => changed((d) => { d.later = later; });
  assert.equal(docEquals(having({}), having([])), false);
  assert.equal(docEquals(having({ x: {} }), having({ x: [] })), false);
  assert.equal(docEquals(having({ 0: "a" }), having(["a"])), false);
  assert.equal(docEquals(doc, null), false);
  assert.equal(docEquals(doc, { ...doc, artboards: null }), false);
  assert.ok(docEquals(null, null));
});

test("a part of a document is compared whole", () => {
  assert.ok(valueEquals({ a: [1, { b: 2, c: undefined }], n: NaN }, { n: NaN, a: [1, { b: 2 }] }));
  for (const [a, b] of [[1, 1.0000000000000002], [null, undefined], [null, {}], [{}, []], [[1], [1, 2]], [{ a: 1 }, { a: 1, b: null }], [{}, { constructor: 1 }], ["1", 1], [[0, 1], { 0: 0, 1: 1, length: 2 }]]) {
    assert.equal(valueEquals(a, b), false, JSON.stringify([a, b]));
    assert.equal(valueEquals(b, a), false, JSON.stringify([b, a]));
  }
  // What docEquals leaves out of a document is not left out of a part of one.
  assert.equal(valueEquals({ sources: 1 }, { sources: 2 }), false);
  const slices = slicesOver(null, { auto: true });
  assert.equal(valueEquals({ artboards: [{ slices }] }, { artboards: [{ slices: { ...slices, auto: false } }] }), false);
});

// The default region is not stored (auto, no region): looking at it is no edit. What the
// custom ratio's fields hold while a preset is chosen is none either.
test("the slices are compared as they are, but for a custom ratio not chosen", () => {
  const withSlices = (slices) => changed((d) => { board(d).slices = slicesOver(null, { custom: { w: 3, h: 4 }, count: null, auto: true, ...slices }); });
  const region = { x: 0, y: 0.2, w: 1, h: 0.6 };
  const other = { x: 0.1, y: 0.2, w: 0.8, h: 0.5 };
  assert.ok(docEquals(withSlices({}), withSlices({})));
  assert.ok(docEquals(withSlices({ custom: { w: 3, h: 4 } }), withSlices({ custom: { w: 16, h: 9 } })));
  assert.ok(docEquals(withSlices({ custom: null }), withSlices({ custom: { w: 16, h: 9 } })));
  // Chosen, it is the ratio.
  assert.equal(docEquals(withSlices({ aspectKey: "custom", custom: { w: 3, h: 4 } }), withSlices({ aspectKey: "custom", custom: { w: 16, h: 9 } })), false);
  assert.equal(docEquals(withSlices({ aspectKey: "custom" }), withSlices({ aspectKey: "3:4" })), false);
  // A region the user dragged is an edit, and another one another.
  assert.equal(docEquals(withSlices({ auto: false, region }), withSlices({ auto: false, region: other })), false);
  assert.equal(docEquals(withSlices({}), withSlices({ auto: false, region })), false);
  assert.equal(docEquals(withSlices({ count: 3 }), withSlices({ count: 4 })), false);
  assert.equal(docEquals(withSlices({}), withSlices({ aspectKey: "1:1" })), false);
});

// ── Keys ─────────────────────────────────────────────────────────────────────

const key = (value) => stableHash(withoutIds(value));
// Every id of the photo and what is on it changed, and the references with it.
const renamed = () => changed((d) => {
  photo(d).masks[0].id = "m7";
  photo(d).adjustments[0].id = "a7";
  photo(d).adjustments[0].mask = { mask: "m7", invert: false, z: 0.2 };
  node(d, "t1").occlusion.mask = "m7";
  node(d, "t1").id = "t7";
  node(d, "k1").id = "k7";
  node(d, "t7").bind = { content: "{date}", from: "p7", resolved: "2026.12.01" };
  photo(d).id = "p7";
});
const local = () => changed((d) => {
  photo(d).adjustments[0].mask = { mask: "depth", invert: false, z: 0.2 };
  node(d, "t1").bind = { content: "{date}", from: "photo", resolved: "2026.12.01" };
});

test("a key says nothing about ids", () => {
  assert.equal(key(board(local()).children[0]), key(board(renamed()).children[0]));
  // Content that is called id is not one: which sticker, which LUT.
  assert.notEqual(key(photo(EXAMPLES.framed)), key(photo(changed((d) => { node(d, "k1").source.id = "other"; }))));
  assert.notEqual(key(photo(EXAMPLES.framed)), key(photo(changed((d) => { photo(d).adjustments[0].lut.id = "other"; }))));
  assert.equal(JSON.stringify(withoutIds(photo(EXAMPLES.framed))).includes('"k1"'), false);
  // What a bound text says is in it.
  assert.notEqual(key(photo(local())), key(photo(changed((d) => { photo(d).adjustments = photo(local()).adjustments; node(d, "t1").bind = { content: "{date}", from: "photo", resolved: "2026.12.02" }; }))));
});

test("a key says which mask", () => {
  const two = (mask) => photo(changed((d) => {
    photo(d).masks.push({ id: "second", kind: "depth", v: 1, feather: 0.3, model: null });
    node(d, "t1").occlusion.mask = mask;
  }));
  assert.notEqual(key(two("depth")), key(two("second")));
  assert.deepEqual(withoutIds(two("second")).children[0].occlusion, { mask: 1, invert: false, z: 0.4 });
  // Nothing to look it up in: left as it is.
  assert.deepEqual(withoutIds(two("second").children)[0].occlusion, { mask: "second", invert: false, z: 0.4 });
  // An attached picture's own masks are not its photo's.
  const layer = photo(changed((d) => {
    node(d, "k1").masks = [{ id: "own", kind: "depth", v: 1 }];
    node(d, "k1").occlusion = { mask: "depth", invert: false, z: 0.1 };
    node(d, "k1").adjustments = [{ id: "x", kind: "lut", v: 1, mask: { mask: "own", invert: false, z: 0.1 } }];
  }));
  const sticker = withoutIds(layer).children[1];
  assert.equal(sticker.occlusion.mask, 0);
  assert.equal(sticker.adjustments[0].mask.mask, 0);
});

test("a key says which mask of the photo a layer in a group is behind", () => {
  const layer = photo(EXAMPLES.groups);
  assert.equal(withoutIds(layer).children[0].children[0].occlusion.mask, 0);
  const called = photo(changed((d) => {
    photo(d).masks[0].id = "m7";
    node(d, "t1").occlusion.mask = "m7";
    node(d, "group-1").id = "g9";
  }, "groups"));
  assert.equal(key(called), key(layer));
  const second = photo(changed((d) => {
    photo(d).masks.push({ ...photo(d).masks[0], id: "second" });
    node(d, "t2").occlusion = { mask: "second", invert: false, z: 0.4 };
  }, "groups"));
  assert.equal(withoutIds(second).children[0].children[1].children[1].occlusion.mask, 1);
  // How much of the group is seen is in it.
  assert.notEqual(key(photo(changed((d) => { node(d, "group-1").opacity = 79; }, "groups"))), key(layer));
});

test("making a key leaves the layer alone", () => {
  const layer = photo(copy(EXAMPLES.framed));
  const before = copy(layer);
  withoutIds(layer);
  assert.deepEqual(layer, before);
});
