// A text, a sticker or handwriting dragged off the photo into a margin, and back onto it
// (docs/edit-document.md, 13.3 item 8): whose it is, the photo's or the artboard's, and
// that there and back in one drag is no step.

import { describe, expect, it } from "vitest";
import { createGroup, docEquals } from "../../../../shared/editDocument.mjs";
import { affine } from "../../../../shared/editGeometry.mjs";
import { boxesOf } from "../state/useSelectionEdits";
import { aligned } from "../textAlign";
import { setRatio } from "./canvasCommands";
import { boardOf, photoOf, setNodeFields, setOcclusion } from "./commands";
import { componentFromBuiltin } from "./components";
import { setLook } from "./fieldCommands";
import { placedOf } from "./frameCommands";
import { moveSiblings, renameNode, setLocked } from "./layerCommands";
import { newText, newWash } from "./newNodes";
import { gathered, placeIn } from "./nodeTree";
import { drawnPath, handwritingOf } from "./pictures";
import { seenLeaves, seenNode } from "./seenNodes";
import { ENV, S1, geometry, margins, opened as openedPhoto, put } from "./testing/edit";
import { putNodes } from "./testing/givenNodes";
import { attach, dragOf, onPhoto, pictureOf, place, placeOver, seenAt } from "./testing/overPhoto";
import { EXIF, measure } from "./testing/todaysFrame";
import { perLeaf, startGesture, transformed } from "./transformNodes";
import { userTemplateFromArtboard } from "./userTemplate";

// (The photo is 3:2: 1.5 R wide and 1 R high.)
function opened({ template = "bar-full", pad = null, env = ENV } = {}) {
  const h = openedPhoto({ env });
  if (template) h.applyTemplate(componentFromBuiltin({ id: template }), { exif: EXIF["Canon R5"] });
  if (pad) margins(h, pad);
  return h;
}
// A thing and where it goes, over the photo: `depth`, how far behind its subject.
const thing = (make) => (id, { x = 0.5, y = 0.5, depth, ...more } = {}) => ({ node: make(id, more), at: { x, y }, depth });
const text = thing((id, { text: words = "Text", ...more }) => newText({ text: words, fontSize: 40, fillColor: "#e04030", ...more }, { id }));
const sticker = thing((id, { logo, handwriting, ...more }) => pictureOf(
  { src: `data:image/png;base64,${id}`, natural: { w: 900, h: 300 }, name: "c", logo, handwriting }, { scale: 0.1, ...more }, { id },
));
const dropped = (h, id, to, options) => {
  const drag = dragOf(h, id, options);
  drag.to(to);
  drag.drop();
};
// As the panels write it: a colour, a place typed.
const changed = (h, id, patch) => h.command((doc, { head }) => setLook(doc, id, patch, { ctx: h.contextOf(doc), head }));
const typed = (h, id, to) => dropped(h, id, to, { judges: "panel" });
const attachedOf = (h, id) => photoOf(h.live.doc).children.find((node) => node.id === id);
const placedIn = (h, id) => placedOf(h.live.doc).find((node) => node.id === id);
const whose = (h, id) => (attachedOf(h, id) ? "photo" : placedIn(h, id) ? "board" : null);
// A drag is told how far it goes, not where to: there but for the last digit.
const nearly = (value) => expect.closeTo(value, 12);
const seen = (h, id) => seenNode(h.live.doc, id, h.layoutOf(h.live.doc));
const seenIds = (h) => seenLeaves(h.live.doc, h.layoutOf(h.live.doc)).map(({ id }) => id);

// Half the height of `text` above, in heights of the photo: 40 / 1920 of its width, 1.2 lines.
const HALF = (40 * 1.2 / 1920) * 1.5 / 2;

describe("a photo's text dragged towards a margin", () => {
  it("is the photo's while any of it is on the photo, though its middle is not", () => {
    const h = opened();
    attach(h, text("t"));
    dropped(h, "t", { y: 1 + 0.9 * HALF });
    expect(whose(h, "t")).toBe("photo");
    expect(seenAt(h, "t").y).toBe(1 + 0.9 * HALF);
  });

  it("is the artboard's once none of it is: pinned where it is, as large, in front, as one step an undo takes back", () => {
    const h = opened();
    attach(h, text("t", { depth: 0.4, rotation: 8 }));
    const { index, live: { doc } } = h;
    const was = seen(h, "t");
    // How far down it reaches from its middle, turned: "Text" is 4 × 0.53 em wide.
    const turn = (8 * Math.PI) / 180;
    const reach = ((4 * 0.53 * 40) / 1920) * 1.5 / 2 * Math.sin(turn) + HALF * Math.cos(turn);
    dropped(h, "t", { y: 1 + 1.1 * reach });
    expect(whose(h, "t")).toBe("board");
    expect(h.index).toBe(index + 1);
    const node = placedIn(h, "t");
    expect(node.place.of).toBe("parent");
    expect(node.fontSize).toBeCloseTo(40 * 1.5, 9); // in R / 1920, and the photo is 1.5 R wide
    expect(node.occlusion).toBeUndefined();
    expect([node.autoColor, node.fillColor, node.rotation]).toEqual([false, "#e04030", 8]);
    // Where it was let go of, and as it was but for its depth.
    const now = seenAt(h, "t");
    expect(now.y).toBeCloseTo(1 + 1.1 * reach, 12);
    expect(now.x).toBeCloseTo(0.5, 12);
    expect(now.fontSize).toBeCloseTo(40, 9);
    expect(now.depth).toBe(1);
    expect(seenIds(h).at(-1)).toBe("t");
    h.undo();
    expect(h.live.doc).toBe(doc);
    expect(seen(h, "t")).toBe(was);
    h.redo();
    expect(h.live.doc).toBe(h.steps[index + 1].doc);
  });

  // Turned at about 45° just past the photo's bottom-left corner, its long side along the
  // corner's diagonal: off the photo by its corners, though the box around it is not.
  it.each([40, 45, 50])("at %s° goes by the corners of what is drawn, not the box around it", (rotation) => {
    const h = opened({ template: null, pad: { top: 0.3, right: 0.3, bottom: 0.3, left: 0.3 } });
    const words = "Text text text text";
    attach(h, text("t", { text: words, rotation }));
    const { box } = h.layoutOf(h.live.doc).photo;
    // In R: 0.53 em a character, 1.2 lines, at 40 × 1.5 / 1920.
    const em = (40 * 1.5) / 1920;
    const [a, b] = [(words.length * 0.53 * em) / 2, (1.2 * em) / 2];
    const turn = (rotation * Math.PI) / 180;
    const [u, v] = [[Math.cos(turn), Math.sin(turn)], [-Math.sin(turn), Math.cos(turn)]];
    const corner = [box.x, box.y + box.h];
    const away = [-Math.SQRT1_2, Math.SQRT1_2];
    // Off the corner along its diagonal, as far as its own side is from its middle.
    const reach = b / Math.cos(((rotation - 45) * Math.PI) / 180);
    const centreAt = (k) => corner.map((at, i) => at + k * reach * away[i]);
    const asLayer = ([x, y]) => ({ x: (x - box.x) / box.w, y: (y - box.y) / box.h });
    const corners = (c) => [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([i, j]) => [0, 1].map((k) => c[k] + i * a * u[k] + j * b * v[k]));
    const off = centreAt(1.15);
    // The box around it has the photo's corner in it.
    const xs = corners(off).map(([x]) => x);
    const ys = corners(off).map(([, y]) => y);
    expect(Math.max(...xs) > box.x && Math.min(...ys) < box.y + box.h).toBe(true);
    dropped(h, "t", asLayer(centreAt(0.85)));
    expect(whose(h, "t")).toBe("photo");
    dropped(h, "t", asLayer(off));
    expect(whose(h, "t")).toBe("board");
  });

  it("by its words as they are drawn: in capitals, wider than they are typed", () => {
    // A capital twice as wide as a small letter.
    const measure = (words, { fontPx }) => [...(words || " ")].reduce((sum, char) => sum + fontPx * (char === char.toLowerCase() ? 0.4 : 0.8), 0);
    const h = opened({ template: null, pad: { right: 0.5 }, env: { ...ENV, measure } });
    attach(h, text("t", { text: "abcd", textCase: "upper" }));
    // Its left edge as typed, and as drawn, in widths of the photo.
    const wide = (4 * 0.8 * 40) / 1920;
    const narrow = (4 * 0.4 * 40) / 1920;
    dropped(h, "t", { x: 1 + (narrow + wide) / 4 });
    expect(whose(h, "t")).toBe("photo");
    dropped(h, "t", { x: 1 + wide / 2 + 0.01 });
    expect(whose(h, "t")).toBe("board");
  });

  it("is not taken off it by a write that does not move it, though all of it is in a margin", () => {
    const h = opened();
    attach(h, text("o"));
    // Put there, and not yet a step when another is dragged: a new one is the photo's.
    const { node, at } = text("t", { y: 1.08 });
    h.applyDoc((doc) => putNodes(doc, [onPhoto(h, node, at)], { ...h.contextOf(doc), add: true }));
    dropped(h, "o", { x: 0.4 });
    expect(whose(h, "t")).toBe("photo");
    changed(h, "t", { fillColor: "#3060e0" });
    expect(whose(h, "t")).toBe("photo");
  });

  // A camera stacked above the photo has its screen in the top margin: that is no photo.
  it("by the photo's box, not a camera's screen: one dragged onto the screen of a camera above the photo is the artboard's", () => {
    const h = opened({ template: "camera-screen-stack" });
    attach(h, text("t"));
    const layout = h.layoutOf(h.live.doc);
    const { box } = layout.photo;
    const { screen } = Object.values(layout.mockups)[0];
    expect(screen.y + screen.height).toBeLessThan(box.y);
    const [cx, cy] = [screen.x + screen.width / 2, screen.y + screen.height / 2];
    dropped(h, "t", { x: (cx - box.x) / box.w, y: (cy - box.y) / box.h });
    expect(whose(h, "t")).toBe("board");
  });

  it("goes nowhere without margins, with a template or without one", () => {
    for (const template of [null, "overlay-exif"]) {
      const h = opened({ template });
      attach(h, text("t"));
      dropped(h, "t", { x: 1.6, y: 1.7 });
      expect(whose(h, "t")).toBe("photo");
    }
  });

  it("goes as a sticker or handwriting does, and is put back on the photo as it was", () => {
    const h = opened();
    const handwriting = sticker("hw", { handwriting: { rawPath: "/h/raw.png", text: "hi", fill: "#336699" } });
    attach(h, sticker("s"), handwriting);
    const before = photoOf(h.live.doc).children;
    for (const id of ["s", "hw"]) {
      dropped(h, id, { y: 1.08 });
      expect(whose(h, id)).toBe("board");
      expect(placedIn(h, id).type).toBe("image");
    }
    expect(placedIn(h, "hw").generation).toEqual(attachedOfDoc(before, "hw").generation);
    expect(placedIn(h, "hw").pixels).toEqual(attachedOfDoc(before, "hw").pixels);
    expect(drawnPath(seenAt(h, "hw"), h.blobs)).toBe(handwriting.node.src);
    for (const id of ["s", "hw"]) dropped(h, id, { y: 0.5 });
    expect(photoOf(h.live.doc).children.map(({ id }) => id)).toEqual(["s", "hw"]);
    expect(handwritingOf(attachedOf(h, "hw"))).toEqual({ rawPath: "/h/raw.png", text: "hi", fill: "#336699" });
  });

  // Issue 615's M3. While nothing is on the artboard nothing says the size of any picture,
  // nor once something is until that is decoded. Its ink, a square here, is what is drawn,
  // selected and laid out, whatever the size of the file it was cut out of, a band of 3:1.
  it("handwriting is as large in the margin as it was on the photo, before the file it was generated as is decoded and after", () => {
    const env = { ...ENV };
    const h = opened({ template: null, pad: { bottom: 0.5 }, env });
    const handwriting = { rawPath: "/h/raw.png", text: "爱", fill: { mode: "solid", color: "#336699" } };
    attach(h, { node: pictureOf({ src: "data:image/png;base64,hw", natural: { w: 600, h: 600 }, handwriting }, { scale: 0.08 }, { id: "hw" }), at: { x: 0.5, y: 0.5 } });
    // Its size as the tools have it, of the photo's width, and its box in R: that is 1.5.
    const sizes = () => {
      const { w, h: high } = affine.bbox(h.layoutOf(h.live.doc).boxes.hw.quad);
      return [seenAt(h, "hw").scale, w, high];
    };
    dropped(h, "hw", { y: 1.25 });
    expect(whose(h, "hw")).toBe("board");
    expect(sizes()).toEqual([0.08, 0.12, 0.12].map(nearly));
    Object.assign(env, { pictureSize: () => ({ w: 1536, h: 512 }), version: 2 });
    expect(sizes()).toEqual([0.08, 0.12, 0.12].map(nearly));
    changed(h, "hw", ({ width }) => ({ width: width * 1.25 }));
    expect(sizes()).toEqual([0.1, 0.15, 0.15].map(nearly));
    h.undo();
    expect(sizes()).toEqual([0.08, 0.12, 0.12].map(nearly));
    dropped(h, "hw", { y: 0.5 });
    expect(whose(h, "hw")).toBe("photo");
    expect(seenAt(h, "hw").scale).toBeCloseTo(0.08, 12);
  });

  it("but not as words bound to the photo's data, a camera's logo, the user's own logo, a wash or a template's element", () => {
    const h = opened();
    const logo = sticker("logo", { logo: { variant: "wordmark", kind: null, strict: false, color: "#141414", scope: "brand" } });
    const mine = sticker("mine", { x: 0.3, logo: { source: "personal", id: "k1", color: null } });
    attach(h, text("bound", { text: "Canon EOS R5", bind: { content: "{camera_model}" } }), logo, mine);
    put(h, [newWash({ edge: "left", coverage: 0.4 }, { id: "wash", name: "w" })]);
    expect(attachedOf(h, "mine").source.kind).toBe("personal-logo");
    for (const id of ["bound", "logo", "mine"]) {
      dropped(h, id, { y: 1.08 });
      expect(whose(h, id)).toBe("photo");
    }
    dropped(h, "frame/model", { x: 0.5, y: 0.5 });
    expect(whose(h, "frame/model")).toBe(null);
    expect(seenAt(h, "frame/model")).toMatchObject({ x: nearly(0.5), y: nearly(0.5) });
    expect(whose(h, "wash")).toBe("photo");
  });

  // It is the artboard's like what its panel adds (docs/edit-document.md 7.1).
  it("is kept by Save as template, and one left on the photo is not", () => {
    const h = opened();
    attach(h, text("t", { text: "In the margin" }), text("o", { text: "On the photo", y: 0.3 }));
    dropped(h, "t", { y: 1.08 });
    expect(whose(h, "t")).toBe("board");
    const saved = () => userTemplateFromArtboard(h.live.doc, h.layoutOf(h.live.doc), { id: "user:9", name: "Mine", measure, exif: EXIF["Canon R5"] }).template;
    const texts = saved().layers.filter(({ type }) => type === "text").map(({ text: words }) => words);
    expect(texts).toContain("In the margin");
    expect(texts).not.toContain("On the photo");
    h.undo();
    expect(saved().layers.map(({ text: words }) => words)).not.toContain("In the margin");
  });
});

// Into a margin is off the photo and on the artboard: wholly past the artboard's edge it is
// in no margin, and stays the photo's, as it always was.
describe("a photo's text dragged past the artboard's edge", () => {
  // In R, as `text` is drawn: 0.53 em a character, 1.2 lines, at 40 × 1.5 / 1920.
  const EM = (40 * 1.5) / 1920;
  const halves = (words) => [(words.length * 0.53 * EM) / 2, (1.2 * EM) / 2];
  // The bar's far edge, the artboard's bottom, as a layer has it: bar-full's photo is 1 R high.
  const farEdge = (h) => {
    const { size, photo: { box } } = h.layoutOf(h.live.doc);
    expect([box.y, box.h]).toEqual([0, 1]);
    return size.h;
  };

  it("above bar-full, which has no margin there, stays the photo's: behind the subject, not saved with the template, one step", () => {
    const h = opened();
    attach(h, text("t", { text: "Above", depth: 0.4 }));
    expect(h.layoutOf(h.live.doc).pad.top).toBe(0);
    const { index } = h;
    dropped(h, "t", { y: -3 * HALF });
    expect(whose(h, "t")).toBe("photo");
    expect(seenAt(h, "t").y).toEqual(nearly(-3 * HALF));
    expect(attachedOf(h, "t").occlusion).toMatchObject({ z: 0.4 });
    expect(h.index).toBe(index + 1);
    const { template } = userTemplateFromArtboard(h.live.doc, h.layoutOf(h.live.doc), { id: "user:9", name: "Mine", measure, exif: EXIF["Canon R5"] });
    expect(template.layers.map(({ text: words }) => words)).not.toContain("Above");
  });

  it("past the far edge of the bar below the photo stays the photo's", () => {
    const h = opened();
    attach(h, text("t"));
    dropped(h, "t", { y: farEdge(h) + 1.5 * HALF });
    expect(whose(h, "t")).toBe("photo");
  });

  it("partly in the bar and partly past its far edge is the artboard's", () => {
    const h = opened();
    attach(h, text("t"));
    dropped(h, "t", { y: farEdge(h) });
    expect(whose(h, "t")).toBe("board");
    expect(placedIn(h, "t").place.of).toBe("parent");
  });

  it("as a sticker or handwriting does", () => {
    const h = opened();
    const handwriting = sticker("hw", { handwriting: { rawPath: "/h/raw.png", text: "hi", fill: "#336699" } });
    attach(h, sticker("s"), handwriting);
    for (const id of ["s", "hw"]) {
      // Half as tall as 0.1 of the photo's width at 3:1, in heights of the photo: 0.025.
      dropped(h, id, { y: -0.05 });
      expect(whose(h, id)).toBe("photo");
      dropped(h, id, { y: farEdge(h) + 0.05 });
      expect(whose(h, id)).toBe("photo");
      dropped(h, id, { y: farEdge(h) });
      expect(whose(h, id)).toBe("board");
    }
  });

  // A bar at the side is a margin as one below is: in it the artboard's, all past its far
  // edge the photo's.
  it.each(["vbar-left", "vbar-right"])("on %s, in the bar is the artboard's and past its far edge the photo's", (template) => {
    const h = opened({ template });
    const { pad, photo: { box } } = h.layoutOf(h.live.doc);
    const side = pad.left > 0 ? -1 : 1;
    const bar = side < 0 ? pad.left : pad.right;
    expect(bar).toBeGreaterThan(0);
    // In widths of the photo, from its nearer edge: the bar's middle, and 0.1 R past it.
    const at = (r) => (side < 0 ? -r / box.w : 1 + r / box.w);
    attach(h, text("t"), text("u"));
    dropped(h, "t", { x: at(bar / 2) });
    dropped(h, "u", { x: at(bar + 0.1) });
    expect([whose(h, "t"), whose(h, "u")]).toEqual(["board", "photo"]);
  });

  // A save leaves out what is off the artboard by its words as they are typed (isOffBoard);
  // in capitals or small letters what is drawn is wider or narrower than those. In a margin
  // by both, or it stays the photo's.
  it.each([
    ["in capitals, with its words as typed all past the edge", "abcd", "upper"],
    ["in small letters, with what is drawn all past the edge", "ABCD", "lower"],
  ])("%s, is the photo's: the file draws what of it is in the margin", (_how, words, textCase) => {
    // A capital twice as wide as a small letter.
    const measure = (chars, { fontPx }) => [...(chars || " ")].reduce((sum, char) => sum + fontPx * (char === char.toLowerCase() ? 0.4 : 0.8), 0);
    const h = opened({ template: null, pad: { right: 0.5 }, env: { ...ENV, measure } });
    attach(h, text("t", { text: words, textCase }));
    const offBoard = () => h.offBoardOf(h.live.doc);
    // In widths of the photo: the artboard's right edge, and the words in small letters and
    // in capitals. Its middle half of the one and half of the other past that edge: the
    // narrower all past it, the wider partly in the margin.
    const edge = 2 / 1.5;
    const [narrow, wide] = [(4 * 0.4 * 40) / 1920, (4 * 0.8 * 40) / 1920];
    dropped(h, "t", { x: edge + (narrow + wide) / 4 });
    expect(whose(h, "t")).toBe("photo");
    expect(offBoard()).not.toContain("t");
    // A quarter of the narrower nearer: both partly in the margin.
    dropped(h, "t", { x: edge + narrow / 4 });
    expect(whose(h, "t")).toBe("board");
    expect(offBoard()).not.toContain("t");
  });

  // Turned 45° below the bar, its top corner is (a + b) / √2 above its middle and the next
  // highest √2 b below that: half of b of that corner in the bar is the rest of it past it.
  it("turned 45°, only its top corner in the bar, is the artboard's; that corner past the edge too, the photo's", () => {
    const h = opened();
    const words = "Text text text text";
    attach(h, text("t", { text: words, rotation: 45 }));
    const [a, b] = halves(words);
    const top = (a + b) * Math.SQRT1_2;
    const by = (poke) => ({ y: farEdge(h) + top - poke });
    expect(Math.SQRT2 * b).toBeGreaterThan(b / 2);
    dropped(h, "t", by(-b / 2));
    expect(whose(h, "t")).toBe("photo");
    dropped(h, "t", by(b / 2));
    expect(whose(h, "t")).toBe("board");
  });

  // Turned at about 45° just past the artboard's bottom-left corner, its long side along the
  // corner's diagonal: clear of the artboard by its corners, though the box around it has
  // the artboard's corner in it; a little nearer, that corner of the bar is in it.
  it.each([40, 45, 50])("at %s° by the artboard's corner, goes by the corners of what is drawn, not the box around it", (rotation) => {
    const h = opened();
    const words = "Text text text text";
    attach(h, text("t", { text: words, rotation }));
    const [a, b] = halves(words);
    const turn = (rotation * Math.PI) / 180;
    const [u, v] = [[Math.cos(turn), Math.sin(turn)], [-Math.sin(turn), Math.cos(turn)]];
    const corner = [0, farEdge(h)];
    const away = [-Math.SQRT1_2, Math.SQRT1_2];
    const reach = b / Math.cos(((rotation - 45) * Math.PI) / 180);
    const centreAt = (k) => corner.map((at, i) => at + k * reach * away[i]);
    const corners = (c) => [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([i, j]) => [0, 1].map((k) => c[k] + i * a * u[k] + j * b * v[k]));
    const off = centreAt(1.15);
    // The box around it has the artboard's corner in it, and none of it is on the photo.
    expect(Math.max(...corners(off).map(([x]) => x))).toBeGreaterThan(0);
    expect(Math.min(...corners(off).map(([, y]) => y))).toBeLessThan(corner[1]);
    expect(Math.min(...corners(centreAt(0.85)).map(([, y]) => y))).toBeGreaterThan(1);
    dropped(h, "t", { x: off[0] / 1.5, y: off[1] });
    expect(whose(h, "t")).toBe("photo");
    const near = centreAt(0.85);
    dropped(h, "t", { x: near[0] / 1.5, y: near[1] });
    expect(whose(h, "t")).toBe("board");
  });

  it("through the bar and on past it in one drag, is the artboard's on the way and the photo's at the end, as deep as it was", () => {
    const h = opened();
    attach(h, text("t", { depth: 0.4 }));
    const { index } = h;
    const drag = dragOf(h, "t");
    drag.to({ y: 1.1 });
    expect(whose(h, "t")).toBe("board");
    drag.to({ y: farEdge(h) + 2 * HALF });
    expect(whose(h, "t")).toBe("photo");
    drag.drop();
    expect(whose(h, "t")).toBe("photo");
    expect(attachedOf(h, "t").occlusion).toMatchObject({ z: 0.4 });
    expect(h.index).toBe(index + 1);
  });

  // Whose it is goes the other way only onto the photo.
  it("already the artboard's, the user's own or one off the photo, stays the artboard's", () => {
    const h = opened();
    place(h, text("own", { x: 0.2, y: 1.1 }));
    attach(h, text("t", { depth: 0.4 }));
    dropped(h, "t", { y: 1.1 });
    for (const id of ["own", "t"]) {
      dropped(h, id, { y: farEdge(h) + 2 * HALF });
      expect(whose(h, id)).toBe("board");
      dropped(h, id, { y: -3 * HALF });
      expect(whose(h, id)).toBe("board");
    }
    // And the one off the photo is the photo's again once it is all on it.
    dropped(h, "t", { y: 0.5 });
    expect(whose(h, "t")).toBe("photo");
    expect(attachedOf(h, "t").occlusion).toMatchObject({ z: 0.4 });
  });
});

const attachedOfDoc = (children, id) => children.find((node) => node.id === id);

// One the drag took into a margin of 0.3 below the photo, that the margin, made 0.05,
// has taken onto the photo: pinned to the artboard's bottom, it is wholly on the photo now.
function overPhoto() {
  const h = opened({ template: null, pad: { bottom: 0.3 } });
  attach(h, text("o", { x: 0.2 }), text("t"));
  dropped(h, "t", { y: 1.15 });
  expect(whose(h, "t")).toBe("board");
  margins(h, { bottom: 0.05 });
  expect(seenAt(h, "t").y).toBeCloseTo(0.9, 9);
  return h;
}

describe("a text the drag took into the margin, dragged back", () => {
  it("is the photo's again once all of it is on the photo, as deep as it was", () => {
    const h = opened();
    attach(h, text("t", { depth: 0.4 }));
    dropped(h, "t", { y: 1.08 });
    expect(placedIn(h, "t").occlusion).toBeUndefined();
    dropped(h, "t", { y: 1 - 0.9 * HALF });
    expect(whose(h, "t")).toBe("board");
    dropped(h, "t", { y: 0.5 });
    expect(whose(h, "t")).toBe("photo");
    expect(attachedOf(h, "t").occlusion).toMatchObject({ z: 0.4 });
    expect(seenAt(h, "t")).toMatchObject({ y: nearly(0.5), depth: 0.4, fillColor: "#e04030" });
  });

  // Without margins nothing goes off the photo, but what came off it still goes back.
  it.each([
    ["the frame cleared", { template: "bar-full" }, (h) => h.removeFrame()],
    ["another template, with none", { template: "bar-full" }, (h) => h.applyTemplate(componentFromBuiltin({ id: "overlay-exif" }), { exif: EXIF["Canon R5"] })],
    ["the margin made 0", { template: null, pad: { bottom: 0.3 } }, (h) => margins(h, { bottom: 0 })],
    ["a crop to the artboard's ratio", { template: null, aspect: "1:1" }, (h) => geometry(h, { crop: { cx: 0.5, cy: 0.5, w: 2 / 3, h: 1 } })],
  ])("is the photo's again once the margins are gone too: %s", (_how, { aspect, ...how }, gone) => {
    const h = opened(how);
    if (aspect) h.record((doc, { head }) => setRatio(doc, aspect, head));
    attach(h, text("t", { depth: 0.4 }));
    dropped(h, "t", { y: 1.1 });
    expect(whose(h, "t")).toBe("board");
    gone(h);
    expect(Object.values(h.layoutOf(h.live.doc).pad).every((value) => value === 0)).toBe(true);
    dropped(h, "t", { x: 0.5, y: 0.5 });
    expect(whose(h, "t")).toBe("photo");
    expect(attachedOf(h, "t").occlusion).toMatchObject({ z: 0.4 });
  });

  // One that is not yet a step (the panel's slider, until nothing more has come for a
  // moment): what it left the photo with is what it comes back with.
  it.each([["elsewhere", 0.6], ["where it was", 0.5]])("keeps a depth set just before, not yet a step, when the drag brings it back %s", (_where, y) => {
    const h = opened();
    attach(h, text("t", { depth: 0.4 }));
    const { index } = h;
    h.commandCoalesced("t|depth", (doc) => setOcclusion(doc, "t", 0.7));
    const drag = dragOf(h, "t");
    for (const at of [1.08, y]) drag.to({ y: at });
    expect(whose(h, "t")).toBe("photo");
    drag.drop();
    expect(seenAt(h, "t").depth).toBe(0.7);
    expect(attachedOf(h, "t").occlusion).toMatchObject({ z: 0.7 });
    expect(h.index).toBe(index + 1);
  });

  // By a place typed, or lined up: the stage's own drag takes it onto the photo.
  it("but one the user put on the artboard stays there", () => {
    const h = opened();
    place(h, text("own", { y: 1.08 }));
    typed(h, "own", { y: 0.5 });
    expect(whose(h, "own")).toBe("board");
  });

  it("but not by a write that moves neither it nor anything of it", () => {
    const h = overPhoto();
    expect(whose(h, "t")).toBe("board");
    dropped(h, "o", { x: 0.4 });
    changed(h, "t", { fillColor: "#3060e0" });
    expect(whose(h, "t")).toBe("board");
  });

  // Another shape is another reading of the layers (editHistory.setPhoto): what came off the
  // photo is the history's to remember, not the reading's.
  it("also after another rendition of the photo, of another shape, is shown", () => {
    const h = opened();
    attach(h, text("t", { depth: 0.4 }));
    dropped(h, "t", { y: 1.08 });
    h.setPhoto({ s1: { w: 6048, h: 4024 }, source: { assetId: 1, path: "/a.jpg" } });
    dropped(h, "t", { y: 0.5 });
    expect(whose(h, "t")).toBe("photo");
    expect(attachedOf(h, "t").occlusion).toMatchObject({ z: 0.4 });
  });

  it("and one of another opening of the photo stays there too", () => {
    const h = opened();
    attach(h, text("t"));
    dropped(h, "t", { y: 1.08 });
    h.end();
    h.seed({ s1: S1, source: { assetId: 1, path: "/a.jpg" } });
    h.applyTemplate(componentFromBuiltin({ id: "bar-full" }), { exif: EXIF["Canon R5"] });
    place(h, text("t", { y: 1.08 }));
    typed(h, "t", { y: 0.5 });
    expect(whose(h, "t")).toBe("board");
  });
});

describe("there and back in one drag", () => {
  const straightened = () => {
    const h = opened();
    geometry(h, { angle: 7, crop: { cx: 0.47, cy: 0.51, w: 0.6, h: 0.6 } });
    return h;
  };

  it.each([[0, 17], [11, 23.3], [-12.5, 31.7], [33, 40.2]])("is no step, at %s° and %s", (rotation, fontSize) => {
    const h = straightened();
    attach(h, text("a"), text("t", { x: 0.437, y: 0.513, fontSize, rotation, tracking: 0.013 }), text("b"));
    const { index, live: { doc } } = h;
    const { x, y } = seenAt(h, "t");
    // Down to the middle of the bar below the photo, in it and not past it.
    const { pad, photo: { box } } = h.layoutOf(doc);
    const down = (placeOver(h, { x: box.x + box.w / 2, y: box.y + box.h + pad.bottom / 2 }).y - y) / 8;
    const drag = dragOf(h, "t");
    for (let i = 1; i < 9; i += 1) drag.to({ x: x + i * 0.013, y: y + i * down });
    expect(whose(h, "t")).toBe("board");
    for (let i = 8; i >= 0; i -= 1) drag.to({ x: x + i * 0.013, y: y + i * down });
    drag.drop();
    expect(h.index).toBe(index);
    expect(docEquals(h.live.doc, doc)).toBe(true);
    photoOf(doc).children.forEach((node, i) => expect(photoOf(h.live.doc).children[i]).toBe(node));
  });

  // On the artboard it says every size it is drawn with; it said none of a shadow or glow
  // it has not got, and is drawn the same without.
  it("is no step for a layer that leaves out the sizes it is drawn with by default", () => {
    const h = opened();
    const plain = ({ node: { shadowX: _x, shadowY: _y, shadowBlur: _blur, glowBlur: _glow, ...node }, ...where }) => ({ node, ...where });
    attach(h, plain(text("t", { depth: 0.5 })), plain(sticker("s", { x: 0.3 })));
    const { index, live: { doc } } = h;
    for (const id of ["t", "s"]) {
      const drag = dragOf(h, id);
      for (const y of [0.7, 1.08, 0.7, 0.5]) drag.to({ y });
      drag.drop();
      expect(h.index).toBe(index);
    }
    expect(docEquals(h.live.doc, doc)).toBe(true);
    photoOf(doc).children.forEach((node, i) => expect(photoOf(h.live.doc).children[i]).toBe(node));
    expect(drawnPath(attachedOf(h, "s"), h.blobs)).toBe("data:image/png;base64,s");
  });

  it("puts it back behind the subject as it was, and among the others where it was", () => {
    const h = opened();
    attach(h, text("a"), text("t", { depth: 0.4 }), text("b"));
    const { children } = photoOf(h.live.doc);
    const drag = dragOf(h, "t");
    for (const y of [0.7, 1.06, 1.09, 0.8, 0.5]) drag.to({ y });
    drag.drop();
    expect(photoOf(h.live.doc).children.map(({ id }) => id)).toEqual(["a", "t", "b"]);
    expect(photoOf(h.live.doc).children).toEqual(children);
  });

  // Wholly off the photo from the start, it goes to the artboard on the way: where the head
  // has it, it is the head's again before anything else is asked.
  it("from where it was left off the photo, there and back is no step", () => {
    const h = opened();
    attach(h, text("t", { y: 1.08 }));
    expect(whose(h, "t")).toBe("photo");
    const { index, live: { doc } } = h;
    const drag = dragOf(h, "t");
    drag.to({ x: 0.3 });
    expect(whose(h, "t")).toBe("board");
    drag.to({ x: 0.5 });
    drag.drop();
    expect(h.index).toBe(index);
    expect(attachedOf(h, "t")).toBe(attachedOfDoc(photoOf(doc).children, "t"));
  });

  // A crop left it in the margin; back where the head has it but for the last bit.
  it("is no step for one a crop left in the margin, back a last bit away", () => {
    const h = opened({ template: null, pad: { top: 0.3, right: 0.3, bottom: 0.3, left: 0.3 } });
    attach(h, text("t", { y: 0.95 }));
    geometry(h, { crop: { cx: 0.5, cy: 0.4, w: 1, h: 0.8 } });
    const { y } = seenAt(h, "t");
    const { index, live: { doc } } = h;
    const drag = dragOf(h, "t");
    drag.to({ y: y + 0.1 });
    expect(whose(h, "t")).toBe("board");
    const back = (y + 0.1) - 0.1;
    expect(back).not.toBe(y);
    drag.to({ y: back });
    drag.drop();
    expect(h.index).toBe(index);
    expect(attachedOf(h, "t")).toBe(attachedOfDoc(photoOf(doc).children, "t"));
  });

  it("from the artboard where the margins put it over the photo, a little and back, is no step", () => {
    const h = overPhoto();
    const { index, live: { doc } } = h;
    const { y } = seenAt(h, "t");
    const drag = dragOf(h, "t");
    drag.to({ y: y - 0.02 });
    expect(whose(h, "t")).toBe("photo");
    drag.to({ y });
    drag.drop();
    expect(h.index).toBe(index);
    expect(placedIn(h, "t")).toBe(placedOf(doc).find(({ id }) => id === "t"));
  });

  it("from the artboard puts it back above the one it was above", () => {
    const h = opened();
    attach(h, text("t"));
    dropped(h, "t", { y: 1.08 });
    place(h, text("own", { x: 0.2, y: 1.08 }));
    h.command((doc) => moveSiblings(doc, ["t"], { parentId: boardOf(doc).id, above: "own" }));
    const { index, live: { doc } } = h;
    expect(placedOf(doc).map(({ id }) => id)).toEqual(["own", "t"]);
    const drag = dragOf(h, "t");
    for (const y of [1.0, 0.6, 0.5, 0.9, 1.08]) drag.to({ y });
    drag.drop();
    expect(h.index).toBe(index);
    expect(placedOf(h.live.doc)).toEqual(placedOf(doc));
  });

  // On the photo on the way it is as deep as it was; on the artboard again it is in front,
  // and so the artboard's own as the head has it, though its numbers come back a last bit
  // away from a photo cropped and at an angle.
  it.each([[0, 17], [11, 23.3], [-12.5, 31.7], [33, 40.2]])("from the artboard, behind the subject on the photo on the way, is no step and its own node, at %s° and %s", (rotation, fontSize) => {
    const h = straightened();
    // Sizes the crop scales, which come back from the photo a last bit away.
    const sizes = { shadow: true, shadowX: 3.7, shadowY: 25.119417059361638, shadowBlur: 7.3, glowBlur: 4.1 };
    attach(h, text("t", { x: 0.437, y: 0.513, fontSize, rotation, tracking: 0.013, depth: 0.4, ...sizes }));
    const { x, y } = seenAt(h, "t");
    const { pad, photo: { box } } = h.layoutOf(h.live.doc);
    const bar = placeOver(h, { x: box.x + box.w / 2, y: box.y + box.h + pad.bottom / 2 });
    dropped(h, "t", { x: x + 0.1, y: bar.y });
    expect(whose(h, "t")).toBe("board");
    const { index, live: { doc } } = h;
    const there = seenAt(h, "t");
    const drag = dragOf(h, "t");
    drag.to({ x, y });
    expect(attachedOf(h, "t").occlusion).toMatchObject({ z: 0.4 });
    drag.to({ x: there.x, y: there.y });
    drag.drop();
    expect(h.index).toBe(index);
    expect(placedIn(h, "t")).toBe(placedOf(doc).find(({ id }) => id === "t"));
  });

  it("from the artboard is no step either, and its node is the artboard's own where it was among the others", () => {
    const h = opened();
    attach(h, text("t"));
    dropped(h, "t", { y: 1.08 });
    place(h, text("own", { x: 0.2, y: 1.08 }));
    const { index, live: { doc } } = h;
    const order = placedOf(doc).map(({ id }) => id);
    expect(order).toEqual(["t", "own"]);
    const drag = dragOf(h, "t");
    for (const y of [1.0, 0.6, 0.5, 0.9, 1.08]) drag.to({ y });
    drag.drop();
    expect(h.index).toBe(index);
    expect(placedOf(h.live.doc).map(({ id }) => id)).toEqual(order);
    expect(placedIn(h, "t")).toBe(placedOf(doc)[0]);
  });

  // Hidden, a layer is in none of the drag's arrays: it stays as it is, where it is.
  it("leaves one the user hid as it is, above what it was above, also when it is let go of in the margin", () => {
    const h = opened();
    attach(h, text("a"), sticker("s"), text("t"));
    h.command((doc) => setNodeFields(doc, "s", { visible: false }));
    const hidden = attachedOf(h, "s");
    const { index, live: { doc } } = h;
    const ids = () => photoOf(h.live.doc).children.map(({ id }) => id);
    expect(seenIds(h).filter((id) => !id.startsWith("frame/"))).toEqual(["a", "t"]);
    const drag = dragOf(h, "t");
    for (const y of [0.7, 1.08]) drag.to({ y });
    expect([whose(h, "t"), attachedOf(h, "s"), ids()]).toEqual(["board", hidden, ["a", "s"]]);
    for (const y of [0.8, 0.5]) drag.to({ y });
    drag.drop();
    expect(h.index).toBe(index);
    expect(docEquals(h.live.doc, doc)).toBe(true);
    // Let go of in the margin, and dragged back afterwards.
    dropped(h, "t", { y: 1.08 });
    expect([whose(h, "t"), attachedOf(h, "s"), ids()]).toEqual(["board", hidden, ["a", "s"]]);
    dropped(h, "t", { y: 0.5 });
    expect([whose(h, "t"), attachedOf(h, "s"), ids()]).toEqual(["photo", hidden, ["a", "s", "t"]]);
    expect(h.index).toBe(index + 2);
  });
});

// What is back where the step has it is no step, and it is the step's own object besides: what goes
// by the object, a layout or a picture that is kept, goes on by the one it had. As a write of the
// fields gives it back too (fieldCommands.js).
describe("the step's own node, there and back in one drag", () => {
  it.each([
    ["attached to the photo", (h) => attach(h, text("t")), attachedOf, [1.08, 0.5]],
    ["on the artboard", (h) => { attach(h, text("t")); dropped(h, "t", { y: 1.08 }); }, placedIn, [0.5, 1.08]],
  ])("is the very same again, %s", (_side, make, nodeOf, ways) => {
    const h = opened();
    make(h);
    const was = nodeOf(h, "t");
    const drag = dragOf(h, "t");
    for (const y of ways) drag.to({ y });
    drag.drop();
    expect(nodeOf(h, "t")).toBe(was);
  });

  // `far`: how far down, of the artboard's height. 0.45 takes what is on the photo off it.
  it.each([
    ["a group, on its side", "g", "g", 0.1],
    ["a group, by way of the margin", "g", "g", 0.45],
    ["the group of what is dragged in it", "g", "t", 0.1],
    ["the template's instance, of an element", "frame", "frame/model", -0.1],
  ])("is the very same again, %s", (_what, id, dragged, far) => {
    const h = opened();
    attach(h, text("t"), text("u"));
    h.command((doc) => gathered(doc, ["t", "u"], createGroup({ id: "g" })));
    const { index, live: { doc } } = h;
    const nodeNow = () => placeIn(h.live.doc, id);
    const { node: was, side } = nodeNow();
    const gesture = startGesture(doc, [dragged], h.contextOf(doc));
    const by = (dy) => h.applyDoc((now) => transformed(now, gesture, perLeaf(doc, { [dragged]: { dx: 0, dy } }), { judges: "drag" }));
    by(far);
    expect(nodeNow().node).not.toBe(was);
    expect(nodeNow().side === side).toBe(far < 0.4);
    by(0);
    expect(nodeNow().node).toBe(was);
    h.commitCurrent();
    expect(h.index).toBe(index);
  });

  it("not where something else was done to it meanwhile: that stays, and of a group the others are the step's own", () => {
    const h = opened();
    attach(h, text("t"), text("u"));
    h.command((doc) => gathered(doc, ["t", "u"], createGroup({ id: "g" })));
    const { doc } = h.live;
    const gesture = startGesture(doc, ["g"], h.contextOf(doc));
    const by = (dy) => h.applyDoc((now) => transformed(now, gesture, perLeaf(doc, { g: { dx: 0, dy } }), { judges: "drag" }));
    by(0.1);
    changed(h, "t", { fillColor: "#3060e0" });
    by(0);
    const [t, u] = placeIn(h.live.doc, "g").node.children;
    expect(t).toEqual({ ...placeIn(doc, "t").node, fillColor: "#3060e0" });
    expect(u).toBe(placeIn(doc, "u").node);
  });

  it("nor a group that has another name by then, though all that is in it is the step's own", () => {
    const h = opened();
    attach(h, text("t"), text("u"));
    h.command((doc) => gathered(doc, ["t", "u"], createGroup({ id: "g" })));
    const { doc } = h.live;
    const gesture = startGesture(doc, ["g"], h.contextOf(doc));
    const by = (dy) => h.applyDoc((now) => transformed(now, gesture, perLeaf(doc, { g: { dx: 0, dy } }), { judges: "drag" }));
    by(0.1);
    h.applyDoc((now) => renameNode(now, "g", "Words"));
    by(0);
    const { node: was } = placeIn(doc, "g");
    const { node } = placeIn(h.live.doc, "g");
    expect(node).toEqual({ ...was, name: "Words" });
    expect(node.children).toBe(was.children);
  });

  it("nor of what the drag does not move, which stays the one there is by then", () => {
    const h = opened();
    attach(h, text("t"), text("u"));
    h.command((doc) => gathered(doc, ["t", "u"], createGroup({ id: "g" })));
    changed(h, "u", { opacity: 40 });
    const { doc } = h.live;
    const gesture = startGesture(doc, ["t"], h.contextOf(doc));
    changed(h, "u", { opacity: 60 });
    changed(h, "u", { opacity: 40 });
    const was = placeIn(h.live.doc, "u").node;
    expect(was).not.toBe(placeIn(doc, "u").node);
    for (const dy of [0.1, 0]) h.applyDoc((now) => transformed(now, gesture, perLeaf(doc, { t: { dx: 0, dy } }), { judges: "drag" }));
    const [t, u] = placeIn(h.live.doc, "g").node.children;
    expect([t, u].map((node, i) => node === [placeIn(doc, "t").node, was][i])).toEqual([true, true]);
  });
});

// A lock is only the canvas's (docs/edit-document.md 8.2): what is written otherwise moves a
// locked layer, the align bar's Bottom or a place typed, and it goes to the other side as
// a drag would take it there. Locked it stays: nothing of the other side says it is.
describe("a locked layer a write takes to the other side", () => {
  const locked = (h, id) => (attachedOf(h, id) ?? placedIn(h, id)).locked;

  it("is locked on the artboard, named as it was; one undo gives it back to the photo as it was there", () => {
    const h = opened();
    attach(h, text("t"));
    h.command((doc) => renameNode(setLocked(doc, ["t"], true), "t", "My title"));
    const before = attachedOf(h, "t");
    const { index } = h;
    typed(h, "t", { y: 1 + 3 * HALF });
    expect(whose(h, "t")).toBe("board");
    expect(placedIn(h, "t")).toMatchObject({ locked: true, name: "My title" });
    expect(h.index).toBe(index + 1);
    h.undo();
    expect(attachedOf(h, "t")).toBe(before);
  });

  it("lined up by the align bar's Bottom with one in the bottom margin", () => {
    const h = opened();
    place(h, text("own", { y: 1 + 3 * HALF }));
    attach(h, text("t"));
    h.command((doc) => setLocked(doc, ["t"], true));
    const ids = ["t", "own"];
    h.command((doc) => {
      const gesture = startGesture(doc, ids, h.contextOf(doc));
      return transformed(doc, gesture, perLeaf(doc, aligned(boxesOf(gesture), "bottom")), { judges: "panel" });
    });
    expect([whose(h, "t"), locked(h, "t")]).toEqual(["board", true]);
  });

  it("and back onto the photo by a place typed, still locked", () => {
    const h = opened();
    attach(h, text("t"));
    h.command((doc) => setLocked(doc, ["t"], true));
    typed(h, "t", { y: 1 + 3 * HALF });
    expect([whose(h, "t"), locked(h, "t")]).toEqual(["board", true]);
    typed(h, "t", { y: 0.5 });
    expect([whose(h, "t"), locked(h, "t")]).toEqual(["photo", true]);
  });
});
