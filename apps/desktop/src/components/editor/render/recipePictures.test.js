// A saved edit opened again: every document of the corpus (testing/saveCorpus.js) put in a
// recipe with its pictures in edit-assets, read back and given where they are, is laid out
// and drawn as it was, but for the pictures' own addresses; stored again it is the same
// recipe, and its pictures put on anew are the same ones.

import { afterEach, describe, expect, it, vi } from "vitest";
import { stableHash } from "../../../../shared/editDocument.mjs";
import {
  assetPathOf, checkRecipe, createRecipe, mapPictures, picturesToKeep, readRecipe, storedDoc,
} from "../../../../shared/editRecipe.mjs";
import { makeFrames } from "../../../../shared/editGeometry.mjs";
import { recipeDocument } from "../../../agent/editRecipe";
import { photoOf, removeNode } from "../doc/commands";
import { createBlobStore } from "../doc/blobStore";
import { createBoardLayout } from "../doc/boardLayout";
import { addPlaced } from "../doc/frameCommands";
import { attachNode, attachedAt, newPicture, placedAt } from "../doc/newNodes";
import { photoDoc } from "../doc/photoDoc";
import { handwritingOf, inkFields, logoPicture, logoRefOfPicture, pictureRef } from "../doc/pictures";
import { seenLeaves } from "../doc/seenNodes";
import { placedOf } from "../doc/testing/edit";
import { userTemplateFromArtboard } from "../doc/userTemplate";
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
  const stored = storedDoc(doc, { sources: { s1: KNOWN }, keep: (ref) => kept.get(stableHash(ref)) });
  return createRecipe({ doc: stored, file: FILE, provenance: { at: "2026-12-22T08:00:00Z" } });
}

/** And its document as it is opened: read, its pictures given where they are. */
function opened(recipe) {
  const { doc, readOnly } = readRecipe(JSON.stringify(recipe));
  expect(readOnly).toBeNull();
  return mapPictures(doc, ({ ref }) => (ref.kind === "asset" ? { ...ref, path: pathOf(ref) } : undefined));
}

// ── What it comes to ─────────────────────────────────────────────────────────

function layoutOf({ s1, exif }, doc, blobs) {
  const env = corpusEnv(exif);
  return createBoardLayout({ s1, blobs, env: () => env }).layoutOf(doc);
}
const isPicture = ({ type }) => type === "image";
// The address a picture is drawn from.
const drawnFrom = ({ source, pixels = source, src }, blobs) => src ?? (pixels.kind === "blob" ? blobs.get(pixels.sha1) : pixels.path);

// The LUT's step: a copy of the cut.
const grade = async (canvas) => {
  const graded = document.createElement("canvas");
  graded.width = canvas.width;
  graded.height = canvas.height;
  graded.getContext("2d").drawImage(canvas, 0, 0);
  return graded;
};

/** Its layout, but for the nodes, its logos and its key, which say where a picture is; and every call
 *  that draws it. */
async function drawn({ s1, depth, exif }, doc, blobs) {
  const r = recorder();
  vi.stubGlobal("document", r.document);
  const layout = layoutOf({ s1, exif }, doc, blobs);
  const drawer = layerDrawer(new Map(seenLeaves(doc, layout).filter(isPicture).map((node) => {
    const from = drawnFrom(node, blobs);
    return [from, r.picture(from, node.natural.w, node.natural.h)];
  })));
  const field = depth ? { canvas: Object.assign(document.createElement("canvas"), { width: 48, height: 32 }), fw: 48, fh: 32 } : null;
  const plan = planDocument(doc, layout, { kind: "export" }, { sources: { s1 }, measure: corpusEnv(exif).measure, blobs });
  await canvas2d.run(plan, {
    picture: r.picture("photo", s1.w, s1.h), depth: field, pictures: drawer, blobs, mockupImage: async () => r.picture("camera", 1143, 849),
    grade: photoOf(doc).adjustments.length ? grade : null,
  }, { kind: "raster" });
  const { key: _key, resolved: _nodes, wantedLogos: _refs, ...boxes } = layout;
  return { boxes, log: r.log, missing: drawer.missing() };
}

// What the user put on the photo and on the artboard, as it is seen.
const ownOf = (doc) => [...photoOf(doc).children, ...placedOf(doc)].filter(({ visible }) => visible);
const picturesOf = (doc) => ownOf(doc).filter(isPicture);

// A picture as a tool puts on a new one, of what this one says it is. A recipe has none of a
// camera's logo on the artboard, which is the layout's.
function madeAnew(node, blobs) {
  const url = drawnFrom(node, blobs);
  const { natural } = node;
  const logoRef = logoRefOfPicture(node);
  const picture = () => {
    if (node.generation) return inkFields({ dataUrl: url, natural, handwriting: handwritingOf(node) }, blobs);
    if (logoRef) return { ...logoPicture(logoRef), ...(node.pixels ? { pixels: pictureRef(url, blobs) } : null), natural };
    return { source: pictureRef(url, blobs), natural };
  };
  const { source: _source, pixels: _pixels, tint: _tint, matte: _matte, generation: _generation, ...where } = node;
  return { ...where, ...picture() };
}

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
  expect(is.missing, name).toEqual({ stickers: [] });

  expect(recipeOf(again, none), name).toEqual(recipe);

  // What is on the photo and beside it taken off, and its pictures put on as new ones.
  const without = ownOf(again).reduce((left, { id }) => removeNode(left, id), again);
  const written = picturesOf(again).map((node) => madeAnew(node, none)).reduce((left, node) => (node.place ? addPlaced(left, node) : attachNode(left, node)), without);
  expect(ownOf(without), name).toEqual([]);
  expect(picturesOf(written), name).toEqual(picturesOf(again));
}

// ── What the corpus has none of: pictures of the session ─────────────────────

const LOGO = { variant: "wordmark", kind: null, strict: false, color: "#141414" };
const CAT = `/stickers/${stableHash("cat")}.png`;
const natural = { w: 300, h: 100 };
const ofTheSession = {
  // The modal's: its ink pixels, the page they were cut of a file, and the picture it was to look like.
  handwriting: (blobs) => inkFields({
    dataUrl: "data:ink", natural, handwriting: { rawPath: HANDWRITING.page.path, text: "by hand", prompt: "", refImagePath: "/look.jpg", fill: { mode: "solid", color: "#203080" } },
  }, blobs),
  "my logo": (blobs) => ({ ...logoPicture({ source: "personal", id: "me", color: "#ffffff" }), pixels: pictureRef("data:mine", blobs), natural }),
  "the camera's logo": (blobs) => ({ ...logoPicture(LOGO), pixels: pictureRef("data:canon", blobs), natural }),
  "a library sticker": (blobs) => ({ source: pictureRef(CAT, blobs), natural }),
  "a photo of a file": (blobs) => ({ source: pictureRef("/pictures/look.jpg", blobs), natural }),
};

// One of them on a photo with margins, and one in the margin under it.
function sessionEntries(make) {
  const s1 = { w: 1200, h: 800 }; // 1.5 × 1 R
  const pad = { top: 0.06, right: 0.06, bottom: 0.3, left: 0.06 };
  const bare = photoDoc({ s1, size: { pad }, artboard: { fill: { kind: "solid", color: "#fafafa" } } });
  const onPhoto = (node) => attachNode(bare, attachedAt({ ...node, scale: 0.2 }, { x: 0.4, y: 0.4 }, makeFrames(photoOf(bare).geometry, { s1 })));
  const inMargin = (node) => addPlaced(bare, placedAt(node, { x: pad.left + 0.4 * 1.5, y: pad.top + 1.05 }, { w: 1.62, h: 1.36 }, { width: 0.1 * 1.5, measure: corpusEnv().measure }));
  return Object.entries({ "on the photo": onPhoto, "in the margin": inMargin }).map(([name, put]) => {
    const blobs = createBlobStore();
    return { name, doc: put(newPicture(make(blobs), {}, { id: "picture" })), blobs, s1 };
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
        userTemplateFromArtboard(doc, layoutOf(entry, doc, createBlobStore()), { id: "user:9", name: "Again", measure, exif: entry.exif, stickers })
      ));
      expect(is, entry.name).toEqual(was);
      expect(is.template.layers.some(({ stickerPath }) => stickerPath), entry.name).toBe(true);
    }
  });
});
