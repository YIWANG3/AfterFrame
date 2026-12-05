// Saves of a fixed corpus of edits (testing/saveCorpus.js), each made on canvases that
// write down every call (testing/recordingContext.js), held one against another: what
// the save does is the calls it makes to the canvas and to the main process.
//
// The left side is the frozen copy of the save before the render plan
// (testing/legacySave.js), given what the editor gives it (the frozen saveArgs). It is held
// to the live saveEditedImage, which makes the same calls (the copy is right), and to
// saveDocument (R2), which must too: the same route, the same arguments to the main
// process, the same canvases of the same sizes and every call on them, numbers to 1e-6.
// Where saveDocument is meant to differ, a commit says so in KNOWN, below.
//
// The frozen side's calls over the fixed corpus are kept as hashes
// (testing/saveCorpus.calls.json): what it draws with is the live code's, and a change
// there that moves it fails here. R2_PARITY_UPDATE=1 writes them anew; R2_PARITY_RUNS=n
// saves n long random edits more.

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { env } from "node:process";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recorder } from "./testing/recordingContext";

const io = vi.hoisted(() => ({ log: null, entry: null, camera: null, nameOf: null, qualities: null }));
vi.mock("../../../api", () => ({
  default: {
    has: (name) => !(io.entry.source === "web" && name === "processAndSave"),
    fileVersion: async () => (io.entry.source === "changed" ? "written since" : "as loaded"),
    processAndSave: async (args) => {
      io.log.push(["api", "processAndSave", args]);
      if (io.entry.source === "sharp-fails") throw new Error("unsupported image format");
    },
    saveImage: async (savePath, bytes, sourcePath) => { io.log.push(["api", "saveImage", savePath, bytes, sourcePath]); },
    quickRegister: async (...args) => {
      io.log.push(["api", "quickRegister", ...args]);
      return { asset_id: "saved" };
    },
    overwriteOriginal: async (id, edit) => {
      io.log.push(["api", "overwriteOriginal", id, edit]);
      return { catalog: { asset_id: "photo" } };
    },
  },
}));
// The file's bytes: which canvas, encoded as what. The quality it is encoded at is kept
// beside the calls (`qualities`), the editor's where none is given, as encodeCanvas has it:
// the kept hashes are of saves that gave none.
vi.mock("./encodeCanvas", async () => {
  const { encodeQuality } = await import("./canvasHelpers");
  return {
    encodeCanvas: async (canvas, mime, ...quality) => {
      io.log.push(["encode", io.nameOf(canvas), mime]);
      io.qualities.push(quality.length ? quality[0] : encodeQuality(mime));
      return `bytes of ${io.nameOf(canvas)}`;
    },
  };
});
vi.mock("../mockups", async (original) => ({
  ...(await original()),
  loadMockupImage: async () => io.camera,
  mockupImageIfLoaded: () => io.camera,
}));

const { saveEditedImage } = await import("./saveImage");
const { saveDocument } = await import("./saveDocument");
const { layerDrawer } = await import("./drawLayers");
const { differences } = await import("./testing/nearly");
const { photoOf: photoNodeOf } = await import("../doc/commands");
const { saveArgs: liveSaveArgs } = await import("./saveArgs");
const { legacyEditArgs, legacyEditorArgs, legacySaveArgs, legacySaveEditedImage } = await import("./testing/legacySave");
const { agentEntries, corpusEnv, corpusGroups } = await import("./testing/saveCorpus");
const { createTransition } = await import("../doc/transition");
const { validateDoc } = await import("../../../../shared/editDocument.mjs");
const { canvasMockupAsset } = await import("../imageMath");
const { cameraOf } = await import("../doc/layout");
const { applyTextCase, isStickerLayer } = await import("../textState");
const { isTextLayer } = await import("../layerStack");
const { runEdit, newReport } = await import("../doc/testing/editOperations");

const CALLS = new URL("./testing/saveCorpus.calls.json", import.meta.url);
const UPDATE = env.R2_PARITY_UPDATE === "1";
const RUNS = Number(env.R2_PARITY_RUNS) || 1;
const kept = UPDATE ? {} : JSON.parse(readFileSync(CALLS, "utf8"));
const seen = {};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation((...args) => io.log?.push(["console.error", String(args[0])]));
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
afterAll(() => {
  if (UPDATE) writeFileSync(CALLS, `${JSON.stringify(Object.fromEntries(Object.entries(seen).sort()), null, 2)}\n`);
});

// ── One save, on canvases of its own ─────────────────────────────────────────

const PATHS = { savePath: "/out/saved.png", sourcePath: "/photos/photo.jpg", saveBasePath: "/photos/photo.jpg", sourceVersion: "as loaded" };
const pathsOf = (entry) => ({ ...PATHS, savePath: entry.overwrite ? PATHS.saveBasePath : `/out/saved.${entry.format}` });

// What the editor has of the photo, as pictures of this recorder's.
function photoOf(r, entry, layers) {
  const sourceImage = r.picture("photo", entry.s1.w, entry.s1.h);
  if (entry.source === "downsampled") sourceImage.downsampled = true;
  const stickerImageCache = new Map(layers.filter(isStickerLayer).map((layer) => [layer.stickerPath, r.picture(layer.stickerPath, layer.naturalWidth, layer.naturalHeight)]));
  let depthField = null;
  if (entry.depth) {
    const canvas = r.document.createElement("canvas");
    canvas.width = 48;
    canvas.height = 32;
    depthField = { canvas, fw: 48, fh: 32 };
  }
  // A LUT's grade: a copy of the cut, as gradeCanvas makes one.
  const grader = (lut) => lut && (async (canvas) => {
    const graded = document.createElement("canvas");
    graded.width = canvas.width;
    graded.height = canvas.height;
    graded.getContext("2d").drawImage(canvas, 0, 0);
    return graded;
  });
  return { sourceImage, transformedPreview: r.picture("preview", 600, 400), depthField, stickerImageCache, grader };
}

// `save(r)` on fresh recording canvases: what it called, and what it came to.
async function recorded(entry, save) {
  const r = recorder();
  vi.stubGlobal("document", r.document);
  io.entry = entry;
  io.log = r.log;
  io.nameOf = r.nameOf;
  io.camera = r.picture("camera", 1143, 849);
  io.qualities = [];
  let result;
  try {
    result = { saved: await save(r) };
  } catch (error) {
    result = { error: error.message };
  }
  return { log: r.log, qualities: io.qualities, ...result };
}

// Overwrite's copy of the photo (useHeldOriginal), which is what it is read from.
const heldOf = (entry) => entry.overwrite && { id: "held-1", heldPath: "/held/1/photo.jpg", restore: entry.overwrite.restore, label: "too large" };

/** An entry of the corpus saved by the editor: frozen, or live. */
function editorSave(entry, transition, { frozen }) {
  return async (r) => {
    const layers = transition.layers(entry.doc);
    const overwrite = heldOf(entry);
    const args = legacyEditorArgs(
      { doc: entry.doc, transition, photo: photoOf(r, entry, layers), paths: pathsOf(entry), overwrite },
      { saveArgs: frozen ? legacySaveArgs : liveSaveArgs },
    );
    return (frozen ? legacySaveEditedImage : saveEditedImage)(args);
  };
}

/** The same entry saved as a document (saveDocument.js), with what the editor has of it:
 *  the same pictures, files, layout and LUT. */
function documentSave(entry, transition, blobs = entry.blobs) {
  return (r) => {
    const photo = photoOf(r, entry, transition.layers(entry.doc));
    const paths = pathsOf(entry);
    const held = heldOf(entry);
    const { sid } = photoNodeOf(entry.doc).source;
    const env = {
      layout: transition.layoutOf(entry.doc),
      sources: { [sid]: { picture: photo.sourceImage, pixelPath: held ? held.heldPath : paths.sourcePath, version: held ? null : paths.sourceVersion } },
      depth: { [sid]: photo.depthField },
      blobs,
      pictures: layerDrawer(photo.stickerImageCache),
      grade: photo.grader,
    };
    const overwrite = held && { id: held.id, restore: held.restore, tooLargeLabel: held.label };
    return saveDocument(entry.doc, env, { savePath: paths.savePath, originPath: paths.saveBasePath, register: "best-effort", overwrite });
  };
}

const transitionOf = (entry, { blobs = entry.blobs, env: given = corpusEnv(entry.exif) } = {}) => (
  createTransition({ s1: entry.s1, blobs, env: () => given })
);

// ── What a save is held to ───────────────────────────────────────────────────

// A number as far as the calls say it: what the last bits of a sum do is no difference.
const settled = (value) => {
  if (typeof value === "number") return Number.isFinite(value) ? Math.round(value * 1e6) / 1e6 : String(value);
  if (Array.isArray(value)) return value.map(settled);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, settled(v)]));
  return value;
};
const hashOf = (run) => createHash("sha256").update(JSON.stringify(settled([run.log, run.saved ?? null, run.error ?? null]))).digest("hex").slice(0, 16);

const isCanvas = (name) => /^c\d+$/.test(name);
const routeOf = ({ log }) => {
  if (log.some(([what]) => what === "encode")) return "canvas";
  if (log.some(([, call, , edit]) => call === "overwriteOriginal" && edit?.original)) return "original";
  return log.some(([, call]) => call === "processAndSave" || call === "overwriteOriginal") ? "sharp" : "none";
};

/**
 * What a save of these layers must have drawn, whichever way it is made: the photo, the
 * camera, every sticker and logo, every line of text. A save that draws none of it, or
 * fails, is no save to hold another against.
 */
function expectDrawn(run, { layers, mockup, throws }) {
  if (throws) {
    expect(run.error).toMatch(throws);
    return;
  }
  expect(run.error).toBeUndefined();
  const route = routeOf(run);
  if (route !== "canvas") {
    expect(["sharp", "original"]).toContain(route);
    expect(layers.filter((layer) => isTextLayer(layer) || isStickerLayer(layer))).toEqual([]);
    return;
  }
  const pictures = new Set(run.log.filter(([, call]) => call === "drawImage").map(([, , picture]) => picture).filter((name) => !isCanvas(name)));
  const camera = canvasMockupAsset({ mockup }) ? ["camera"] : [];
  expect([...pictures].sort()).toEqual([...new Set(["photo", ...camera, ...layers.filter(isStickerLayer).map((l) => l.stickerPath)])].sort());
  const lines = layers.filter(isTextLayer).flatMap((layer) => (applyTextCase(layer.text, layer.textCase) || " ").split("\n").filter(Boolean));
  expect(run.log.filter(([, call]) => call === "fillText").length).toBe(lines.length);
}

// The size of the canvas a save encoded, as its calls set it.
function encodedSize({ log }) {
  const at = log.findIndex(([what]) => what === "encode");
  if (at < 0) return null;
  const [, canvas] = log[at];
  const last = (side) => log.slice(0, at).findLast(([on, key]) => on === canvas && key === side)?.[2];
  return { width: last("width"), height: last("height") };
}

/**
 * How the document's save differs from the frozen one, [] for not at all: its calls (to
 * 1e-6, the first that differs), the quality it encoded at, its route, what it gave back
 * and how big a file it says it wrote, and the error it ended in.
 */
function differencesOf(planned, frozen) {
  const wrong = [];
  const length = Math.max(planned.log.length, frozen.log.length);
  for (let i = 0; i < length && !wrong.length; i += 1) {
    const found = differences(planned.log[i], frozen.log[i], { eps: 1e-6, at: `call ${i}` });
    if (found.length) wrong.push(`${found[0]}: ${JSON.stringify(planned.log[i])} for ${JSON.stringify(frozen.log[i])}`);
  }
  wrong.push(...differences(planned.qualities, frozen.qualities, { at: "quality" }));
  if (planned.error !== frozen.error) wrong.push(`error: ${planned.error} for ${frozen.error}`);
  if (frozen.saved) {
    const { route, width, height, ...saved } = planned.saved ?? {};
    const given = Object.fromEntries(Object.keys(frozen.saved).map((key) => [key, saved[key]]));
    wrong.push(...differences(given, frozen.saved, { at: "saved" }));
    if (route !== routeOf(frozen)) wrong.push(`route: ${route} for ${routeOf(frozen)}`);
    const size = route === "canvas" ? encodedSize(frozen) : { width: null, height: null };
    wrong.push(...differences({ width, height }, size, { at: "size" }));
  }
  return wrong;
}

// What saveDocument is meant to do otherwise than the save before it, a row a commit adds
// (R2's plan, 17.2): { id, commit, witness, applies(entry), allowed(wrong, entry), why }.
// `witness`: the name of a document of the fixed corpus it is seen on. A difference no row
// allows fails, and so does a row its witness shows no difference for. C1 to C3 have none.
const KNOWN = [];

/** The differences of an entry no row of `known` allows; the rows that allowed theirs on
 *  their witness go into `seen`. */
function unknownOf(entry, wrong, { known = KNOWN, seen = witnessed } = {}) {
  if (!wrong.length) return [];
  const row = known.find((one) => one.applies(entry) && one.allowed(wrong, entry));
  if (!row) return [`${entry.name}: ${wrong.slice(0, 3).join("; ")}`];
  if (row.witness === entry.name) seen.add(row.id);
  return [];
}
const witnessed = new Set();

/** The frozen save, the live one and the document's of a corpus entry: the same calls, of
 *  a save that drew what it had to. The frozen one's hash is kept. */
async function holdEditor(entry) {
  const transition = transitionOf(entry);
  const layers = transition.layers(entry.doc);
  const mockup = cameraOf(transition.layoutOf(entry.doc));
  const frozen = await recorded(entry, editorSave(entry, transition, { frozen: true }));
  const live = await recorded(entry, editorSave(entry, transition, { frozen: false }));
  const planned = await recorded(entry, documentSave(entry, transition));
  expectDrawn(frozen, { layers, mockup, throws: entry.throws });
  expectDrawn(planned, { layers, mockup, throws: entry.throws });
  expect(live.log).toEqual(frozen.log);
  expect(live.saved).toEqual(frozen.saved);
  expect(live.error).toEqual(frozen.error);
  return { route: routeOf(frozen), hash: hashOf(frozen), unknown: unknownOf(entry, differencesOf(planned, frozen)), planned };
}

function checkKept(name, hash) {
  seen[name] = hash;
  if (UPDATE) return null;
  if (!(name in kept)) return `${name}: not in saveCorpus.calls.json`;
  return kept[name] === hash ? null : `${name}: the frozen save makes other calls`;
}

// ── The corpus ───────────────────────────────────────────────────────────────

const GROUPS = corpusGroups();
const routes = {};

describe("the frozen save, the live one and the document's, over the corpus", () => {
  // As the editor could have them: the built app's run of the corpus loads them whole
  // (loadDocument), which takes nothing less.
  it("are of documents the editor could have", () => {
    const unsound = Object.values(GROUPS).flatMap((make) => make())
      .map(({ name, doc }) => [name, validateDoc(doc, { transition: true })])
      .filter(([, problems]) => problems.length);
    expect(unsound).toEqual([]);
  });

  for (const [group, make] of Object.entries(GROUPS)) {
    it(`make the same calls, and so does the document's save: ${group}`, async () => {
      const drifted = [];
      const unknown = [];
      for (const entry of make()) {
        const { route, hash, unknown: found } = await holdEditor(entry);
        routes[entry.name] = route;
        const wrong = checkKept(entry.name, hash);
        if (wrong) drifted.push(wrong);
        unknown.push(...found);
      }
      expect(drifted).toEqual([]);
      expect(unknown).toEqual([]);
    });
  }

  it("make the same calls: the agent's recipes", async () => {
    const drifted = [];
    for (const { name, s1, recipe } of agentEntries()) {
      const payload = { imagePath: "/photos/agent.jpg", savePath: "/out/agent.png", ...recipe };
      const entry = { name, s1, source: "file" };
      const saveWith = (save) => async (r) => {
        const loadImage = async (path) => Object.assign(r.picture(path, 900, 600), { src: path });
        return save(await legacyEditArgs(payload, r.picture("photo", s1.w, s1.h), { loadImage }));
      };
      const frozen = await recorded(entry, saveWith(legacySaveEditedImage));
      const live = await recorded(entry, saveWith(saveEditedImage));
      const layers = (await legacyEditArgs(payload, { width: s1.w, height: s1.h }, { loadImage: async (path) => ({ src: path, naturalWidth: 900, naturalHeight: 600 }) })).layers;
      expectDrawn(frozen, { layers, mockup: null });
      expect(live.log).toEqual(frozen.log);
      routes[name] = routeOf(frozen);
      const wrong = checkKept(name, hashOf(frozen));
      if (wrong) drifted.push(wrong);
    }
    expect(drifted).toEqual([]);
  });

  // M2 of R2's plan: three documents the calls were first held on, each drawing what is
  // in it (expectDrawn holds every entry to that; these name what it is).
  it("draw a text, a template's logo, and a camera stacked with a sticker", async () => {
    const named = (group, name) => GROUPS[group]().find((entry) => entry.name === name);
    const drawn = async (entry) => {
      const { log } = await recorded(entry, editorSave(entry, transitionOf(entry), { frozen: false }));
      return {
        pictures: [...new Set(log.filter(([, call]) => call === "drawImage").map(([, , picture]) => picture).filter((name) => !isCanvas(name)))].sort(),
        texts: log.filter(([, call]) => call === "fillText").map(([, , text]) => text),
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

  // Two ways of today's save no test held before R2: a file the main process cannot read,
  // saved on a canvas instead, and a text on a smaller picture of the photo, saved at that
  // picture's size (useEditorImage).
  it("save on a canvas where the main process fails, and a smaller picture at its size", async () => {
    const named = (group, name) => GROUPS[group]().find((entry) => entry.name === name);
    const fails = await holdEditor(named("sources/read", "source/sharp-fails"));
    expect(fails.route).toBe("canvas");
    expect(fails.planned.log.filter(([what]) => what === "console.error").map(([, text]) => text))
      .toEqual(["[saveImage] Native sharp save failed, falling back to canvas:"]);
    expect(fails.planned.saved).toMatchObject({ route: "canvas", width: 840, height: 640 });
    const small = await holdEditor(named("sources/read", "source/downsampled-text"));
    expect(small.unknown).toEqual([]);
    expect(small.planned.saved).toMatchObject({ route: "canvas", width: 462, height: 352 });
  });

  it("let through what a known row allows, on its witness, and nothing else", () => {
    const row = { id: "k", commit: "C0", witness: "a", applies: (entry) => entry.name !== "c", allowed: (wrong) => wrong.every((one) => one.startsWith("size")), why: "" };
    const seen = new Set();
    const of = (name, wrong) => unknownOf({ name }, wrong, { known: [row], seen });
    expect(of("b", ["size: 1 for 2"])).toEqual([]);
    expect(seen.has("k")).toBe(false);
    expect(of("a", ["size: 1 for 2"])).toEqual([]);
    expect(seen.has("k")).toBe(true);
    expect(of("a", ["call 3: 1 for 2"])).toEqual(["a: call 3: 1 for 2"]);
    expect(of("c", ["size: 1 for 2"])).toEqual(["c: size: 1 for 2"]);
    expect(of("c", [])).toEqual([]);
  });

  it("show a difference on the witness of every known row", () => {
    expect(KNOWN.filter(({ id }) => !witnessed.has(id)).map(({ id }) => id)).toEqual([]);
  });

  it("keep every hash there is, and no other", () => {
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

// Long edits made at random, saved at steps along the way: not kept, as how many there
// are is the run's (R2_PARITY_RUNS).
describe("the frozen save, the live one and the document's, over long random edits", () => {
  for (let run = 1; run <= RUNS; run += 1) {
    it(`make the same calls: edit ${run}`, async () => {
      const { history, env: given, photo } = runEdit(run, newReport());
      const docs = history.steps.filter((_, i, all) => i % 16 === 15 || i === all.length - 1).map(({ doc }) => doc);
      expect(docs.length).toBeGreaterThan(0);
      for (const [i, doc] of docs.entries()) {
        const entry = { name: `random/${run}/${i}`, doc, s1: photo.s1, source: "file", format: "png", overwrite: null };
        const transition = transitionOf(entry, { blobs: history.blobs, env: given });
        const layers = transition.layers(doc);
        const frozen = await recorded(entry, editorSave(entry, transition, { frozen: true }));
        const live = await recorded(entry, editorSave(entry, transition, { frozen: false }));
        const planned = await recorded(entry, documentSave(entry, transition, history.blobs));
        expectDrawn(frozen, { layers, mockup: cameraOf(transition.layoutOf(doc)) });
        expect(live.log).toEqual(frozen.log);
        expect(differencesOf(planned, frozen), entry.name).toEqual([]);
      }
    });
  }
});
