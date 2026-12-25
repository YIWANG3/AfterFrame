import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTextLayer } from "../../../../shared/editDocument.mjs";
import { turnGeometry } from "../../../../shared/editGeometry.mjs";
import { createDefaultLayer } from "../textState";
import { createBoardLayout, layOutBoard, layOutColoured } from "./boardLayout";
import { boardOf, patchBoard, patchPhoto, photoOf, setNodeFields } from "./commands";
import { addPlaced, patchOverride } from "./frameCommands";
import { builtin, framed, openBoard, ownText } from "./testing/boardEdit";
import { EXIF, envOf, stubbedDocument } from "./testing/todaysFrame";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const S1 = { w: 6000, h: 4000 };
const ENV = Object.freeze({ ...envOf(EXIF["Canon R5"]), version: 1 });
const onPhoto = (more) => createDefaultLayer({ id: "t", text: "Text", x: 0.5, y: 0.5, fontSize: 40, ...more });
const bound = (more) => onPhoto({ text: "Leica Q3", tokenSource: { content: "{camera_model}" }, ...more });
const lut = { id: "lut", kind: "lut", v: 1, enabled: true, mask: null, strength: 1, lut: { id: "k", name: "K" } };

// The layouts of one photo's documents, and how often anything was laid out for them. `given`
// is the env there is now.
function layoutsOf(given = ENV) {
  const at = { env: given, times: 0 };
  const layouts = createBoardLayout({
    s1: S1, blobs: null, env: () => at.env,
    layOut: (doc, env) => {
      at.times += 1;
      return layOutColoured(doc, env);
    },
  });
  return Object.assign(at, layouts);
}

describe("layoutOf", () => {
  it("is without what is attached to the photo", () => {
    const { doc } = framed("bar-full").attach(onPhoto());
    const { boxes } = layoutsOf().layoutOf(doc);
    expect(Object.keys(boxes)).toContain("frame/model");
    expect(Object.keys(boxes)).not.toContain("t");
  });

  it("is what an agent's document is laid out as, once", () => {
    const { doc } = framed("bar-full").attach(onPhoto());
    expect(layOutBoard(doc, ENV)).toEqual(layoutsOf().layoutOf(doc));
  });

  const HAS = (id, fields) => (doc) => setNodeFields(doc, id, fields);
  it.each([
    ["the margins", (doc) => patchBoard(doc, { size: { ...boardOf(doc).size, pad: { ...boardOf(doc).size.pad, bottom: 0.3 } } }), 1],
    ["the ratio", (doc) => patchBoard(doc, { size: { ...boardOf(doc).size, aspect: "4:5" } }), 1],
    ["the background", (doc) => patchBoard(doc, { fill: { kind: "solid", color: "#123456" } }), 1],
    ["the photo's style", (doc) => patchPhoto(doc, { style: { radius: 0.1, shadow: 0 } }), 1],
    ["the export", (doc) => patchBoard(doc, { export: { ...boardOf(doc).export, long: 1234 } }), 1],
    ["the photo's turn", (doc) => patchPhoto(doc, { geometry: turnGeometry(photoOf(doc).geometry, 1) }), 1],
    ["an element", (doc) => patchOverride(doc, "model", { fillColor: "#ff0000" }), 1],
    ["one's own", HAS("mine", { fillColor: "#ff0000" }), 1],
    ["one more of one's own", (doc) => addPlaced(doc, createTextLayer({ id: "more", text: "More", fontSize: 60, place: { h: { edge: "left", d: 0.1 }, v: { edge: "top", d: 0.1 }, of: "parent" } })), 1],
    ["what is attached to the photo", HAS("t", { anchor: { u: 0.2, v: 0.2 } }), 0],
    ["the LUT", (doc) => patchPhoto(doc, { adjustments: [lut] }), 0],
  ])("%s: how often it is all laid out for", (_what, change, times) => {
    const { doc } = framed("bar-full").add(ownText()).attach(onPhoto());
    const layouts = layoutsOf();
    const before = layouts.layoutOf(doc);
    const next = change(doc);
    expect(next).not.toBe(doc);
    expect(layouts.layoutOf(next) === before).toBe(times === 0);
    expect(layouts.layoutOf(next)).toBe(layouts.layoutOf(next));
    // And back again.
    expect(layouts.layoutOf(doc)).toBe(before);
    expect(layouts.times - 1).toBe(times);
  });

  it("another template is laid out once", () => {
    const edit = framed("bar-full");
    const layouts = layoutsOf();
    layouts.layoutOf(edit.doc);
    layouts.layoutOf(edit.template(builtin("bar-id")).doc);
    layouts.layoutOf(edit.doc);
    expect(layouts.times).toBe(2);
  });

  it.each([
    ["the photo's EXIF", { exif: { s1: EXIF.iPhone } }],
    ["the profile", { profile: { author: "B" } }],
    ["what the camera's logo is called", { label: { s1: "Another" } }],
    ["the photo's pixels", { renditions: { s1: { w: 3000, h: 2000 } } }],
    ["a font or a logo that came", { version: 2 }],
  ])("is another once %s is, which is in no document", (_what, data) => {
    const { doc } = framed("bar-full");
    const layouts = layoutsOf();
    const before = layouts.layoutOf(doc);
    layouts.env = { ...ENV, ...data };
    expect(layouts.layoutOf(doc)).not.toBe(before);
    expect(layouts.layoutOf(doc)).toBe(layouts.layoutOf(doc));
    expect(layouts.times).toBe(2);
  });

  it("of a photo alone asks for no font and no logo: one that came is no other layout", () => {
    const { doc } = openBoard();
    const layouts = layoutsOf();
    const before = layouts.layoutOf(doc);
    layouts.env = { ...ENV, version: 2 };
    expect(layouts.layoutOf(doc)).toBe(before);
  });

  const paddedBy = (doc, bottom) => patchBoard(doc, { size: { ...boardOf(doc).size, pad: { ...boardOf(doc).size.pad, bottom } } });

  it("is kept for a few documents that go back and forth", () => {
    const { doc } = framed("bar-full");
    const layouts = layoutsOf();
    const docs = [0.2, 0.3, 0.4].map((bottom) => paddedBy(doc, bottom));
    docs.forEach(layouts.layoutOf);
    for (let i = 0; i < 5; i += 1) docs.forEach((each) => layouts.layoutOf({ ...each }));
    expect(layouts.times).toBe(3);
  });

  it("is the newest again when its document is read again, so what a command makes of it next is not laid out anew", () => {
    const { doc } = framed("bar-full");
    const layouts = layoutsOf();
    layouts.layoutOf(doc);
    for (let i = 1; i <= 8; i += 1) layouts.layoutOf(paddedBy(doc, 0.1 + i * 0.01));
    layouts.layoutOf(doc);
    layouts.layoutOf({ ...doc });
    expect(layouts.times).toBe(9);
  });
});

// Review N43: what a text attached to the photo and bound to its data reads as.
describe("the words of what is attached to the photo", () => {
  it("are the photo's, in the layout and by themselves, one object for the same words", () => {
    const { doc } = framed("bar-full").attach(bound());
    const layouts = layoutsOf();
    const words = layouts.attachedWords(doc);
    expect(words).toEqual({ t: "Canon EOS R5" });
    expect(layouts.layoutOf(doc).texts.t).toBe("Canon EOS R5");
    const filled = patchBoard(doc, { fill: { kind: "solid", color: "#123456" } });
    expect(layouts.layoutOf(filled)).not.toBe(layouts.layoutOf(doc));
    expect(layouts.attachedWords(filled)).toBe(words);

    layouts.env = { ...ENV, exif: {} };
    expect(layouts.attachedWords(doc)).toEqual({ t: "Leica Q3" });
    layouts.env = ENV;
    expect(layouts.attachedWords(doc)).toBe(words);
  });

  it("are none where no text is bound, and nothing is laid out to say so", () => {
    const { doc } = framed("bar-full").attach(onPhoto());
    const layouts = layoutsOf();
    expect(layouts.attachedWords(doc)).toBe(null);
    expect(layouts.times).toBe(0);
  });
});

describe("contextOf", () => {
  it("is of the document's layout, or of the one it is given", () => {
    const { doc } = framed("bar-full");
    const layouts = layoutsOf();
    const context = layouts.contextOf(doc);
    expect(context.layout).toBe(layouts.layoutOf(doc));
    expect(context.measure).toBe(ENV.measure);
    expect(context.frames.s1).toEqual(S1);
    const another = layouts.layoutOf(patchBoard(doc, { fill: null }));
    expect(layouts.contextOf(doc, another).layout).toBe(another);
  });
});
