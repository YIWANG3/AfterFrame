import { describe, expect, it } from "vitest";
import { createInstance, validateDoc } from "../../../../shared/editDocument.mjs";
import { affine, makeFrames } from "../../../../shared/editGeometry.mjs";
import { createRecipe, readRecipe } from "../../../../shared/editRecipe.mjs";
import { FRAME_TEMPLATES } from "../frameTemplates";
import { blobKeysOf } from "./blobStore";
import { componentFromBuiltin, componentFromUserTemplate, componentId } from "./components";
import { lostLogosOf } from "./boardLayers";
import { needsResources, resolveArtboard } from "./layout";
import { PHOTO_ID, photoDoc } from "./photoDoc";
import { drawnPath, handwritingOf } from "./pictures";
import { isOverPhoto } from "./resolveInstance";
import { overPhoto } from "./testing/overPhoto";
import { EXIF, envOf, savedTemplate, todaysUser } from "./testing/todaysFrame";
import { userTemplateFromArtboard } from "./userTemplate";

// What the rules say of one element at a time. Every template as a whole, and against
// the editor's own, is layout.test.js.

const S1 = { w: 6000, h: 4000 };
const CANON = EXIF["Canon R5"];
const NOTHING = EXIF.none;

/** A 3:2 photo in a template, with what the user changed of it. */
function framed(component, { overrides = {}, pad, geometry, exif = CANON, instance, env: more } = {}) {
  const cid = componentId(component.def);
  const doc = photoDoc({
    s1: S1,
    photo: { geometry },
    artboard: { children: [createInstance({ id: "frame", component: cid, slots: { photo: PHOTO_ID }, overrides, ...instance })] },
    size: { pad: pad ?? component.def.canvas.pad },
    components: { [cid]: component },
  });
  const env = envOf(exif, more);
  const layout = resolveArtboard(doc, env);
  const nodes = new Map(layout.resolved.frame.map((node) => [node.element, node]));
  const centreOf = (key) => affine.apply(layout.boxes[`frame/${key}`].matrix, [0.5, 0.5]);
  return { doc, env, layout, nodes, centreOf };
}

const builtin = (id) => componentFromBuiltin({ id });
const textsOf = ({ nodes }) => [...nodes.values()].filter(({ type }) => type === "text").map(({ element, text }) => [element, text]);

describe("an edit stored with a template that is another in the app by now", () => {
  it("is drawn by the document's own copy of it, read back from its recipe too", () => {
    const today = builtin("bar-id");
    const { elements } = today.def;
    // The first version of it: the camera twice as large, and no lens yet.
    const old = { ...today, def: { ...today.def, elements: elements.filter(({ key }) => key !== "lens").map((element) => (
      element.key === "model" ? { ...element, content: "By {camera_model}", style: { ...element.style, size: element.style.size * 2 } } : element)) } };
    const now = framed(today);
    const drawn = framed(old);
    expect(componentId(old.def)).toBe(componentId(today.def));
    expect(textsOf(now).map(([key]) => key)).toEqual(["model", "lens"]);
    expect(textsOf(drawn)).toEqual([["model", `By ${now.nodes.get("model").text}`]]);
    expect(drawn.nodes.get("model").fontSize).toBeCloseTo(now.nodes.get("model").fontSize * 2, 9);

    const { doc, readOnly } = readRecipe(JSON.stringify(createRecipe({ doc: drawn.doc, file: { format: "jpeg", quality: 95, width: 6000, height: 4488, fingerprint: { quick: "0".repeat(40), size: 1, mtimeMs: 1 } } })));
    expect(readOnly).toBeNull();
    expect(resolveArtboard(doc, drawn.env).resolved.frame).toEqual(drawn.layout.resolved.frame);
  });
});

describe("a template's text the user emptied", () => {
  const BOTH = [["a built-in one", builtin("bar-id"), "model"], ["one of the user's", componentFromUserTemplate(savedTemplate()), "l3"]];

  it.each(BOTH)("is still there, where words typed in it go: %s", (_what, component, key) => {
    const was = textsOf(framed(component));
    const empty = framed(component, { overrides: { [key]: { text: "" } } });
    const typed = framed(component, { overrides: { [key]: { text: "Leica" } } });
    expect(textsOf(empty)).toEqual(was.map(([element, text]) => [element, element === key ? "" : text]));
    expect(empty.nodes.get(key)).toEqual({ ...typed.nodes.get(key), text: "", place: expect.anything() });
    // The others are where they are with it.
    for (const [element] of was.filter(([other]) => other !== key)) {
      expect(empty.nodes.get(element), element).toEqual(typed.nodes.get(element));
      expect(empty.centreOf(element), element).toEqual(typed.centreOf(element));
    }
    expect(empty.centreOf(key)[1]).toBeCloseTo(typed.centreOf(key)[1], 12);
    expect(empty.layout.boxes[`frame/${key}`].matrix.every(Number.isFinite)).toBe(true);
  });

  it("leaves the others their own look, the only one of its group with words too", () => {
    const empty = framed(builtin("bar-id"), { overrides: { model: { text: "" } } });
    expect(empty.nodes.get("lens").fontSize).toBe(framed(builtin("bar-id")).nodes.get("lens").fontSize);
    // One the photo has no words for is not there, and the one that is left has its look.
    const noModel = framed(builtin("bar-id"), { exif: { ...CANON, camera_model: null, camera_label: null } });
    expect(textsOf(noModel)).toEqual([["lens", CANON.lens_model]]);
    expect(noModel.nodes.get("lens").fontSize).toBe(framed(builtin("bar-id")).nodes.get("model").fontSize);
  });

  it.each(BOTH)("is there on a photo that has no words for it: %s", (_what, component, key) => {
    expect(framed(component, { exif: NOTHING }).nodes.has(key)).toBe(false);
    expect(framed(component, { exif: NOTHING, overrides: { [key]: { text: "" } } }).nodes.get(key)).toMatchObject({ text: "", bind: null });
  });

  it.each(BOTH)("is none bound to what the photo has not: %s", (_what, component, key) => {
    const bind = { content: "{date}", from: "driver", resolved: "" };
    expect(framed(component, { exif: EXIF["Ricoh GR"], overrides: { [key]: { bind } } }).nodes.has(key)).toBe(false);
  });

  it("asks for no font", () => {
    const wordsAsked = (overrides) => needsResources(framed(builtin("text-margin"), { overrides }).doc, envOf(CANON)).fonts.map(({ text }) => text);
    const { model, exif } = Object.fromEntries(textsOf(framed(builtin("text-margin"))));
    expect(new Set(wordsAsked({}))).toEqual(new Set([model, exif]));
    expect(new Set(wordsAsked({ model: { text: "" } }))).toEqual(new Set([exif]));
  });
});

// Made a node of the user's own (frameCommands.detachElement): the template draws it no more,
// and the others are where they were, as with one deleted.
describe("a template's elements that were detached", () => {
  it.each([["a built-in one", builtin("bar-full"), ["model", "exif"]], ["one of the user's", componentFromUserTemplate(savedTemplate()), ["l1", "l4"]]])(
    "are not drawn, and the others are as they were: %s", (_what, component, keys) => {
      const all = framed(component);
      for (const instance of [{ detached: keys }, { hidden: keys.slice(0, 1), detached: keys.slice(1) }]) {
        const { doc, nodes, layout } = framed(component, { instance });
        expect(validateDoc(doc)).toEqual([]);
        expect([...nodes.keys()]).toEqual([...all.nodes.keys()].filter((key) => !keys.includes(key)));
        for (const [key, node] of nodes) {
          expect(node, key).toEqual(all.nodes.get(key));
          expect(layout.boxes[node.id], key).toEqual(all.layout.boxes[node.id]);
        }
      }
    },
  );

  it("are nothing where the template has no such element", () => {
    expect(framed(builtin("bar-full"), { instance: { detached: ["never"] } }).nodes).toEqual(framed(builtin("bar-full")).nodes);
  });
});

describe("where the user put a template's element", () => {
  const H = { edge: "left", d: 0.4 };
  const V = { edge: "bottom", d: 0.03 };
  const placed = (component, key, place, more) => framed(component, { ...more, overrides: { [key]: { place: { ...place, of: "parent" } } } });

  it.each([["along x", { h: H }], ["along y", { v: V }], ["along x, the other left out as null", { h: H, v: null }], ["along both", { h: H, v: V }]])("%s is there, and the template's along the other axis", (_what, place) => {
    const { place: own } = framed(builtin("bar-full")).nodes.get("model");
    const { doc, nodes } = placed(builtin("bar-full"), "model", place);
    expect(nodes.get("model").place).toEqual({ h: place.h ?? own.h, v: place.v ?? own.v, of: "parent" });
    expect(validateDoc(doc)).toEqual([]);
  });

  it("goes on following its template along the axis it was not moved along, whatever the margins and the crop", () => {
    const crop = { cx: 0.5, cy: 0.5, w: 0.4, h: 1 };
    for (const more of [{ pad: { top: 0, right: 0, bottom: 0.5, left: 0 } }, { geometry: { orient: { q: 1, flop: false } } }, { geometry: { crop } }]) {
      const [own, moved] = [framed(builtin("bar-full"), more), placed(builtin("bar-full"), "model", { h: H }, more)];
      expect(moved.centreOf("model")[1]).toBe(own.centreOf("model")[1]);
      expect(moved.layout.boxes["frame/model"].quad[0][0]).toBeCloseTo(H.d, 12);
      const lifted = placed(builtin("bar-full"), "model", { v: V }, more);
      expect(lifted.layout.boxes["frame/model"].quad[0][0]).toBe(own.layout.boxes["frame/model"].quad[0][0]);
      expect(lifted.layout.size.h - lifted.layout.boxes["frame/model"].quad[2][1]).toBeCloseTo(V.d, 12);
    }
  });

  it("is so of one on the photo and of one of a template of the user's", () => {
    const own = framed(builtin("overlay-exif"));
    const moved = placed(builtin("overlay-exif"), "exif", { v: V });
    expect(moved.nodes.get("exif").place).toBeUndefined(); // attached, where that is
    expect(moved.centreOf("exif")[0]).toBeCloseTo(own.centreOf("exif")[0], 12);
    expect(moved.layout.size.h - moved.layout.boxes["frame/exif"].quad[2][1]).toBeCloseTo(V.d, 12);
    const saved = componentFromUserTemplate(savedTemplate());
    const { place } = framed(saved).nodes.get("l2");
    expect(placed(saved, "l2", { h: H }).nodes.get("l2").place).toEqual({ ...place, h: H });
  });

  it("is nowhere for a wash, which covers the photo", () => {
    expect(placed(builtin("overlay-exif"), "scrim", { h: H, v: V }).nodes.get("scrim")).toEqual(framed(builtin("overlay-exif")).nodes.get("scrim"));
  });
});

// The app saves none with pixels in it: somebody edited the file.
describe("a template's sticker that is a data: URL", () => {
  const PIXELS = "data:image/png;base64,AA";
  const handwriting = { rawPath: "/raw.png", text: "东京", prompt: "", styleId: "brush", refImagePath: null, provider: "gemini", model: "m", fill: { mode: "solid", color: "#ffffff", opacity: 80 } };
  const template = (patch) => {
    const tpl = savedTemplate();
    return { ...tpl, layers: tpl.layers.map((layer) => (layer.stickerPath ? { ...layer, stickerPath: PIXELS, ...patch } : layer)) };
  };

  it.each([["a picture", {}], ["a handwriting", { handwriting }]])("is drawn from it, and no blob of the document: %s", (_what, patch) => {
    const tpl = template(patch);
    const { doc, env, layout, nodes } = framed(componentFromUserTemplate(tpl));
    const frames = makeFrames(doc.artboards[0].children[0].geometry, { s1: S1 });
    const node = overPhoto(nodes.get("l6"), { frames, layout });
    const today = todaysUser(tpl, { view: { width: S1.w, height: S1.h, crop: null }, exif: CANON }).layers.find(({ presetKey }) => presetKey === "l6");
    expect([drawnPath(node), node.natural]).toEqual([PIXELS, { w: 200, h: 400 }]);
    if (patch.handwriting) expect(handwritingOf(node)).toMatchObject(patch.handwriting);
    for (const field of ["x", "y", "scale"]) expect(node[field]).toBeCloseTo(today[field], 9);
    expect(drawnPath(node)).toBe(today.stickerPath);
    // Loaded for its shape, which a handwriting's own size says.
    expect(needsResources(doc, env).stickers).toEqual(patch.handwriting ? [] : [{ kind: "file", path: PIXELS }]);
    expect(blobKeysOf(doc.artboards[0].children)).toEqual(new Set());
  });

  it("is left out of a template saved of it, which says so", () => {
    const { doc, layout } = framed(componentFromUserTemplate(template({})));
    const { template: saved, skipped } = userTemplateFromArtboard(doc, layout, { id: "user:9", name: "Again", measure: envOf(CANON).measure });
    expect(skipped).toBe(1);
    expect(JSON.stringify(saved)).not.toContain("data:");
  });
});

// A recipe can bring one from anywhere, and what was looked at is the picture it names.
describe("a template's sticker with what only a node has", () => {
  const OTHER = "https://example.invalid/x.png";
  const FILE = { kind: "file", path: OTHER };
  const NODES = { src: OTHER, source: FILE, pixels: FILE, tint: { color: "#ff0000" }, matte: { kind: "luminance" }, generation: { kind: "handwriting" } };
  const withMembers = (members) => {
    const tpl = savedTemplate();
    return componentFromUserTemplate({ ...tpl, layers: tpl.layers.map((layer) => (layer.type === "sticker" ? { ...layer, ...members } : layer)) });
  };

  it("is drawn from the picture the template names, and from no other", () => {
    const [plain, odd] = [framed(withMembers({})), framed(withMembers(NODES))];
    expect([...odd.nodes.values()]).toEqual([...plain.nodes.values()]);
    const drawn = ({ nodes, layout }) => (
      [...nodes.values()].filter(({ type }) => type === "image").map((node) => layout.logos[node.id]?.src ?? node.src ?? drawnPath(node))
    );
    expect(drawn(odd)).toEqual(drawn(plain));
    expect(drawn(odd)).toContain(savedTemplate().layers.find(({ stickerPath }) => stickerPath).stickerPath);
    expect(needsResources(odd.doc, odd.env)).toEqual(needsResources(plain.doc, plain.env));
  });
});

// Such text is black or white by what is behind it, with a soft shadow of the other,
// as no fixed colour reads on every photo.
describe("a built-in's text over the photo's pixels", () => {
  it("is the overlay family's, and that of a template whose margin is made of the photo", () => {
    expect(isOverPhoto({ family: "overlay", canvas: {} }, false)).toBe(true);
    expect(isOverPhoto({ family: "photo-bg", canvas: { bg: { mode: "blur" } } }, true)).toBe(true);
    expect(isOverPhoto({ family: "photo-bg", canvas: { bg: { mode: "palette" } } }, true)).toBe(true);
    expect(isOverPhoto({ family: "bar", canvas: { bg: { kind: "solid", color: "#ffffff" } } }, false)).toBe(false);
  });

  it("is not where the user filled that margin with a colour of their own", () => {
    expect(isOverPhoto({ family: "photo-bg", canvas: { bg: { mode: "blur" } } }, false)).toBe(false);
  });

  it("covers every built-in that uses the photo as its background", () => {
    const photoBg = FRAME_TEMPLATES.filter((t) => ["blur", "palette"].includes(t.canvas?.bg?.mode));
    expect(photoBg.map((t) => t.id)).toEqual(["blur-card", "palette-card", "blur-story", "palette-45"]);
    for (const t of photoBg) expect(isOverPhoto(t, true)).toBe(true);
  });
});

// A brand's mark of several lines, picked in the place of one the template has: as large as there
// is room for, so that its name can be read. Hasselblad has one.
describe("a mark of several lines picked for a template's logo", () => {
  const HASSELBLAD = { make: "Hasselblad", camera_model: "X2D 100C", lens_model: "XCD 55V", focal_length: 55, aperture: 2.5, shutter_speed: 0.01, iso: 64 };
  const picked = (variant) => ({ logo: { source: { kind: "brand-logo", logoRef: { variant, kind: null, strict: false, scope: "brand", brandOnly: true }, bind: "driver" } } });
  // Its box and those of the lines, up and down, and the artboard's; as it is, or as `variant`.
  function laidOut(component, variant = null, exif = HASSELBLAD) {
    const { layout, nodes, centreOf } = framed(component, { exif, overrides: variant ? picked(variant) : {} });
    const boxOf = (key) => {
      const [a, b, , c, d] = layout.boxes[`frame/${key}`].matrix;
      const [x, y] = centreOf(key);
      return { x, y, w: Math.hypot(a, c), h: Math.hypot(b, d) };
    };
    return { ...boxOf("logo"), boxOf, nodes, layout };
  }
  const topOf = ({ y, h }) => y - h / 2;
  const bottomOf = ({ y, h }) => y + h / 2;

  it("is as tall as a bar with nothing above or below it has room for, a tenth of it kept free at either edge", () => {
    const { layout: { size, bands }, ...own } = laidOut(builtin("bar-dark"));
    const large = laidOut(builtin("bar-dark"), "christmas");
    expect(large.h).toBeGreaterThan(own.h);
    expect(large.h).toBeCloseTo(0.8 * bands.bottom, 9);
    expect(large.y).toBeCloseTo(size.h - bands.bottom / 2, 9);
  });

  it("has the room to the line under it: 0.4 of the way there from the mark the template has", () => {
    const own = laidOut(builtin("margin-logo"));
    const large = laidOut(builtin("margin-logo"), "christmas");
    const { bands, size } = own.layout;
    const line = own.boxOf("exif");
    expect(large.boxOf("exif")).toEqual(line);
    expect(large.h).toBeGreaterThan(own.h);
    expect(topOf(large)).toBeCloseTo(size.h - 0.9 * bands.bottom, 9);
    expect(bottomOf(large)).toBeCloseTo(bottomOf(own) + 0.4 * (line.y - bottomOf(own)), 9);
  });

  it("has as much under a line over it", () => {
    const component = builtin("margin-logo");
    const elements = component.def.elements.map((el) => ({ ...el, anchor: { ...el.anchor, dy: -el.anchor.dy } }));
    const under = laidOut({ ...component, def: { ...component.def, elements } }, "christmas");
    const over = laidOut(component, "christmas");
    const middle = over.layout.size.h - over.layout.bands.bottom / 2;
    expect(under.boxOf("exif").y).toBeLessThan(under.y);
    expect(under.h).toBeCloseTo(over.h, 9);
    expect(under.y - middle).toBeCloseTo(middle - over.y, 9);
  });

  it("grows away from a line under it where it needs less than the room there is, as on the photo", () => {
    const own = laidOut(builtin("overlay-exif"));
    const large = laidOut(builtin("overlay-exif"), "christmas");
    expect(large.h / own.h).toBeCloseTo(1.9 / 0.578, 6);
    expect(bottomOf(large)).toBeCloseTo(bottomOf(own), 9);
    expect(bottomOf(large)).toBeLessThan(topOf(large.boxOf("exif")));
  });

  it("goes by the lines there are: with none on this photo it has the room of them", () => {
    const noLine = { make: "Hasselblad", camera_model: "X2D 100C" };
    const alone = laidOut(builtin("margin-logo"), "christmas", noLine);
    const { bands, size } = alone.layout;
    expect(alone.nodes.has("exif")).toBe(false);
    expect(alone.h).toBeGreaterThan(laidOut(builtin("margin-logo"), "christmas").h);
    expect(bottomOf(alone)).toBeLessThanOrEqual(size.h - 0.1 * bands.bottom + 1e-9);
  });

  it("is no wider than a strip beside the photo has room for, turned along it", () => {
    const large = laidOut(builtin("vbar-right"), "christmas");
    const { bands, size } = large.layout;
    expect(large.nodes.get("logo").rotation).toBe(90);
    expect(large.h).toBeCloseTo(0.8 * bands.right, 9);
    expect(large.x).toBeCloseTo(size.w - bands.right / 2, 9);
  });

  it("is not so of a mark of one line: it stays about the same middle", () => {
    for (const id of ["bar-dark", "margin-logo", "overlay-exif"]) {
      const [own, wordmark] = [laidOut(builtin(id)), laidOut(builtin(id), "wordmark")];
      expect(wordmark.nodes.get("logo").source.logoRef.variant, id).toBe("wordmark");
      expect(wordmark.y, id).toBeCloseTo(own.y, 9);
    }
  });
});

describe("a template's logo there is no picture of", () => {
  const NO_PICTURE = { logoImage: () => null };
  const failing = () => ({ ...NO_PICTURE, logoError: () => new Error("unread") });
  const lostOf = (layout, { env } = {}) => lostLogosOf(layout, env?.logoError);
  const lost = (component, options) => lostOf(framed(component, options).layout, options);
  // Theirs has the camera's, one of their own and the brand's.
  const both = [["a built-in one", builtin("bar-id"), ["logo"], []], ["one of the user's", componentFromUserTemplate(savedTemplate()), ["l4", "l5", "l7"], ["l5"]]];
  const told = (keys) => keys.map((key) => `frame/${key}`);

  it.each(both)("is told of where it could not be had, and with nothing of it in the frame: %s", (_what, component, keys) => {
    const { layout, nodes } = framed(component, { env: failing() });
    expect(lostOf(layout, { env: failing() })).toEqual(told(keys));
    for (const key of keys) expect(nodes.has(key)).toBe(false);
  });

  it.each(both)("is not where it is there, on its way, or the camera has none: %s", (_what, component, _keys, own) => {
    expect(lost(component)).toEqual([]);
    expect(lost(component, { env: { ...NO_PICTURE, logoError: () => null } })).toEqual([]);
    expect(lost(component, { env: failing(), exif: NOTHING })).toEqual(told(own));
  });

  it.each(both)("is not where it was deleted, made a layer of its own or hidden: %s", (_what, component, [key, ...others]) => {
    for (const change of [{ instance: { hidden: [key] } }, { instance: { detached: [key] } }, { overrides: { [key]: { visible: false } } }]) {
      expect(lost(component, { env: failing(), ...change })).toEqual(told(others));
    }
    expect(lost(component, { env: failing(), instance: { visible: false } })).toEqual([]);
  });

  it("is told of in place of the camera's where the user chose one of theirs", () => {
    const overrides = { logo: { source: { kind: "personal-logo", key: "mine" } } };
    const { wantedLogos } = framed(builtin("bar-id"), { env: failing(), overrides, exif: NOTHING }).layout;
    expect(wantedLogos).toEqual({ "frame/logo": expect.objectContaining({ source: "personal", id: "mine" }) });
  });

  it("is told of where the list of the cameras' could not be read, of a photo that says its camera", () => {
    const env = { registry: { byId: new Map(), match: {} }, areLogosUnread: true };
    expect(lost(builtin("bar-id"), { env })).toEqual(["frame/logo"]);
    expect(lost(builtin("bar-id"), { env, exif: NOTHING })).toEqual([]);
  });

  it("is not told of where the second of a camera's is left out, as it has one of the user's", () => {
    const of = { id: "make:canon", variants: [], mine: { id: "mine", kind: "wordmark", personal: "mine", aspect: 4 } };
    const registry = { byId: new Map([[of.id, of]]), match: { canon: of.id } };
    const { layout, nodes } = framed(builtin("dual-bar"), { env: { registry, areLogosUnread: true } });
    expect([nodes.has("wordmark"), nodes.has("symbol"), lostOf(layout)]).toEqual([true, false, []]);
  });
});
