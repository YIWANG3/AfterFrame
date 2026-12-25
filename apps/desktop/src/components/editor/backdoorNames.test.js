// The end-to-end specs and the bench read and write the editor by the document's nodes. What the
// test back door (editorTestApi.js) had before, the v1 layers and the fields of the v1 state, is
// not there any more, and a spec that went on by such a name would not say so: undefined is alike
// in two states, is not what it must not be, and `?? null` makes null of it. So a spec reads none
// of those names, and has none in a string to read by, but where it is a word of something else.
// What this doesn't see: "crop" and "layers" in a string, a tool's name and a place's all over the
// specs, and code that is in a string.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseAst } from "vite";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../../../../../", import.meta.url));
const FOLDERS = ["apps/desktop/e2e", "apps/desktop/e2e-web", "scripts/bench-editor"];
// It writes and reads a build from before the document too, by that build's names.
const BY_EITHER_DOOR = "scripts/bench-editor/backdoor.js";

// Named nowhere, not in a comment either.
const METHODS = /\b(setTestLayers|moveLayer|getLayerCount|getFrameLayers|stickerPathKind)\b/;
// Read off nothing, and no string: of the state, and of a layer.
const FIELDS = [
  "layers", "hasCrop", "aspectKey", "quarterTurns", "freeAngle", "flipX", "flipY", "crop",
  "canvasPad", "canvasBg", "canvasAspect", "canvasPhoto", "canvasMockup",
  "fromPreset", "presetKey", "presetId", "zPosition", "stickerPath", "naturalWidth",
];
// But these are strings of their own: openTool("crop"), goTo("layers").
const WORDS = ["crop", "layers"];
// But off what has such a word of its own, by what that is called where it is read.
const OWN = {
  crop: ["geometry", "require"], // the photo node's geometry; helpers/pixels.js's crop()
  aspectKey: ["split", "splitState", "getSplitState"],
  naturalWidth: ["img", "el", "querySelector"], // an <img>'s; `image` is what a leaf is called too
};
// And where that has no such name, by file: how many times.
const ALLOWED = {
  "apps/desktop/e2e/07-depth.spec.js": { naturalWidth: 1 }, // an Image's
  "apps/desktop/e2e/108-mcp-crop-heic.spec.js": { naturalWidth: 1 }, // the same
  "apps/desktop/e2e/123-layer-glow-parity.spec.js": { layers: 1 }, // the spec's own list, handed to the page
  "apps/desktop/e2e/131-depth-follows-geometry.spec.js": { layers: 1 }, // an option of the spec's own
  "apps/desktop/e2e/139-frame-reference.spec.js": { layers: 1 }, // how many a template has
  "apps/desktop/e2e/141-text-into-margin.spec.js": { layers: 1 }, // a user template's file
  "apps/desktop/e2e/159-save-document.spec.js": { naturalWidth: 1 }, // an Image's
  "apps/desktop/e2e/164-split-artboard.spec.js": { aspectKey: 1, crop: 2 }, // the split's state; the cases' own
  "apps/desktop/e2e/184-layer-canvas.spec.js": { layers: 49 }, // what the layer canvas says of itself
  "apps/desktop/e2e/190-reference-image.spec.js": { naturalWidth: 1 }, // an <img>'s
  "apps/desktop/e2e/222-groups-and-reparent.spec.js": { layers: 3 }, // a user template's file
  "apps/desktop/e2e/226-first-run.spec.js": { naturalWidth: 1 }, // an <img>'s, by toHaveJSProperty
  "apps/desktop/e2e/227-cutout-layer.spec.js": { naturalWidth: 1 }, // an <img>'s
  "apps/desktop/e2e/24-handwriting.spec.js": { naturalWidth: 1 }, // an Image's
  "apps/desktop/e2e/33-split.spec.js": { aspectKey: 4 }, // the split's state
  "apps/desktop/e2e/41-text-layer-panel.spec.js": { layers: 5 }, // the spec's own editsSoFar()
  "apps/desktop/e2e/54-frame-user-templates.spec.js": { layers: 3 }, // a user template's file
  "apps/desktop/e2e/55-personal-logos.spec.js": { layers: 1 }, // the same
  "apps/desktop/e2e/68-remembered-choices.spec.js": { aspectKey: 1 }, // the split's state
  "apps/desktop/e2e/86-lightbox-pin.spec.js": { naturalWidth: 1 }, // an <img>'s
  "scripts/bench-editor/layers.js": { layers: 1 }, // the row's own list
};

// The scripts of a folder, those of the folders in it too; not of a run's own (.remote, .artifacts).
const scriptsIn = (folder) => readdirSync(join(ROOT, folder), { withFileTypes: true }).flatMap((entry) => {
  const path = `${folder}/${entry.name}`;
  if (entry.isDirectory()) return entry.name.startsWith(".") ? [] : scriptsIn(path);
  return /\.[cm]?js$/.test(entry.name) ? [{ path, text: readFileSync(join(ROOT, path), "utf8") }] : [];
});

const lineAt = (text, index) => text.slice(0, index).split("\n").length;

// What an expression is called by its last word: `s.photo.geometry` geometry, `await split()` split.
function calledBy(node) {
  if (node?.type === "Identifier") return node.name;
  if (node?.type === "MemberExpression") return node.computed ? null : node.property.name;
  return node ? calledBy(node.callee ?? node.argument ?? node.expression) : null;
}

// What a string says that is written out: "name", `name`.
const saidBy = (node) => (node.type === "TemplateLiteral" && !node.expressions.length ? node.quasis[0].value.cooked : node.value);

// Where a script reads one of FIELDS that is no other's own word: `of.name`, `of?.name`,
// `of["name"]`, `const { name } = of`, `({ name }) => …`; and where a string is one, which is to
// read by: `for (const key of ["name"]) of[key]`, `toHaveProperty("name")`. A key that is written,
// a title and a local's name are none.
function readsIn(text) {
  const reads = [];
  const read = (key, computed, of) => {
    const name = computed ? saidBy(key) : key.name ?? key.value;
    if (FIELDS.includes(name) && !OWN[name]?.includes(of)) reads.push({ name, line: lineAt(text, key.start) });
    if (computed && name === undefined) walk(key);
  };
  // `of`: what a pattern takes apart, by its last word.
  function walk(node, of = null) {
    if (!node || typeof node !== "object") return;
    switch (node.type) {
      case "MemberExpression":
        read(node.property, node.computed, calledBy(node.object));
        walk(node.object);
        break;
      case "ObjectPattern":
        for (const each of node.properties) {
          if (each.type !== "Property") continue;
          read(each.key, each.computed, of);
          walk(each.value, each.key.name ?? each.key.value);
        }
        break;
      case "VariableDeclarator":
        walk(node.id, calledBy(node.init));
        walk(node.init);
        break;
      case "AssignmentExpression":
        walk(node.left, calledBy(node.right));
        walk(node.right);
        break;
      case "AssignmentPattern":
        walk(node.left, of);
        walk(node.right);
        break;
      case "Property": // of an object that is written
        if (node.computed) walk(node.key);
        walk(node.value);
        break;
      case "Literal":
      case "TemplateLiteral": {
        const name = saidBy(node);
        if (FIELDS.includes(name) && !WORDS.includes(name)) reads.push({ name, line: lineAt(text, node.start) });
        node.expressions?.forEach((each) => walk(each));
        break;
      }
      default:
        for (const child of Object.values(node)) walk(child);
    }
  }
  walk(parseAst(text));
  return reads;
}

describe("the names the test back door had before", () => {
  const scripts = FOLDERS.flatMap(scriptsIn).filter(({ path }) => path !== BY_EITHER_DOOR);
  const namesIn = (text) => readsIn(text).map(({ name }) => name);

  it("are looked for in every spec, helper and script of the bench", () => {
    const paths = scripts.map(({ path }) => path);
    expect(paths.length).toBeGreaterThan(250);
    expect(paths).toEqual(expect.arrayContaining([
      "apps/desktop/e2e/150-layers-panel.spec.js", "apps/desktop/e2e/helpers/document.js", "apps/desktop/e2e-web/12-web-layer-canvas.spec.js", "scripts/bench-editor/deep.js",
      ...Object.keys(ALLOWED),
    ]));
  });

  it("are known where one is read, and not where it is another's word or no read", () => {
    expect(namesIn("s.layers; s?.canvasPad.bottom; (await state()).freeAngle; s['aspectKey']; leaf.crop")).toEqual(["layers", "canvasPad", "freeAngle", "aspectKey", "crop"]);
    expect(namesIn("const { layers: [first], canvasBg = null } = await state(); ({ quarterTurns } = s);")).toEqual(["layers", "canvasBg", "quarterTurns"]);
    expect(namesIn("leaves.filter(({ fromPreset }) => fromPreset); for (const { presetKey } of leaves) use(presetKey);")).toEqual(["fromPreset", "presetKey"]);
    expect(namesIn(`
      const { photo: { geometry: { crop } } } = await state();
      const { crop: cut } = require("./helpers/pixels");
      use(s.photo.geometry.crop, before.geometry?.crop, (await split()).aspectKey, document.querySelector("img").naturalWidth, img.naturalWidth, img["naturalWidth"]);
    `)).toEqual([]);
    expect(namesIn("test('the layers', () => { const layers = [{ layers, fromPreset: true }]; put(layers); });")).toEqual([]);
  });

  it("are known in a string to read by, but for a tool's name and a place's", () => {
    expect(namesIn("for (const key of ['crop', 'imageZoom', 'freeAngle']) expect(smaller[key], key).toEqual(before[key]);")).toEqual(["freeAngle"]);
    expect(namesIn("const KEYS = [\"presetId\", \"text\"]; field(s, 'quarterTurns'); expect(s).not.toHaveProperty(\"canvasBg\");")).toEqual(["presetId", "quarterTurns", "canvasBg"]);
    expect(namesIn("s[`canvasPad`]; s[`crop`]; s[wide ? 'flipX' : 'flipY']; const { [`hasCrop`]: cut, ['layers']: all } = s; `${s.zPosition}`;")).toEqual(["canvasPad", "crop", "flipX", "flipY", "hasCrop", "layers", "zPosition"]);
    expect(namesIn("await openTool(w, 'crop'); await goTo(\"layers\"); test('the freeAngle of a photo', run); put({ 'freeAngle': 3 }); note(`${name}freeAngle`);")).toEqual([]);
  });

  it("are no method's that a spec calls or speaks of", () => {
    const named = scripts.flatMap(({ path, text }) => text.split("\n").flatMap((line, i) => (METHODS.test(line) ? [`${path}:${i + 1} ${line.trim()}`] : [])));
    expect(named).toEqual([]);
  });

  it("are read of nothing but what has such a word of its own", () => {
    const wrong = scripts.filter(({ text }) => FIELDS.some((name) => text.includes(name))).flatMap(({ path, text }) => {
      const reads = readsIn(text);
      return FIELDS.flatMap((name) => {
        const lines = reads.filter((each) => each.name === name).map(({ line }) => line);
        const allowed = ALLOWED[path]?.[name] ?? 0;
        return lines.length === allowed ? [] : [`${path}: ${name} is read ${lines.length} times, not ${allowed}: lines ${lines.join(", ")}`];
      });
    });
    expect(wrong).toEqual([]);
  });
});
