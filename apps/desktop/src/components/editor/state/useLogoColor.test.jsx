// A colour the user gives a logo, and the one it has by itself again: a template's, a camera's in
// a margin and on the photo, and one of the user's own, whose pixels are made for each colour.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));
const mine = vi.hoisted(() => ({ asked: null }));
vi.mock("../render/personalLogos", async (original) => ({
  ...(await original()), ensurePersonalLogos: (refs) => mine.asked(refs),
}));

import { valueEquals } from "../../../../shared/editDocument.mjs";
import { hookHost } from "../../../testing/hookHost";
import { logoNeed } from "../doc/bindings";
import { layOutColoured } from "../doc/boardLayout";
import { setLook } from "../doc/fieldCommands";
import { frameOf } from "../doc/frameCommands";
import { deleteNodes } from "../doc/layerCommands";
import { placeIn } from "../doc/nodeTree";
import { changedGroupsOf } from "../doc/overrides";
import { drawnPath } from "../doc/pictures";
import { shownNode } from "../doc/seenNodes";
import { framed, openBoard, ownLogo, ownSticker, ownText, pictureAt } from "../doc/testing/boardEdit";
import { EXIF, logoOfNeed, stubbedDocument } from "../doc/testing/todaysFrame";
import { personalLogoKey } from "../render/personalLogos";
import { useLogoColor } from "./useLogoColor";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const RED = "#cc2222";
const BLUE = "#2244cc";
const WHITE = { type: "solid", color: "#ffffff" };
const HASSELBLAD = { ...EXIF["Canon R5"], make: "Hasselblad", camera_model: "X2D 100C" };
const LEICA = { ...EXIF["Canon R5"], make: "Leica Camera AG", camera_model: "M11" };

let edit; // boardEdit's: the document there is
let hook;
let pictures; // stickerImageCache
let makes; // the pixels that are being made: { of, comes(image) }
const shownOf = (id) => shownNode(edit.doc, id, { ...edit.board.contextOf(edit.doc), env: edit.env });
const nodeOf = (id) => placeIn(edit.doc, id)?.node;
const colorOf = (id) => hook().colorOf(id);
const choose = (id, color) => hook().choose(id, color);
const making = (of) => new Promise((resolve) => { makes.push({ of, comes: resolve }); });

function open(board, more) {
  const how = { layOut: layOutColoured, ...more };
  edit = typeof board === "string" ? framed(board, how) : openBoard(how);
  edit.env.logoImage ??= logoOfNeed;
  const ctx = (doc) => ({ ...edit.board.contextOf(doc), env: edit.env, layoutOf: edit.board.layoutOf });
  const host = hookHost(useLogoColor, {
    shownOf,
    changedOf: (id) => (frameOf(edit.doc) ? changedGroupsOf(frameOf(edit.doc), id.replace(/^frame\//, "")) : []),
    frameTool: {
      cameraMarkOf: (ref) => {
        const need = logoNeed(ref, edit.env, "s1");
        return need ? { id: need.variant.id, mine: null, variant: need.variant } : null;
      },
      brandLogoFor: (ref) => making(ref),
    },
    stickerImageCache: pictures,
    onPatchCoalesced: (id, patch) => edit.run((doc, head) => setLook(doc, id, patch, { ctx: ctx(doc), head })),
  });
  hook = () => host.render();
  return edit;
}
const imageOf = (name, w = 480, h = 100) => ({ src: `data:${name}`, naturalWidth: w, naturalHeight: h });
const settled = () => new Promise((resolve) => { setTimeout(resolve); });

beforeEach(() => {
  pictures = new Map();
  makes = [];
  mine.asked = async (refs) => new Map([[personalLogoKey(refs[0]), await making(refs[0])]]);
});

describe("what a logo's colour is", () => {
  it("is none of what is no logo", () => {
    open().margins({ bottom: 0.4 }).add(ownText(), ownSticker());
    expect(["mine", "cat", "nothing"].map(colorOf)).toEqual([null, null, null]);
  });

  it("is a camera's as it is seen, its brand's where nothing says another, and not chosen", () => {
    open().margins({ bottom: 0.4 }).fill(WHITE).add(ownLogo());
    expect(colorOf("cam")).toEqual({ chosen: null, color: "#141414", keepsOwn: false });
    edit.run((doc) => setLook(doc, "cam", { tint: undefined }, { ctx: edit.board.contextOf(doc) }));
    expect(colorOf("cam").color).toBe("#cc0011");
  });

  it("is none of a mark in colours of its own, but of one that can be drawn in one", () => {
    const logo = (variant) => pictureAt("cam", {
      src: "data:mark", natural: { w: 480, h: 280 }, name: "", logo: { variant, kind: null, strict: true, color: "#141414", scope: "brand" },
    }, { x: 0.9, y: 1.08, scale: 0.05 });
    open(null, { exif: LEICA }).margins({ bottom: 0.4 }).add(logo("symbol"));
    expect(colorOf("cam")).toBe(null);
    open(null, { exif: HASSELBLAD }).margins({ bottom: 0.4 }).add(logo("christmas"));
    expect(colorOf("cam")).toMatchObject({ chosen: null, keepsOwn: true });
    choose("cam", RED);
    expect(colorOf("cam")).toMatchObject({ chosen: RED, color: RED, keepsOwn: true });
    edit.env.exif = { s1: { ...EXIF["Canon R5"], make: "Acme Optics" } };
    expect(hook().colorOf("cam")).toBe(null); // a camera with none
  });

  it("is none on the photo of the logo of another camera than the photo's: it stays as it was put there", () => {
    const { variant } = logoNeed({ variant: "wordmark", kind: null, strict: false, scope: "brand" }, open().env, "s1");
    const of = (w) => ({ src: "data:mark", natural: { w, h: 100 }, name: "", logo: { variant: "wordmark", kind: null, strict: false, color: "#141414", scope: "brand" } });
    edit.attach(pictureAt("its", of(100 * variant.aspect))).attach(pictureAt("another's", of(100 * variant.aspect * 1.3)));
    expect(["its", "another's"].map((id) => colorOf(id)?.color ?? null)).toEqual(["#141414", null]);
  });
});

describe("a template's logo", () => {
  it("has the colour in what is changed of it, whatever is behind it; none again, and it is the template's", () => {
    open("bar-full");
    const { doc } = edit;
    const was = colorOf("frame/logo");
    expect(was).toMatchObject({ chosen: null });
    choose("frame/logo", RED);
    expect(frameOf(edit.doc).overrides.logo).toEqual({ tint: { color: RED, own: true } });
    expect(colorOf("frame/logo")).toEqual({ ...was, chosen: RED, color: RED });
    edit.fill({ type: "solid", color: "#101010" });
    expect(colorOf("frame/logo")).toMatchObject({ chosen: RED, color: RED });
    edit.undo();
    choose("frame/logo", null);
    expect(edit.doc).toEqual(doc);
    expect([colorOf("frame/logo"), makes]).toEqual([was, []]);
  });
});

describe("a camera's logo the user put in a margin", () => {
  it("is drawn again by the layout: at once, no pixels made of it", () => {
    open().margins({ bottom: 0.4 }).fill(WHITE).add(ownLogo());
    const { steps } = edit;
    const { source } = nodeOf("cam");
    choose("cam", RED);
    expect([edit.steps - steps, makes]).toEqual([1, []]);
    expect(nodeOf("cam")).toMatchObject({ tint: { color: RED, own: true }, source });
    const red = logoNeed({ ...source.logoRef, color: RED, own: true }, edit.env, "s1");
    expect([red.color, edit.seen.find(({ id }) => id === "cam").src]).toEqual([RED, logoOfNeed(red).src]);
    expect(colorOf("cam")).toEqual({ chosen: RED, color: RED, keepsOwn: false });
  });

  it("goes back to the colour it had by itself, by whichever it went through, and goes by its background again", () => {
    open().margins({ bottom: 0.4 }).fill(WHITE).add(ownLogo());
    const seen = colorOf("cam").color;
    for (const color of [RED, BLUE, "#ffffff"]) choose("cam", color);
    expect(nodeOf("cam").tint).toEqual({ color: "#ffffff", own: true, auto: seen });
    edit.fill({ type: "solid", color: "#101010" });
    expect(colorOf("cam")).toMatchObject({ chosen: "#ffffff", color: "#ffffff" });
    choose("cam", null);
    expect(nodeOf("cam").tint).toEqual({ color: seen });
    const dark = colorOf("cam");
    expect(dark.chosen).toBe(null);
    expect(dark.color).not.toBe(seen); // dark on that background it would not be read
    edit.fill(WHITE);
    expect(colorOf("cam")).toEqual({ chosen: null, color: seen, keepsOwn: false });
  });

  it("with none to go back to has the one the app gives it", () => {
    open().margins({ bottom: 0.4 }).fill(WHITE).add(ownLogo());
    // As one that was a template's comes, in a colour that was chosen there.
    edit.run((doc) => setLook(doc, "cam", { tint: { color: RED, own: true } }, { ctx: edit.board.contextOf(doc) }));
    choose("cam", null);
    expect(["tint", "autoColor"].map((field) => nodeOf("cam")[field])).toEqual([undefined, undefined]);
    expect(colorOf("cam").chosen).toBe(null);
  });
});

describe("a logo drawn of its own pixels", () => {
  const LOGO = { source: "personal", id: "seal", color: null, tintable: true };
  const ownSeal = (logo = LOGO, at = { x: 0.9, y: 1.08, scale: 0.05 }) => pictureAt("seal", { src: "data:seal", natural: { w: 200, h: 200 }, name: "Seal", logo }, at);

  it("of mine is given new ones, in a margin and on the photo, where a save draws them from too", async () => {
    for (const put of [() => open().margins({ bottom: 0.4 }).add(ownSeal()), () => open().attach(ownSeal(LOGO, { x: 0.3, y: 0.3 }))]) {
      put();
      makes = [];
      const { steps } = edit;
      choose("seal", RED);
      await settled();
      expect(makes.map(({ of }) => of)).toEqual([expect.objectContaining({ source: "personal", id: "seal", color: RED })]);
      expect(edit.steps).toBe(steps); // as it was until they are there
      const image = imageOf(`red seal ${steps}`, 220, 210);
      makes[0].comes(image);
      await settled();
      expect([pictures.get(image.src), edit.steps - steps]).toEqual([image, 1]);
      const { tint, natural, source } = nodeOf("seal");
      expect([tint, natural, source.key]).toEqual([{ color: RED, own: true }, { w: 220, h: 210 }, "seal"]);
      expect(drawnPath(nodeOf("seal"), edit.blobs)).toBe(image.src);
      expect(colorOf("seal")).toEqual({ chosen: RED, color: RED, keepsOwn: false });
    }
  });

  it("of a camera on the photo is made anew of the camera's", async () => {
    open().attach(ownLogo({ x: 0.3, y: 0.3 }));
    choose("cam", RED);
    expect(makes.map(({ of }) => of)).toEqual([expect.objectContaining({ variant: "wordmark", scope: "brand", color: RED, own: true })]);
    makes[0].comes(imageOf("red canon"));
    await settled();
    expect(nodeOf("cam")).toMatchObject({ tint: { color: RED, own: true }, natural: { w: 480, h: 100 } });
    // And in the one it had, by the same way.
    choose("cam", null);
    expect(makes[1].of.color).toBe("#141414");
    makes[1].comes(imageOf("canon again"));
    await settled();
    expect([nodeOf("cam").tint, drawnPath(nodeOf("cam"), edit.blobs)]).toEqual([{ color: "#141414" }, "data:canon again"]);
  });

  it("has the colour chosen last, whichever comes first, and each logo its own", async () => {
    open().margins({ bottom: 0.4 }).add(ownSeal(), { ...ownSeal(), id: "other", x: 0.1 });
    const { steps } = edit;
    choose("seal", RED);
    choose("other", RED);
    choose("seal", BLUE);
    await settled();
    makes[2].comes(imageOf("blue"));
    makes[0].comes(imageOf("red"));
    makes[1].comes(imageOf("red other"));
    await settled();
    expect([nodeOf("seal").tint.color, nodeOf("other").tint.color, edit.steps - steps]).toEqual([BLUE, RED, 2]);
    expect(drawnPath(nodeOf("seal"), edit.blobs)).toBe("data:blue");
    expect([...pictures.keys()]).toEqual(["data:blue", "data:red other"]);
  });

  it("stays as it is where they can't be made, or it was deleted meanwhile", async () => {
    open().margins({ bottom: 0.4 }).add(ownSeal());
    const { doc } = edit;
    choose("seal", RED);
    await settled();
    makes[0].comes(null); // the logo is gone from my logos
    await settled();
    expect(edit.doc).toBe(doc);
    choose("seal", RED);
    await settled();
    edit.run((now) => deleteNodes(now, ["seal"]));
    const without = edit.doc;
    makes[1].comes(imageOf("red"));
    await settled();
    expect(valueEquals(edit.doc, without)).toBe(true);
    choose("seal", RED); // there is none
    expect(makes).toHaveLength(2);
  });

  it("of many colours has none to choose, but one that was given one keeps it to be seen", () => {
    open().margins({ bottom: 0.4 }).add(ownSeal({ ...LOGO, tintable: false }));
    expect(colorOf("seal")).toBe(null);
    open().margins({ bottom: 0.4 }).add(ownSeal({ ...LOGO, tintable: undefined, color: RED }));
    expect(colorOf("seal")).toEqual({ chosen: null, color: RED, keepsOwn: false });
  });
});
