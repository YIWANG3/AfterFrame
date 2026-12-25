// The pixels of a session's pictures, handwriting, logos and cut-outs, which are in a store
// beside the documents (blobStore.js): what puts them there, and that a command has those of
// what it makes, whatever was waiting to become a step before it (docs/edit-document.md, 3.2).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { validateDoc } from "../../../../shared/editDocument.mjs";
import { setLut } from "./canvasCommands";
import { setNodeFields } from "./commands";
import { anchoredAt, attachInMiddle, attachNode, newPicture, newText, placeNew, placedAt } from "./newNodes";
import { placeIn } from "./nodeTree";
import { inkFields, logoPicture, pictureRef } from "./pictures";
import { ENV, margins, opened } from "./testing/edit";
import { stubbedDocument } from "./testing/todaysFrame";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const SIZE = { w: 900, h: 600 };
const LOGO = { variant: "symbol", kind: null, strict: false, color: "#f4f4f4" };
const inkIn = (color, dataUrl) => ({ dataUrl, natural: SIZE, handwriting: { rawPath: "/raw.png", text: "东京", prompt: "", refImagePath: null, fill: { mode: "solid", color } } });
const MIDDLE = { u: 0.5, v: 0.5 };

// Each kind of picture, made in the command that puts it on the photo.
const picture = (path) => (blobs) => ({ source: pictureRef(path, blobs), natural: SIZE });
const KINDS = {
  cat: picture("data:cat"),
  file: picture("/cat.png"),
  ink: (blobs) => inkFields(inkIn("#ffffff", "data:ink"), blobs),
  logo: (blobs) => ({ ...logoPicture(LOGO), pixels: pictureRef("data:leica", blobs), natural: SIZE }),
};

let h;
let blobs;
beforeEach(() => {
  h = opened();
  ({ blobs } = h.contextOf(h.live.doc));
});
const nodeOf = (id) => placeIn(h.live.doc, id).node;
const attach = (id, made) => h.command((doc) => attachNode(doc, anchoredAt(newPicture(made(blobs), {}, { id }), MIDDLE)));

describe("the store", () => {
  it("gets a picture's pixels, and no path", () => {
    const put = vi.spyOn(blobs, "put");
    for (const [id, made] of Object.entries(KINDS)) attach(id, made);
    expect(put.mock.calls.flat()).toEqual(["data:cat", "data:ink", "data:leica"]);
    expect(JSON.stringify(h.live.doc)).not.toContain("data:");
    put.mockClear();
    h.command((doc) => Object.keys(KINDS).reduce((out, id) => setNodeFields(out, id, { opacity: 50 }), doc));
    expect(put).not.toHaveBeenCalled();
  });

  it("gets those of what is made, and of nothing else that is written", () => {
    for (const [id, made] of Object.entries(KINDS)) attach(id, made);
    const put = vi.spyOn(blobs, "put");
    const { source } = nodeOf("cat");
    h.command((doc) => attachInMiddle(doc, newText({ text: "t" }, { id: "t" }), h.contextOf(doc)));
    h.command((doc) => setNodeFields(doc, "cat", { anchor: { u: 0.2, v: 0.2 } }));
    expect(put).not.toHaveBeenCalled();
    expect(nodeOf("cat").source).toBe(source);
    expect(blobs.size()).toBe(3);
  });

  it("has one picture more for ink in another colour, and the same again for its own", () => {
    attach("ink", KINDS.ink);
    const was = nodeOf("ink");
    const inIts = (ink) => h.command((doc) => setNodeFields(doc, "ink", inkFields(ink, blobs)));
    inIts(inkIn("#ff0000", "data:red"));
    expect(blobs.size()).toBe(2);
    expect(blobs.get(nodeOf("ink").pixels.sha1)).toBe("data:red");
    inIts(inkIn("#ffffff", "data:ink"));
    expect(nodeOf("ink")).toEqual(was);
    expect(blobs.size()).toBe(2);
  });
});

// What waits is a step of its own before a command is (command), and with a step the store
// lets go of what no document has.
describe("made while something waits to become a step", () => {
  const LUT = { id: "k", name: "K", strength: 0.4 };
  const WAITS = {
    "a run of a field's": () => h.commandCoalesced("t:opacity", (doc) => setNodeFields(doc, "t", { opacity: 40 })),
    "LUTs that are browsed": () => h.browse((doc, { head }) => setLut(doc, LUT, head)),
  };
  const cutOut = (id) => (doc) => attachNode(doc, anchoredAt(newPicture(picture("data:cut")(blobs), { scale: 0.3 }, { id }), { u: 0.4, v: 0.6 }));
  const logo = (id) => (doc) => {
    const { layout } = h.contextOf(doc);
    return placeNew(doc, placedAt(newPicture(KINDS.logo(blobs), {}, { id }), { x: 0.7, y: 1.1 }, layout.size, { width: 0.2, measure: ENV.measure }));
  };
  beforeEach(() => {
    margins(h, { bottom: 0.3 });
    h.command((doc) => attachInMiddle(doc, newText({ text: "t" }, { id: "t" }), h.contextOf(doc)));
  });

  it.each(Object.entries(WAITS))("%s: a cut-out's pixels and a logo's are there after the step, and after an undo of it done again", (_name, wait) => {
    for (const [id, make, member, url] of [["p", cutOut("p"), "source", "data:cut"], ["q", logo("q"), "pixels", "data:leica"]]) {
      const { index } = h;
      wait();
      expect(h.index).toBe(index);
      h.command(make);
      expect(validateDoc(h.live.doc)).toEqual([]);
      const pixelsNow = () => blobs.get(nodeOf(id)[member].sha1);
      expect([h.index - index, pixelsNow()]).toEqual([2, url]);
      h.undo();
      h.redo();
      expect(pixelsNow()).toBe(url);
      h.undo();
      h.undo();
    }
  });

  it("a node made before the command would have none: that is why it is made in it", () => {
    WAITS["a run of a field's"]();
    const before = newPicture(picture("data:cut")(blobs), {}, { id: "p" });
    h.command((doc) => attachNode(doc, anchoredAt(before, MIDDLE)));
    expect(blobs.get(nodeOf("p").source.sha1)).toBe(undefined);
  });
});
