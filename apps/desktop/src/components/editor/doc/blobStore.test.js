import { describe, expect, it } from "vitest";
import { DEFAULT_GEOMETRY, createImageLayer, createInstance, createTextLayer, deepFreeze, docEquals, findNode } from "../../../../shared/editDocument.mjs";
import { makeFrames } from "../../../../shared/editGeometry.mjs";
import { blobKeysOf, createBlobStore, holdBlobs } from "./blobStore";
import { addAttached, boardOf, photoOf, removeNode, setNodeFields } from "./commands";
import { attachedAt, newPicture } from "./newNodes";
import { PHOTO_ID, photoDoc } from "./photoDoc";
import { drawnPath, inkFields, logoPicture, pictureRef } from "./pictures";
import { opened } from "./testing/edit";

const S1 = { w: 6000, h: 4000 };
const FRAMES = makeFrames(DEFAULT_GEOMETRY, { s1: S1 });
const PLACE = { h: { edge: "left", d: 0.1 }, v: { edge: "bottom", d: 0.1 }, of: "parent" };
const pixels = (what) => `data:image/png;base64,${what}`;

// A picture by what it is drawn of, `path`, and what that is of; and its node, which puts it in
// the store.
const NATURAL = { w: 9, h: 6 };
const sticker = (id, path) => ({ id, path, pictureIn: (blobs) => ({ source: pictureRef(path, blobs), natural: NATURAL }) });
const logo = (id, path, ref) => ({ id, path, pictureIn: (blobs) => ({ ...logoPicture(ref), pixels: pictureRef(path, blobs), natural: NATURAL }) });
const handwriting = (id, path) => ({ id, path, pictureIn: (blobs) => inkFields({
  dataUrl: path, natural: NATURAL,
  handwriting: { rawPath: "/raw.png", text: "东京", prompt: "", styleId: "brush", refImagePath: null, provider: "gemini", model: "m", fill: { mode: "solid", color: "#ffffff", opacity: 80 } },
}, blobs) });
const nodeOf = ({ id, pictureIn }, blobs) => attachedAt(newPicture({ ...pictureIn(blobs), name: id }, { scale: 0.1 }, { id }), { x: 0.5, y: 0.5 }, FRAMES);

describe("a blob store", () => {
  it("has one key for the same pixels, and gives them back", () => {
    const blobs = createBlobStore();
    const cat = blobs.put(pixels("cat"));
    expect(blobs.put(pixels("cat"))).toBe(cat);
    const dog = blobs.put(pixels("dog"));
    expect(dog).not.toBe(cat);
    expect([blobs.get(cat), blobs.get(dog)]).toEqual([pixels("cat"), pixels("dog")]);
    expect(blobs.size()).toBe(2);
    for (const key of ["nobody", undefined, "constructor", "__proto__"]) expect(blobs.get(key)).toBe(undefined);
  });

  it("calls nothing by a key another store of the session has", () => {
    const [one, other] = [createBlobStore(), createBlobStore()];
    const keys = [one.put(pixels("cat")), other.put(pixels("dog")), one.put(pixels("dog")), other.put(pixels("cat"))];
    expect(new Set(keys).size).toBe(4);
    expect(one.get(keys[1])).toBe(undefined);
  });

  it("keeps what it is told to and lets go of the rest", () => {
    const blobs = createBlobStore();
    const [cat, dog, owl] = ["cat", "dog", "owl"].map((what) => blobs.put(pixels(what)));
    blobs.prune(new Set([dog, "gone"]));
    expect(blobs.size()).toBe(1);
    expect([blobs.get(cat), blobs.get(dog), blobs.get(owl)]).toEqual([undefined, pixels("dog"), undefined]);
    expect(blobs.put(pixels("dog"))).toBe(dog);
    // Put again it is another key: one that was let go of never means anything else.
    const again = blobs.put(pixels("cat"));
    expect([cat, dog, owl]).not.toContain(again);
    expect(blobs.get(again)).toBe(pixels("cat"));
    expect(blobs.get(cat)).toBe(undefined);
    // Another photo.
    blobs.prune(new Set());
    expect(blobs.size()).toBe(0);
    expect(blobs.get(dog)).toBe(undefined);
    expect([cat, dog, owl, again]).not.toContain(blobs.put(pixels("dog")));
  });

  it("is held for a save with the pixels of its nodes, whatever is let go of meanwhile", () => {
    const blobs = createBlobStore();
    const nodes = [nodeOf(sticker("cut out", pixels("cat")), blobs), nodeOf(handwriting("written", pixels("inked")), blobs)];
    const [cat, inked, other] = ["cat", "inked", "other"].map((what) => blobs.put(pixels(what)));
    const held = holdBlobs(blobs, nodes);
    blobs.prune(new Set());
    expect([cat, inked, other].map(held.get)).toEqual([pixels("cat"), pixels("inked"), undefined]);
    // The store it is of all the same, for what is put in it while it is drawn.
    expect(held.get(held.put(pixels("new")))).toBe(pixels("new"));
    expect(blobs.size()).toBe(1);
  });

  it("brings the layers of the editor back", () => {
    const blobs = createBlobStore();
    const layers = [
      sticker("cut out", pixels("cat")), handwriting("written", pixels("inked")),
      logo("logo", pixels("leica"), { variant: "symbol", kind: null, strict: false, color: "#f4f4f4" }),
      logo("mine", pixels("mine"), { source: "personal", id: "logo-1", color: null }),
    ];
    for (const layer of layers) expect(drawnPath(nodeOf(layer, blobs), blobs)).toBe(layer.path);
    expect(blobs.size()).toBe(4);
    layers.forEach((layer) => nodeOf(layer, blobs));
    expect(blobs.size()).toBe(4);
  });
});

describe("blobKeysOf", () => {
  it("finds every key of a list of nodes, and nothing else", () => {
    const blobs = createBlobStore();
    const key = (what) => blobs.put(pixels(what));
    const nodes = [
      nodeOf(sticker("cut out", pixels("cat")), blobs),
      nodeOf(handwriting("written", pixels("inked")), blobs), // its source is a file
      nodeOf(logo("logo", pixels("leica"), { variant: "symbol", kind: null, strict: false, color: null }), blobs),
      nodeOf(sticker("a file", "/cat.png"), blobs),
      nodeOf(sticker("in the library", `/stickers/${"0".repeat(40)}.png`), blobs),
      createImageLayer({ id: "saved", source: { kind: "asset", sha1: key("in a file") }, anchor: { u: 0, v: 0 } }),
      createTextLayer({ id: key("said"), text: key("said"), anchor: { u: 0, v: 0 } }), // only its words
    ];
    expect(blobKeysOf(nodes)).toEqual(new Set(["cat", "inked", "leica"].map(key)));
    expect(blobKeysOf([])).toEqual(new Set());
    // In a photo: its other versions, and what is on it.
    const photo = createImageLayer({
      id: "p", source: { kind: "source", sid: "s1" }, sourceVersions: [{ source: { kind: "blob", sha1: key("repainted") }, via: "repaint", at: 1 }], children: nodes,
    });
    expect(blobKeysOf([photo])).toEqual(new Set(["repainted", "cat", "inked", "leica"].map(key)));
  });

  it("finds none in a layer, which has its pixels in it", () => {
    expect(blobKeysOf([{ type: "sticker", id: "logo", stickerPath: pixels("leica"), naturalWidth: 9, naturalHeight: 6 }])).toEqual(new Set());
  });

  it("finds those of an artboard: on the photo, beside it, and in what was changed of a template", () => {
    const blobs = createBlobStore();
    const blob = (what) => ({ kind: "blob", sha1: blobs.put(pixels(what)) });
    const doc = photoDoc({
      s1: S1,
      photo: { children: [nodeOf(sticker("cut out", pixels("cat")), blobs)] },
      artboard: {
        children: [
          createInstance({ id: "frame", component: "user:1@1", overrides: { l0: { source: blob("swapped") } } }),
          createImageLayer({ id: "mine", source: { kind: "personal-logo", key: "me" }, pixels: blob("mine"), height: 0.1, place: PLACE }),
          createTextLayer({ id: "line", text: "Line", place: PLACE }),
        ],
      },
    });
    expect(blobKeysOf(boardOf(doc).children)).toEqual(new Set(["cat", "swapped", "mine"].map((what) => blobs.put(pixels(what)))));
  });

  it("is worked out once for a list", () => {
    const blobs = createBlobStore();
    let reads = 0;
    const node = { id: "n", get source() { reads += 1; return { kind: "blob", sha1: blobs.put(pixels("cat")) }; } };
    const nodes = deepFreeze([node]);
    reads = 0;
    const keys = blobKeysOf(nodes);
    expect(blobKeysOf(nodes)).toBe(keys);
    expect(reads).toBe(1);
    expect(blobKeysOf([node])).toEqual(keys);
    expect(blobKeysOf([node])).not.toBe(keys);
  });
});

// The history goes by what can still be gone back to: the live document, every
// entry, what the edit began as.
describe("pruning by reachability", () => {
  function session() {
    const blobs = createBlobStore();
    const base = photoDoc({ s1: S1, photo: {}, artboard: { children: [createImageLayer({ id: "logo", source: { kind: "personal-logo", key: "me" }, height: 0.1, place: PLACE })] } });
    const at = { live: base, entries: [base] };
    const prune = () => {
      const docs = new Set([base, at.live, ...at.entries]);
      blobs.prune(new Set([...docs].flatMap((doc) => [...blobKeysOf(boardOf(doc).children)])));
    };
    const live = (doc) => { at.live = doc; prune(); };
    return {
      blobs,
      at,
      add: (layer) => live(addAttached(at.live, { layerId: PHOTO_ID, node: nodeOf(layer, blobs) })),
      ink: (id, what) => live(setNodeFields(at.live, id, { pixels: nodeOf(handwriting(id, pixels(what)), blobs).pixels })),
      remove: (id) => live(removeNode(at.live, id)),
      goTo: (i) => live(at.entries[i]),
      push(keep = at.entries.length) {
        at.entries = [...at.entries.slice(0, keep), at.live];
        prune();
      },
      dropOldest() { at.entries = at.entries.slice(1); prune(); },
      pathsOf: (doc) => photoOf(doc).children.map((node) => drawnPath(node, blobs)),
    };
  }

  it("holds one picture for a colour that is dragged through two hundred", () => {
    const s = session();
    s.add(handwriting("h", pixels("first")));
    s.push();
    const head = s.at.live;
    let most = 0;
    for (let i = 0; i < 200; i += 1) {
      s.ink("h", `colour ${i}`);
      most = Math.max(most, s.blobs.size());
      expect(s.pathsOf(s.at.live)).toEqual([pixels(`colour ${i}`)]);
    }
    expect(most).toBe(2); // the head's and the live one's
    s.push();
    expect(s.blobs.size()).toBe(2);
    // Back at the head's colour it is the head's key, so this is the head again.
    s.ink("h", "first");
    expect(docEquals(s.at.live, head)).toBe(true);
    expect(photoOf(s.at.live).children[0].pixels).toEqual(photoOf(head).children[0].pixels);
    s.goTo(1);
    s.at.entries = s.at.entries.slice(0, 2);
    s.push();
    expect(s.blobs.size()).toBe(1);
  });

  it("holds what can be undone and redone, and lets go of it with the entry", () => {
    const s = session();
    s.add(handwriting("h", pixels("0")));
    s.push();
    for (let i = 1; i <= 9; i += 1) {
      s.ink("h", `${i}`);
      s.push();
    }
    s.remove("h");
    s.push();
    expect(s.blobs.size()).toBe(10);
    s.at.entries.slice(1, 11).forEach((doc, i) => expect(s.pathsOf(doc)).toEqual([pixels(`${i}`)]));
    // Undone to the fifth picture, the later ones can be redone ...
    s.goTo(5);
    expect(s.blobs.size()).toBe(10);
    // ... until another edit is made there.
    s.ink("h", "other");
    s.push(6);
    expect(s.blobs.size()).toBe(6);
    expect(s.at.entries.slice(1).map((doc) => s.pathsOf(doc)[0])).toEqual(["0", "1", "2", "3", "4", "other"].map(pixels));
    // Past the history's length the oldest goes: the bare photo, then a picture.
    s.dropOldest();
    expect(s.blobs.size()).toBe(6);
    s.dropOldest();
    expect(s.blobs.size()).toBe(5);
  });

  it("holds what is beside the photo, on the artboard, as long", () => {
    const s = session();
    const logoOf = (doc) => s.blobs.get(findNode(doc, "logo").node.pixels?.sha1);
    for (const color of ["white", "gold"]) {
      s.ink("logo", color);
      s.push();
    }
    expect(s.blobs.size()).toBe(2);
    s.remove("logo");
    s.push();
    s.goTo(2);
    expect(s.at.entries.slice(1, 3).map(logoOf)).toEqual(["white", "gold"].map(pixels));
    // Another edit, made where it was white: the gold one can not come back.
    s.goTo(1);
    s.add(handwriting("h", pixels("written")));
    s.push(2);
    expect(s.blobs.size()).toBe(2);
    expect(logoOf(s.at.live)).toBe(pixels("white"));
  });

  // What the tools write has no node there yet, so it is put into the edit by hand.
  it("is the editor's history's, of the whole artboard", () => {
    const h = opened();
    const logoIs = (color) => {
      const board = boardOf(h.live.doc);
      const logo = createImageLayer({ id: "logo", source: { kind: "personal-logo", key: "me" }, pixels: { kind: "blob", sha1: h.blobs.put(pixels(color)) }, height: 0.1, place: PLACE });
      h.live.doc = { ...h.live.doc, artboards: [{ ...board, children: [photoOf(h.live.doc), logo] }] };
      h.commitCurrent();
      return logo.pixels.sha1;
    };
    const [white, gold] = ["white", "gold"].map(logoIs);
    expect(h.problems).toEqual([]);
    expect([white, gold].map(h.blobs.get)).toEqual(["white", "gold"].map(pixels));
    h.undo();
    const black = logoIs("black");
    expect([white, gold, black].map(h.blobs.get)).toEqual([pixels("white"), undefined, pixels("black")]);
  });

  it("lets a save read its layers before a later edit lets go of them", () => {
    const s = session();
    s.add(handwriting("h", pixels("saved")));
    const snapshot = s.pathsOf(s.at.live);
    s.ink("h", "later");
    expect(s.blobs.size()).toBe(1);
    expect(snapshot).toEqual([pixels("saved")]);
  });
});
