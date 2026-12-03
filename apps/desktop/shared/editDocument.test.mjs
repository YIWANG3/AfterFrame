import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { URL } from "node:url";
import {
  ADJUSTMENT_KINDS, BIND_EXIF_FIELDS, BIND_TOKENS, COMPONENT_FORMATS, DEFAULT_GEOMETRY, DOC_SCHEMA, DOC_VERSION,
  LAYER_SIZE_FIELDS, MASK_KINDS, SOURCE_KINDS,
  createArtboard, createDoc, createGroup, createImageLayer, createInstance, createShapeLayer, createTextLayer,
  docEquals, findNode, migrateDoc, normalizeDoc, stableHash, validateDoc, walkNodes, withoutIds,
} from "./editDocument.mjs";

// The two documents of section 3.12: a framed photo with text behind its
// subject, and a 2×2 collage.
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

const text = (patch) => createTextLayer({ id: "x", place: { h: { edge: "left", d: 0 }, v: { edge: "top", d: 0 }, of: "parent" }, ...patch });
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
  ["a photo to hug that is a text", (d) => { board(d).driver = "sig"; }, "artboards[0].driver", "driver"],
  ["a photo to hug that fills a box", (d) => { photo(d).fit = "fill"; }, "artboards[0].driver", "driver-fit"],
  ["a photo to hug that is turned as a layer", (d) => { photo(d).rotation = 3; }, "artboards[0].driver", "driver-rotation"],
  ["hugging an instance that does not hold the photo", (d) => { board(d).size.target = "frame"; node(d, "frame").slots = {}; }, "artboards[0].size.target", "hug-target"],
  ["margins that are not numbers", (d) => { board(d).size.pad.left = null; }, "artboards[0].size.pad", "pad"],
  ["a ratio that is not one", (d) => { board(d).size.aspect = "1:0"; }, "artboards[0].size.aspect", "size-aspect"],
  ["an attached layer without an anchor", (d) => { delete node(d, "t1").anchor; }, "artboards[0].children[0].children[0].anchor", "anchor"],
  ["an anchor off the photo", (d) => { node(d, "t1").anchor.u = 1.2; }, "artboards[0].children[0].children[0].anchor", "anchor-range"],
  ["an attached picture with layers of its own", (d) => { node(d, "k1").children = []; }, "artboards[0].children[0].children[1].children", "attached-children"],
  ["an attached group", (d) => { photo(d).children.push(createGroup({ id: "g" })); }, "artboards[0].children[0].children[2]", "attached-type"],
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
  ["today's frame layers", (d) => { board(d).legacyFrame = { layers: [], order: [], mockup: null, scrim: null }; }, "artboards[0].legacyFrame", "legacy-frame"],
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
  ["a cell's photo that does not fill it", (d) => { node(d, "p3").fit = "crop"; }, 'artboards[0].children[4].slots.cells["c2"]', "cell-fit"],
];

// And nothing else: a check that trips over its neighbours says nothing about
// the rule it is named for. `also` is what cannot be broken alone.
for (const [name, rows] of [["framed", BROKEN], ["collage", BROKEN_COLLAGE]]) {
  for (const [what, change, path, code, ...also] of rows) {
    test(`not sound: ${what}`, () => {
      const problems = validateDoc(changed(change, name));
      assert.ok(problems.some((p) => p.code === code && p.path === path), JSON.stringify(problems));
      assert.deepEqual([...new Set(problems.map((p) => p.code))].sort(), [code, ...also].sort());
    });
  }
}

test("sound: what looks like one of those and is not", () => {
  const SOUND = [
    ["keys of elements the template no longer has", (d) => { node(d, "frame").hidden.push("gone"); node(d, "frame").overrides.gone = { text: "x" }; }],
    ["a mask nothing refers to", (d) => { node(d, "t1").occlusion = null; }],
    ["depth 0", (d) => { node(d, "t1").occlusion.z = 0; }],
    ["a wash, on the photo and on the artboard", (d) => { photo(d).children.push(wash()); board(d).children.push(wash({ id: "w2" })); }],
    ["a group, with a text in it", (d) => { board(d).children.push(createGroup({ id: "g", children: [text()] })); }],
    ["a clip group", (d) => { board(d).children.push(createGroup({ id: "g", kind: "clip", width: 1, height: 1, place: copy(node(d, "sig").place) })); }],
    ["hugging the instance the photo is in", (d) => { board(d).size.target = "frame"; }],
    ["a ratio", (d) => { board(d).size.aspect = "4:5"; }],
    ["a ratio of one's own", (d) => { board(d).size.aspect = { w: 2.35, h: 1 }; }],
    ["an anchor the crop's slack off the photo", (d) => { node(d, "t1").anchor.u = -4e-4; }],
    ["an agent's straightened photo with empty corners, and a text in one", (d) => { photo(d).geometry = { ...copy(DEFAULT_GEOMETRY), angle: 20, overflow: true }; node(d, "t1").anchor.u = 1.1; }],
    ["slices over the default region", (d) => { board(d).slices = { kind: "row", aspectKey: "3:4", custom: null, count: null, auto: true }; }],
    ["slices over a region at the edge", (d) => { board(d).slices = { kind: "row", aspectKey: "3:4", custom: null, count: 2, auto: false, region: { x: 0.3, y: -2e-16, w: 0.7 + 1e-16, h: 1 } }; }],
    ["a camera's picture, whose shape is not in the document", (d) => { node(d, "k1").geometry.angle = 5; }],
  ];
  for (const [what, change] of SOUND) assert.deepEqual(validateDoc(changed(change)), [], what);
});

test("the transition allows its three exceptions and nothing else", () => {
  const doc = changed((d) => {
    board(d).legacyFrame = { layers: [], order: [], mockup: null, scrim: null };
    board(d).slices = { kind: "row", aspectKey: "3:4", custom: { w: 3, h: 4 }, count: null, region: null, auto: true, legacy: true };
    node(d, "t1").anchor = { u: -0.2, v: 1.4 };
  });
  assert.deepEqual(validateDoc(doc, { transition: true }), []);
  assert.deepEqual(validateDoc(doc).map((p) => p.code).sort(), ["anchor-range", "legacy-frame", "slices-legacy"]);
  for (const [what, change, , code] of BROKEN.filter(([, , , c]) => !["anchor-range", "legacy-frame", "slices-legacy"].includes(c))) {
    assert.ok(validateDoc(changed(change), { transition: true }).some((p) => p.code === code), what);
  }
});

// ── Kinds ────────────────────────────────────────────────────────────────────

const READ_ONLY = [
  ["version 3", (d) => { d.version = 3; }, "newer-version", "version"],
  ["an adjustment layer", (d) => { board(d).children.push({ id: "a", type: "adjustment", blend: "normal", adjustments: [] }); }, "adjustment-layer", "artboards[0].children[3]"],
  ["a node of another type", (d) => { board(d).children.push({ id: "a", type: "video", blend: "normal" }); }, "unknown-node", "artboards[0].children[3]"],
  ["a rectangle", (d) => { board(d).children.push(wash({ shape: "rect", place: copy(node(d, "sig").place) })); }, "unknown-node", "artboards[0].children[3].shape"],
  ["a group of another kind", (d) => { board(d).children.push(createGroup({ id: "g", kind: "boolean" })); }, "unknown-group", "artboards[0].children[3]"],
  ["a source of another kind", (d) => { node(d, "k1").source = { kind: "cloud", id: "x" }; }, "unknown-source", "artboards[0].children[0].children[1].source"],
  ["an earlier source of another kind", (d) => { photo(d).sourceVersions = [{ source: { kind: "cloud" }, via: "repaint", at: "2026-12-01" }]; }, "unknown-source", "artboards[0].children[0].sourceVersions[0]"],
  ["a template of a newer format", (d) => { d.components["builtin:bar-id@1"].format = "frame-builtin@2"; }, "unknown-format", 'components["builtin:bar-id@1"].format'],
  ["a binding to a token of another name", (d) => { node(d, "sig").bind = { content: "{camera_model} {weather}", from: "driver", resolved: "" }; }, "unknown-token", "artboards[0].children[2].bind"],
  ["a binding to another EXIF field", (d) => { node(d, "sig").bind = { exif: { fields: ["iso", "flash"], labeled: false }, from: "driver", resolved: "" }; }, "unknown-token", "artboards[0].children[2].bind"],
  ["a binding to something else", (d) => { node(d, "sig").bind = { place: true, from: "driver", resolved: "" }; }, "unknown-token", "artboards[0].children[2].bind"],
  ["an adjustment of another kind", (d) => { photo(d).adjustments[0].kind = "dehaze"; }, "unknown-adjustment", "artboards[0].children[0].adjustments[0]"],
  ["an adjustment called like something every object has", (d) => { photo(d).adjustments[0].kind = "constructor"; }, "unknown-adjustment", "artboards[0].children[0].adjustments[0]"],
  ["a newer LUT", (d) => { photo(d).adjustments[0].v = 2; }, "newer-adjustment", "artboards[0].children[0].adjustments[0]"],
  ["a mask of another kind", (d) => { photo(d).masks[0].kind = "sky"; delete node(d, "t1").occlusion.z; }, "unknown-mask", "artboards[0].children[0].masks[0]"],
  ["a newer depth mask", (d) => { photo(d).masks[0].v = 2; }, "newer-mask", "artboards[0].children[0].masks[0]"],
  ["a newer process", (d) => { photo(d).process = 2; }, "newer-process", "artboards[0].children[0].process"],
  ["a warp", (d) => { photo(d).geometry.warp = { corners: [] }; }, "warp", "artboards[0].children[0].geometry.warp"],
  ["two artboards", (d) => { d.artboards.push({ ...copy(board(d)), id: "ab2", children: [] }); }, "unsupported", "artboards"],
  ["a size of another mode", (d) => { board(d).size = { mode: "infinite" }; }, "unsupported", "artboards[0].size.mode"],
  ["a fill of another kind", (d) => { board(d).fill = { kind: "image" }; }, "unsupported", "artboards[0].fill.kind"],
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
  const unused = changed((d) => { node(d, "t1").occlusion = null; });
  assert.equal(normalizeDoc(unused, { capabilities: { depth: false } }).readOnly, null);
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
  assert.deepEqual(node(doc, "q").children, [], "one on the artboard has, though empty");
  assert.equal("occlusion" in node(doc, "q"), false);
  assert.equal(node(doc, "w").shape, "wash");
  // Filling in again changes nothing.
  assert.deepEqual(normalizeDoc(doc).doc, doc);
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

test("the check takes anything, in any place, and does not throw", () => {
  const JUNK = [null, 0, "x", true, [], [null], {}, { id: "photo" }, undefined];
  // Every member of the documents, as a list of keys to it.
  const paths = [];
  const collect = (value, path) => {
    if (value === null || typeof value !== "object") return;
    for (const key of Object.keys(value)) {
      paths.push([...path, key]);
      collect(value[key], [...path, key]);
    }
  };
  for (const name of Object.keys(EXAMPLES)) {
    paths.length = 0;
    collect(EXAMPLES[name], []);
    for (const path of paths) {
      for (const junk of JUNK) {
        const doc = changed((d) => {
          const parent = path.slice(0, -1).reduce((value, key) => value[key], d);
          parent[path.at(-1)] = junk;
        }, name);
        assert.doesNotThrow(() => validateDoc(doc, { forWrite: true }), `${path.join(".")} = ${JSON.stringify(junk)}`);
        assert.doesNotThrow(() => normalizeDoc(doc, { capabilities: { lut: false, depth: false } }), `${path.join(".")} = ${JSON.stringify(junk)}`);
      }
    }
  }
});

test("the registered kinds", () => {
  assert.deepEqual(Object.entries(ADJUSTMENT_KINDS).filter(([, kind]) => kind.implemented).map(([name, kind]) => [name, kind.slot, kind.v]), [["lut", 5, 1]]);
  assert.deepEqual(Object.entries(MASK_KINDS).filter(([, kind]) => kind.implemented).map(([name]) => name), ["depth"]);
  for (const kinds of [ADJUSTMENT_KINDS, MASK_KINDS, SOURCE_KINDS, COMPONENT_FORMATS, BIND_TOKENS, BIND_EXIF_FIELDS, LAYER_SIZE_FIELDS, LAYER_SIZE_FIELDS.text, DEFAULT_GEOMETRY.crop]) {
    assert.ok(Object.isFrozen(kinds));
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
  ]) assert.equal(docEquals(doc, changed(change)), false, String(change));
  assert.equal(docEquals(doc, null), false);
  assert.ok(docEquals(null, null));
});

test("the default split region is not an edit", () => {
  const withSlices = (slices) => changed((d) => { board(d).slices = { kind: "row", aspectKey: "3:4", custom: { w: 3, h: 4 }, count: null, legacy: true, ...slices }; });
  const region = { x: 0, y: 0.2, w: 1, h: 0.6 };
  const other = { x: 0.1, y: 0.2, w: 0.8, h: 0.5 };
  const basis = { width: 2200, height: 733 };
  // Made, and not yet; made for another shape of the photo.
  assert.ok(docEquals(withSlices({ auto: true, region: null, basis: null }), withSlices({ auto: true, region, basis })));
  assert.ok(docEquals(withSlices({ auto: true, region }), withSlices({ auto: true, region: other })));
  assert.ok(docEquals(withSlices({ auto: false, region: null }), withSlices({ auto: true, region })));
  // A region the user dragged is.
  assert.equal(docEquals(withSlices({ auto: false, region }), withSlices({ auto: false, region: other })), false);
  assert.equal(docEquals(withSlices({ auto: true, region }), withSlices({ auto: false, region: other })), false);
  assert.equal(docEquals(withSlices({ auto: true, region: null }), withSlices({ auto: false, region })), false);
  assert.equal(docEquals(withSlices({ auto: true, count: 3 }), withSlices({ auto: true, count: 4 })), false);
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
  photo(d).id = "p7";
});
const local = () => changed((d) => { photo(d).adjustments[0].mask = { mask: "depth", invert: false, z: 0.2 }; });

test("a key says nothing about ids", () => {
  assert.equal(key(board(local()).children[0]), key(board(renamed()).children[0]));
  // Content that is called id is not one: which sticker, which LUT.
  assert.notEqual(key(photo(EXAMPLES.framed)), key(photo(changed((d) => { node(d, "k1").source.id = "other"; }))));
  assert.notEqual(key(photo(EXAMPLES.framed)), key(photo(changed((d) => { photo(d).adjustments[0].lut.id = "other"; }))));
  assert.equal(JSON.stringify(withoutIds(photo(EXAMPLES.framed))).includes('"k1"'), false);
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

test("making a key leaves the layer alone", () => {
  const layer = photo(copy(EXAMPLES.framed));
  const before = copy(layer);
  withoutIds(layer);
  assert.deepEqual(layer, before);
});
