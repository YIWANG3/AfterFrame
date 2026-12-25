// Every call a save makes, of its canvases and of the main process, over a fixed corpus of
// edits (testing/saveCorpus.js), to the last digit of every number: a document's calls are
// kept as one hash (testing/saveCorpus.calls.json). A change that moves one number of one of
// them, or their order, fails here with the names of the documents it moves.
//
// CALLS_OUT=<folder> writes the calls themselves there, a file a document, a call a line. A
// hash only says that a save is another; the folder of a tree without the change and that of
// one with it, compared, say how. CALLS_UPDATE=1 writes the hashes anew: only where the
// change is meant, and the pull request says which calls moved.
//
// Random edits are not kept here: what a seed makes changes with doc/testing/editOperations.js.

import "./testing/nearestSines"; // first: see there
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { env } from "node:process";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { validateDoc } from "../../../../shared/editDocument.mjs";
import { affine } from "../../../../shared/editGeometry.mjs";
import { saveRecipe } from "../../../agent/editRecipe";
import { testHooksInPlace } from "../../../testing/testHooksInPlace";
import { createBoardLayout } from "../doc/boardLayout";
import { photoOf } from "../doc/commands";
import { cameraOf } from "../doc/layout";
import { drawnPath } from "../doc/pictures";
import { seenLeaves } from "../doc/seenNodes";
import { canvasMockupAsset } from "../imageMath";
import { FONT_OPTIONS, applyTextCase } from "../textState";
import { depthPlacement } from "./depthProjection";
import { layerDrawer } from "./drawLayers";
import { fontHasGlyph } from "./frameGlyphs";
import { imageOf, planDocument } from "./renderPlan";
import { saveDocument } from "./saveDocument";
import { hashOf, recorded, textOf } from "./testing/recordedSave";
import { recorder } from "./testing/recordingContext";
import { agentEntries, corpusEnv, corpusGroups, marginGroups } from "./testing/saveCorpus";

vi.mock("../../../api", async () => (await import("./testing/recordedSave")).bridge);
vi.mock("./encodeCanvas", async () => (await import("./testing/recordedSave")).encoder);
vi.mock("../mockups", async (original) => ({ ...(await original()), ...(await import("./testing/recordedSave")).cameras }));

const hooks = testHooksInPlace();

const CALLS = new URL("./testing/saveCorpus.calls.json", import.meta.url);
const UPDATE = env.CALLS_UPDATE === "1";
const OUT = env.CALLS_OUT;
const kept = UPDATE ? {} : JSON.parse(readFileSync(CALLS, "utf8"));
const seen = {};

// Whether a font has an α of its own is asked of a canvas once a family and kept
// (frameGlyphs): asked here, it is in no save's calls, whichever test runs first or alone.
beforeAll(() => {
  vi.stubGlobal("document", recorder().document);
  // The text panel's, and the templates' own.
  for (const family of [...FONT_OPTIONS.map((font) => font.family), "Outfit"]) fontHasGlyph(family, "α");
  vi.unstubAllGlobals();
});
afterAll(() => {
  if (UPDATE) writeFileSync(CALLS, `${JSON.stringify(Object.fromEntries(Object.entries(seen).sort()), null, 2)}\n`);
});

// ── One save ─────────────────────────────────────────────────────────────────

const PHOTO = "/photos/photo.jpg";

// The size of the photo's depth field.
const FIELD = { fw: 48, fh: 32 };

const layoutsOf = (entry) => createBoardLayout({ s1: entry.s1, blobs: entry.blobs, env: () => corpusEnv(entry.exif) });
// What the picture of a node of an entry is drawn of: a path or a data: URL.
const srcOf = (node, { blobs }) => node.src || drawnPath(node, blobs);

// A LUT's grade: a copy of the cut, as gradeCanvas makes one.
const grade = (lut) => lut && (async (canvas) => {
  const graded = document.createElement("canvas");
  graded.width = canvas.width;
  graded.height = canvas.height;
  graded.getContext("2d").drawImage(canvas, 0, 0);
  return graded;
});

function depthFieldOn(r) {
  const canvas = r.document.createElement("canvas");
  canvas.width = FIELD.fw;
  canvas.height = FIELD.fh;
  return { canvas, ...FIELD };
}

/** An entry of the corpus saved with what the editor has of it: its pictures, its files, its
 *  layout, its depth and its LUT. Written over the photo, it is read from the copy that was
 *  made of the photo first (useHeldOriginal). */
const documentSave = (entry) => (r) => {
  const layouts = layoutsOf(entry);
  const picture = r.picture("photo", entry.s1.w, entry.s1.h);
  if (entry.source === "downsampled") picture.downsampled = true;
  const layout = layouts.layoutOf(entry.doc);
  const stickers = new Map(seenLeaves(entry.doc, layout).filter(({ type }) => type === "image")
    .map((node) => [srcOf(node, entry), r.picture(srcOf(node, entry), node.natural.w, node.natural.h)]));
  const { sid } = photoOf(entry.doc).source;
  const { overwrite } = entry;
  if (entry.canvasArea) hooks().setCanvasAreaLimit(entry.canvasArea);
  return saveDocument(entry.doc, {
    layout,
    sources: { [sid]: { picture, pixelPath: overwrite ? "/held/1/photo.jpg" : PHOTO, version: overwrite ? null : "as loaded" } },
    depth: { [sid]: entry.depth ? depthFieldOn(r) : null },
    blobs: entry.blobs,
    pictures: layerDrawer(stickers),
    grade,
    measure: corpusEnv(entry.exif).measure,
  }, {
    savePath: overwrite ? PHOTO : `/out/saved.${entry.format}`,
    originPath: PHOTO,
    register: "best-effort",
    overwrite: overwrite && { id: "held-1", restore: overwrite.restore },
    tooLargeLabel: overwrite ? "too large" : undefined,
  });
};

/** An agent's recipe saved, as edit_asset's handler does. */
const agentSave = ({ s1, recipe }) => (r) => saveRecipe(
  { pixelPath: "/photos/agent.jpg", originPath: "/photos/agent.jpg", assetId: "agent", savePath: "/out/agent.png", ...recipe },
  {
    picture: r.picture("photo", s1.w, s1.h),
    loadImage: async (path) => Object.assign(r.picture(path, 900, 600), { src: path }),
    measure: corpusEnv().measure,
  },
);

// ── What a save is held to ───────────────────────────────────────────────────

const isCanvas = (name) => /^c\d+$/.test(name);
const callsOf = (log, name) => log.filter(([, call]) => call === name);

/** Which way a save went, by its calls. */
function routeOf({ log }) {
  if (log.some(([what]) => what === "encode")) return "canvas";
  if (log.some(([, call, , edit]) => call === "overwriteOriginal" && edit.original)) return "original";
  return log.some(([, call]) => call === "processAndSave" || call === "overwriteOriginal") ? "sharp" : "none";
}

/** The size of the canvas a save encoded, as its calls set it; none where it encoded none. */
function encodedSize({ log }) {
  const at = log.findIndex(([what]) => what === "encode");
  if (at < 0) return { width: null, height: null };
  const canvas = log[at][1];
  const last = (side) => log.slice(0, at).findLast(([on, key]) => on === canvas && key === side)[2];
  return { width: last("width"), height: last("height") };
}

/**
 * What a save of these nodes must have drawn, whichever way it is made: the photo, the
 * camera, every sticker and logo, every line of text. A save that draws none of it, or
 * fails, is none to keep the calls of. And it says of itself what it did: the way it went
 * and the size of the file.
 */
function expectDrawn(run, { name, nodes, hasCamera = false, throws = null }) {
  if (throws) {
    expect(run.error, name).toMatch(throws);
    return;
  }
  expect(run.error, name).toBeUndefined();
  const route = routeOf(run);
  expect(run.saved.route, name).toBe(route);
  const { width, height } = run.saved;
  expect({ width, height }, name).toEqual(encodedSize(run));
  const [words, pictures] = ["text", "image"].map((kind) => nodes.filter(({ type }) => type === kind));
  if (route !== "canvas") {
    expect(["sharp", "original"], name).toContain(route);
    expect([...words, ...pictures], name).toEqual([]);
    return;
  }
  // A logo with no path is a picture of the layout's own, which the recorder has no name for.
  const drawn = callsOf(run.log, "drawImage").map(([, , picture]) => (picture.startsWith("{") ? "a logo" : picture)).filter((picture) => !isCanvas(picture));
  const wanted = ["photo", ...(hasCamera ? ["camera"] : []), ...pictures.map(({ src }) => src ?? "a logo")];
  expect([...new Set(drawn)].sort(), name).toEqual([...new Set(wanted)].sort());
  const lines = words.flatMap(({ text, textCase }) => (applyTextCase(text, textCase) || " ").split("\n").filter(Boolean));
  expect(callsOf(run.log, "fillText").length, name).toBe(lines.length);
}

/** What a corpus entry's save has to draw: what is seen of it, but for what the user moved
 *  wholly off the artboard, and its camera where its picture is there. */
function toDraw(entry) {
  const layouts = layoutsOf(entry);
  const away = layouts.offBoardOf(entry.doc);
  const layout = layouts.layoutOf(entry.doc);
  const mockup = cameraOf(layout);
  return {
    name: entry.name,
    nodes: seenLeaves(entry.doc, layout).filter(({ id }) => !away.includes(id)).map((node) => (node.type === "image" ? { ...node, src: srcOf(node, entry) } : node)),
    hasCamera: !!canvasMockupAsset({ mockup }) && entry.camera === "loaded",
    throws: entry.throws,
  };
}

/** Holds a save to the hash kept of it: what is wrong with it in words, or nothing. */
function wrongOf(name, run) {
  if (OUT) {
    const file = `${OUT}/${name}.txt`;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, textOf(run));
  }
  seen[name] = hashOf(run);
  if (UPDATE) return [];
  if (!(name in kept)) return [`${name}: not in saveCorpus.calls.json`];
  return kept[name] === seen[name] ? [] : [`${name}: the save makes other calls`];
}

// ── The corpus ───────────────────────────────────────────────────────────────

const GROUPS = { ...corpusGroups(), ...marginGroups() };
const named = (group, name) => GROUPS[group]().find((entry) => entry.name === name);
const routes = {};

describe("a save's calls, over the corpus", () => {
  // As the editor could have them: the built app's run of the corpus loads them whole
  // (loadDocument), which takes nothing less.
  it("are of documents the editor could have", () => {
    const unsound = Object.values(GROUPS).flatMap((make) => make())
      .map(({ name, doc }) => [name, validateDoc(doc)])
      .filter(([, problems]) => problems.length);
    expect(unsound).toEqual([]);
  });

  it.each(Object.entries(GROUPS))("are the ones kept, and draw all there is: %s", async (_group, make) => {
    const wrong = [];
    for (const entry of make()) {
      const run = await recorded(entry, documentSave(entry));
      expectDrawn(run, toDraw(entry));
      routes[entry.name] = routeOf(run);
      wrong.push(...wrongOf(entry.name, run));
    }
    expect(wrong).toEqual([]);
  });

  it("are the ones kept, and draw all there is: the agent's recipes", async () => {
    const wrong = [];
    for (const { name, s1, recipe } of agentEntries()) {
      const run = await recorded({ name, source: "file" }, agentSave({ s1, recipe }));
      expectDrawn(run, {
        name,
        nodes: (recipe.layers ?? []).map(({ type = "text", text, path }) => ({ type: type === "sticker" ? "image" : type, text, src: path })),
        // A document has no word for half a quarter turn.
        throws: name === "agent/half-turn" ? /^quarter_turns must be a whole number/ : null,
      });
      routes[name] = routeOf(run);
      wrong.push(...wrongOf(name, run));
    }
    expect(wrong).toEqual([]);
  });

  // Three documents by name, each drawing what is in it (expectDrawn holds every entry to
  // that; these say what it is).
  it("draw a text, a template's logo, and a camera stacked with a sticker", async () => {
    const drawn = async (entry) => {
      const { log } = await recorded(entry, documentSave(entry));
      return {
        pictures: [...new Set(callsOf(log, "drawImage").map(([, , picture]) => picture).filter((name) => !isCanvas(name)))].sort(),
        texts: callsOf(log, "fillText").map(([, , text]) => text),
      };
    };
    expect(await drawn(named("layers/photo", "layers/text-plain"))).toEqual({ pictures: ["photo"], texts: ["Afterframe"] });
    expect(await drawn(named("frames/bar-id", "frame/bar-id/3x2"))).toEqual({
      pictures: ["data:logo,canon:wordmark:#cc0011", "photo"],
      texts: ["Canon EOS R5", "RF50mm F1.2 L USM"],
    });
    const stacked = await drawn(named("layers/frame", "layers/camera-stack-sticker"));
    expect(stacked.pictures).toEqual(["/r2-corpus/stickers/cat.png", "camera", "photo"]);
    expect(stacked.texts.length).toBeGreaterThan(0);
  });

  // A file the main process cannot read, saved on a canvas instead, and a text on a smaller
  // picture of the photo, saved at that picture's size.
  it("are a canvas's where the main process fails, and a smaller picture's at its size", async () => {
    const saved = (entry) => recorded(entry, documentSave(entry));
    const fails = await saved(named("sources/read", "source/sharp-fails"));
    expect(fails.log.filter(([what]) => what === "console.error").map(([, text]) => text))
      .toEqual(["[saveImage] Native sharp save failed, falling back to canvas:"]);
    expect(fails.saved).toMatchObject({ route: "canvas", width: 840, height: 640 });
    const small = await saved(named("sources/read", "source/downsampled-text"));
    expect(small.saved).toMatchObject({ route: "canvas", width: 462, height: 352 });
  });

  // The plan's own matrix for the mask (masks.depth.matrix) after the field placed on the
  // photo (depthPlacement), on every call that takes away what the depth hides.
  it("draw the depth's mask where the plan has it, to the digit", async () => {
    // Whether call `at` is made where it takes away: its context's compositing set to
    // "destination-out" since it was last saved or restored.
    const isMasking = (log, at) => {
      const on = log[at][0];
      const last = log.slice(0, at).findLast(([name, key]) => name === on && ["save", "restore", "globalCompositeOperation"].includes(key));
      return last?.[1] === "globalCompositeOperation" && last[2] === "destination-out";
    };
    let checked = 0;
    for (const entry of GROUPS["layers/depth"]()) {
      const { log } = await recorded(entry, documentSave(entry));
      const { sid } = photoOf(entry.doc).source;
      const image = imageOf(planDocument(entry.doc, layoutsOf(entry).layoutOf(entry.doc), { kind: "export" }, { sources: { [sid]: entry.s1 } }));
      const masks = log.filter(([, key], i) => key === "setTransform" && isMasking(log, i));
      if (!image.masks?.depth) {
        expect(masks, entry.name).toEqual([]);
        continue;
      }
      const want = affine.toCanvas(affine.mul(image.masks.depth.matrix, depthPlacement(FIELD, image.s1)));
      expect(masks.length, entry.name).toBeGreaterThan(0);
      for (const [, , ...m] of masks) m.forEach((v, j) => expect(Math.abs(v - want[j]), `${entry.name} ${j}`).toBeLessThan(1e-9));
      checked += 1;
    }
    expect(checked).toBe(5);
  });

  it("have every hash there is, and no other", () => {
    if (UPDATE) return;
    expect(Object.keys(kept).filter((name) => !(name in seen))).toEqual([]);
  });

  // Each way a save goes is in it, and so are the ways it goes for the depth and a LUT.
  it("go every way a save goes", () => {
    const count = (route) => Object.values(routes).filter((one) => one === route).length;
    expect(count("sharp")).toBeGreaterThan(50);
    expect(count("canvas")).toBeGreaterThan(150);
    expect(count("original")).toBe(1);
    expect(routes["source/sharp-fails"]).toBe("canvas");
    expect(routes["source/changed-bare"]).toBe("canvas");
    expect(routes["source/web-bare"]).toBe("canvas");
    expect(routes["source/downsampled-bare"]).toBe("sharp");
    expect(routes["overwrite/bare"]).toBe("sharp");
  });
});
