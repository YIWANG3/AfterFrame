// A saved edit opened again: every document of the corpus (testing/saveCorpus.js) put in a
// recipe with its pictures in edit-assets, read back and given where they are, is laid out
// and drawn as it was, but for the pictures' own addresses; stored again it is the same
// recipe, and a tool that writes its layers makes the same pictures of them.

import { afterEach, describe, expect, it, vi } from "vitest";
import { stableHash } from "../../../../shared/editDocument.mjs";
import {
  assetPathOf, checkRecipe, createRecipe, mapPictures, picturesToKeep, readRecipe, storedDoc,
} from "../../../../shared/editRecipe.mjs";
import { recipeDocument } from "../../../agent/editRecipe";
import { photoOf } from "../doc/commands";
import { createBlobStore } from "../doc/blobStore";
import { placedOf } from "../doc/frameCommands";
import { docFromLegacy } from "../doc/legacy";
import { createTransition } from "../doc/transition";
import { userTemplateFromArtboard } from "../doc/userTemplate";
import { isStickerLayer } from "../layerStack";
import { BASE_STATE } from "../state/editorStateModel";
import { createStickerLayer } from "../textState";
import { layerDrawer } from "./drawLayers";
import * as canvas2d from "./executors/canvas2d";
import { planDocument } from "./renderPlan";
import { recorder } from "./testing/recordingContext";
import { HANDWRITING, STICKERS, USER_TEMPLATES, agentEntries, corpusEnv, corpusGroups, marginGroups } from "./testing/saveCorpus";

afterEach(() => vi.unstubAllGlobals());

// ── There and back ───────────────────────────────────────────────────────────

const print = { size: 8123456, mtimeMs: 1766361600000, quick: stableHash("photo") };
const KNOWN = { assetId: "photo", path: "/photos/photo.jpg", fingerprint: print, rendition: "original", orientation: 1 };
const FILE = { format: "png", quality: 92, width: 1200, height: 800, fingerprint: print };
const pathOf = (asset) => ["/library", ...assetPathOf(asset)].join("/");

/** The recipe of a document, as the main process keeps its pictures: each under a hash, a
 *  logo of the user's beside its own reference. `moved`: where each was → where it is. */
function recipeOf(doc, blobs, moved = new Map()) {
  const kept = new Map();
  for (const { ref } of picturesToKeep(doc)) {
    if (ref.kind === "asset" || ref.asset) continue; // there already
    const from = ref.kind === "blob" ? blobs.get(ref.sha1) : ref.path ?? ref.key;
    const asset = { kind: "asset", sha1: stableHash(from), ext: from.endsWith(".jpg") ? "jpg" : "png" };
    moved.set(from, pathOf(asset));
    kept.set(stableHash(ref), ref.kind === "personal-logo" ? { ...ref, asset, tintable: true } : asset);
  }
  const stored = storedDoc(doc, { source: KNOWN, keep: (ref) => kept.get(stableHash(ref)) });
  return createRecipe({ doc: stored, file: FILE, provenance: { at: "2026-12-22T08:00:00Z" } });
}

/** And its document as it is opened: read, its pictures given where they are. */
function opened(recipe) {
  const { doc, readOnly } = readRecipe(JSON.stringify(recipe));
  expect(readOnly).toBeNull();
  return mapPictures(doc, ({ ref }) => (ref.kind === "asset" ? { ...ref, path: pathOf(ref) } : undefined));
}

// ── What it comes to ─────────────────────────────────────────────────────────

const transitionOf = ({ s1, exif }, blobs) => {
  const env = corpusEnv(exif);
  return createTransition({ s1, blobs, env: () => env });
};

// The LUT's step: a copy of the cut.
const grade = async (canvas) => {
  const graded = document.createElement("canvas");
  graded.width = canvas.width;
  graded.height = canvas.height;
  graded.getContext("2d").drawImage(canvas, 0, 0);
  return graded;
};

/** Its layout, but for the nodes and its key, which say where a picture is; and every call
 *  that draws it. */
async function drawn({ s1, depth, exif }, doc, blobs) {
  const r = recorder();
  vi.stubGlobal("document", r.document);
  const transition = transitionOf({ s1, exif }, blobs);
  const layout = transition.layoutOf(doc);
  const stickers = transition.layers(doc).filter(isStickerLayer);
  const drawer = layerDrawer(new Map(stickers.map((layer) => [layer.stickerPath, r.picture(layer.stickerPath, layer.naturalWidth, layer.naturalHeight)])));
  const field = depth ? { canvas: Object.assign(document.createElement("canvas"), { width: 48, height: 32 }), fw: 48, fh: 32 } : null;
  const plan = planDocument(doc, layout, { kind: "export" }, { sources: { s1 }, measure: corpusEnv(exif).measure, blobs });
  await canvas2d.run(plan, {
    picture: r.picture("photo", s1.w, s1.h), depth: field, pictures: drawer, blobs, mockupImage: async () => r.picture("camera", 1143, 849),
    grade: photoOf(doc).adjustments.length ? grade : null,
  }, { kind: "raster" });
  const { key: _key, resolved: _nodes, ...boxes } = layout;
  return { boxes, log: r.log, missing: drawer.missing() };
}

// What the user put on the photo and on the artboard, as it is seen.
const ownOf = (doc) => [...photoOf(doc).children, ...placedOf(doc)].filter(({ visible }) => visible);
// What each picture of it is made of. A logo on the artboard is drawn of the layout's picture
// of it, which a tool writes back as its pixels.
const picturesOf = (doc) => ownOf(doc).filter(({ type }) => type === "image")
  .map(({ id, source, generation, pixels, place }) => ({ id, source, generation, ...(place ? null : { pixels }) }));

async function expectTheSame(entry) {
  const { name, doc, blobs } = entry;
  const moved = new Map();
  const recipe = recipeOf(doc, blobs, moved);
  expect(checkRecipe(recipe), name).toBeNull();
  const again = opened(recipe);
  // Of the pixels of the session it was made in nothing is left.
  const none = createBlobStore();

  const [was, is] = [await drawn(entry, doc, blobs), await drawn(entry, again, none)];
  const elsewhere = (value) => moved.get(value) ?? value;
  expect(is.log, name).toEqual(was.log.map((call) => call.map(elsewhere)));
  expect(is.boxes, name).toEqual(was.boxes);
  expect(is.missing, name).toEqual({ stickers: [], fonts: [] });

  expect(recipeOf(again, none), name).toEqual(recipe);

  // The layers over the photo and beside it taken off, and written as a tool puts on new ones.
  const transition = transitionOf(entry, none);
  const layers = transition.layers(again);
  const own = new Set(ownOf(again).map(({ id }) => id));
  const without = transition.writeLayers(again, layers.filter(({ id }) => !own.has(id)));
  const written = transition.writeLayers(without, layers, null, { onBoard: placedOf(again).map(({ id }) => id) });
  expect(ownOf(without), name).toEqual([]);
  expect(picturesOf(written), name).toEqual(picturesOf(again));
}

// ── What the corpus has none of: pictures of the session ─────────────────────

const LOGO = { variant: "wordmark", kind: null, strict: false, color: "#141414" };
const CAT = `/stickers/${stableHash("cat")}.png`;
const picture = (stickerPath, more) => createStickerLayer({ stickerPath, naturalWidth: 300, naturalHeight: 100 }, { x: 0.4, y: 0.4, scale: 0.2, ...more });
const ofTheSession = {
  // The modal's: its ink pixels, the page they were cut of a file, and the picture it was to look like.
  handwriting: (at) => picture("data:ink", { ...at, handwriting: { rawPath: HANDWRITING.page.path, text: "by hand", prompt: "", refImagePath: "/look.jpg", fill: { mode: "solid", color: "#203080" } } }),
  "my logo": (at) => picture("data:mine", { ...at, logoRef: { source: "personal", id: "me", color: "#ffffff" } }),
  "the camera's logo": (at) => picture("data:canon", { ...at, logoRef: LOGO }),
  "a library sticker": (at) => picture(CAT, at),
  "a photo of a file": (at) => picture("/pictures/look.jpg", at),
};

function sessionEntries(make) {
  const s1 = { w: 1200, h: 800 };
  return Object.entries({ "on the photo": { y: 0.4 }, "in the margin": { y: 1.05, scale: 0.1 } }).map(([where, at]) => {
    const blobs = createBlobStore();
    const canvas = { ...BASE_STATE.canvas, pad: { top: 0.06, right: 0.06, bottom: 0.3, left: 0.06 }, bg: { mode: "solid", color: "#fafafa" } };
    const doc = docFromLegacy({ editorState: { ...BASE_STATE, canvas }, layers: [make(at)] }, { s1, blobs, env: corpusEnv() });
    return { name: where, doc, blobs, s1 };
  });
}

describe("a saved edit opened again is what it was", () => {
  it.each(Object.entries({ ...corpusGroups(), ...marginGroups() }))("%s", async (_name, entries) => {
    for (const entry of entries()) await expectTheSame(entry);
  });

  it("an agent's (edit_asset)", async () => {
    const { measure } = corpusEnv();
    const stickers = new Map(Object.values(STICKERS).map(({ path, w, h }) => [path, { naturalWidth: w, naturalHeight: h }]));
    for (const { name, s1, recipe } of agentEntries()) {
      if (name === "agent/half-turn") continue; // refused: no document
      await expectTheSame({ name, s1, ...recipeDocument(recipe, { s1, measure, stickers }) });
    }
  });

  it.each(Object.entries(ofTheSession))("%s", async (_name, make) => {
    const [onPhoto, inMargin] = sessionEntries(make);
    expect([photoOf(onPhoto.doc).children, photoOf(inMargin.doc).children].map(({ length }) => length)).toEqual([1, 0]);
    for (const entry of [onPhoto, inMargin]) await expectTheSame(entry);
  });

  it.each(Object.keys(USER_TEMPLATES))("and the same template where it is saved as one, its stickers in the library: %s", (id) => {
    const { measure } = corpusEnv();
    for (const entry of corpusGroups()[`frames/user/${id}`]()) {
      const moved = new Map();
      const again = opened(recipeOf(entry.doc, entry.blobs, moved));
      const stickers = [...moved.keys()].map((path) => ({ id: stableHash(path), path }));
      const [was, is] = [entry.doc, again].map((doc) => (
        userTemplateFromArtboard(doc, transitionOf(entry, createBlobStore()).layoutOf(doc), { id: "user:9", name: "Again", measure, exif: entry.exif, stickers })
      ));
      expect(is, entry.name).toEqual(was);
      expect(is.template.layers.some(({ stickerPath }) => stickerPath), entry.name).toBe(true);
    }
  });
});
