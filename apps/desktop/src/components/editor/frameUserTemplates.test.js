import { describe, expect, it } from "vitest";
import { layersFromTemplate } from "./doc/testing/layersFromTemplate";
import { dropEditedSources, outputGeometry, templateFromLayers, tokenSourceOf } from "./frameUserTemplates";

// Monospace stand-in for the DOM measure: half an em per character.
const measure = (text, { fontPx }) => String(text).length * fontPx * 0.5;
const PAD = { top: 0, right: 0, bottom: 0.12, left: 0 };
const exif = { camera_model: "Canon EOS R5", lens_model: "RF 24-70mm", aperture: 8, shutter_speed: 0.004, iso: 100 };

// A bottom bar on a 3000×2000 photo, as the editor stores it (full-photo
// fractions, sizes against the photo width): the model at the bar's left, the
// logo at its right, a typed caption centred on the photo.
const landscape = outputGeometry({ fullW: 3000, fullH: 2000, pad: PAD });
function storedLayer(outX, outY, rest) {
  return { ...rest, x: (outX - landscape.left) / 3000, y: (outY - landscape.top) / 2000 };
}
const model = storedLayer(0, 0, {
  id: "t1", type: "text", text: "Canon EOS R5", tokenSource: { content: "{camera_model}" },
  fontFamily: "Outfit", fontWeight: 400, fontSize: 64, shadowBlur: 0, shadowX: 0, shadowY: 0, strokeWidth: 0, rotation: 0, fromPreset: true,
});
const fontPx = (64 * 3000) / 1920; // 100 px
const modelW = measure("Canon EOS R5", { fontPx });
Object.assign(model, { x: (150 + modelW / 2) / 3000, y: (2000 + 120) / 2000 }); // left edge 150px (0.075 short edges) into the bar
const logo = { id: "s1", type: "sticker", logoRef: { variant: "symbol" }, stickerPath: "data:image/png;base64,AAAA", naturalWidth: 200, naturalHeight: 100,
  scale: 0.04, rotation: 0, fromPreset: true, x: (3000 - 150 - 60) / 3000, y: 2120 / 2000 };
const caption = { id: "t2", type: "text", text: "Tokyo", fontFamily: "Outfit", fontWeight: 400, fontSize: 96, rotation: 0, x: 0.5, y: 0.5 };
const handwriting = { id: "s2", type: "sticker", stickerPath: "data:image/png;base64,BBBB", naturalWidth: 10, naturalHeight: 10, scale: 0.1, x: 0.2, y: 0.2 };

function save(layers = [model, logo, caption]) {
  return templateFromLayers({ id: "user:1", name: "Bar", layers, geom: landscape, pad: PAD, bg: { color: "#ffffff" }, measure });
}
const logoFor = () => ({ src: "data:logo-for-this-camera", naturalWidth: 300, naturalHeight: 100 });

describe("user frame templates", () => {
  it("keeps a photo-made background, the canvas ratio and the photo's corners", () => {
    const bg = { mode: "blur", blur: 40 };
    const { template } = templateFromLayers({
      id: "user:2", name: "Story", layers: [caption], geom: landscape, pad: PAD, bg,
      aspect: "9:16", photo: { radius: 20, shadow: 50 }, measure,
    });
    expect(template.canvas).toEqual({
      pad: PAD, bg, aspect: "9:16", photo: { radius: 20, shadow: 50 },
    });
    expect(template.canvas.bg).not.toBe(bg);
  });

  it("keeps the photo's inner border, in a list of its own", () => {
    const photo = { innerBorderWidth: 20, innerBorderColor: "#f5d45b", innerBorderSides: ["bottom"] };
    const { template } = templateFromLayers({ id: "user:3", name: "Line", layers: [caption], geom: landscape, pad: PAD, bg: null, photo, measure });
    expect(template.canvas.photo).toEqual(photo);
    expect(template.canvas.photo.innerBorderSides).not.toBe(photo.innerBorderSides);
  });

  it("saves no ratio and no photo style as nulls", () => {
    const { template } = save();
    expect(template.canvas.aspect).toBeNull();
    expect(template.canvas.photo).toBeNull();
  });

  it("keeps the margins, pins each layer to its nearest edge, and stores no logo pixels", () => {
    const { template, skipped } = save([model, logo, caption, handwriting]);
    expect(skipped).toBe(1); // the handwriting sticker is only a data: URL
    expect(template.canvas.pad).toEqual(PAD);
    const [text, mark, centred] = template.layers;
    expect(text.pin.h).toEqual({ edge: "left", d: expect.closeTo(0.075, 6) });
    expect(text.pin.v.edge).toBe("bottom");
    expect(text.tokenSource).toEqual({ content: "{camera_model}" });
    expect(mark.pin.h.edge).toBe("right");
    expect(mark.stickerPath).toBeUndefined();
    expect(centred.pin.h).toEqual({ edge: "center", d: 0 });
    expect(JSON.stringify(template)).not.toContain("data:");
  });

  it("has a picture by its path where that is the library's, and none that is from anywhere else", () => {
    const cat = `/stickers/${"c".repeat(40)}.png`;
    const made = (stickerPath, stickers) => {
      const { template, skipped } = templateFromLayers({
        id: "user:1", name: "Bar", layers: [{ ...handwriting, stickerPath }], geom: landscape, pad: PAD, bg: null, measure, stickers,
      });
      return [template.layers.map((layer) => layer.stickerPath), skipped];
    };
    const library = [{ id: "c".repeat(40), path: cat }];
    expect(made(cat, library)).toEqual([[cat], 0]);
    expect(made("/Users/me/Paris.jpg", library)).toEqual([[], 1]);
    expect(made("blob:https://app/1", library)).toEqual([[], 1]);
    expect(made(cat, [])).toEqual([[], 1]); // deleted from it since
  });

  // Of an edit that was opened: its pictures are the recipe's, in edit-assets.
  it("has the library's sticker for a recipe's picture of the same bytes, and none for one it has not", () => {
    const [cat, ink, me] = ["c", "d", "e"].map((c) => c.repeat(40));
    const kept = (sha) => `/library/edit-assets/${sha.slice(0, 2)}/${sha}.png`;
    const sticker = { ...handwriting, id: "s3", stickerPath: kept(cat) };
    const mine = { ...logo, id: "s4", stickerPath: kept(me), logoRef: { source: "personal", id: "me", color: "#fff", asset: { kind: "asset", sha1: me, ext: "png", path: kept(me) }, tintable: true } };
    const made = (layers, stickers) => templateFromLayers({ id: "user:1", name: "Bar", layers, geom: landscape, pad: PAD, bg: null, measure, stickers });
    const library = [{ id: "f".repeat(40), path: "/stickers/other.png" }, { id: cat, path: `/stickers/${cat}.png` }];
    const { template, skipped } = made([sticker, { ...sticker, stickerPath: kept(ink) }, mine], library);
    expect(skipped).toBe(1);
    expect(template).toEqual(made([{ ...sticker, stickerPath: library[1].path }, { ...mine, logoRef: { source: "personal", id: "me", color: "#fff" } }], library).template);
    expect(JSON.stringify(template)).not.toContain("edit-assets");
    expect(made([sticker], []).skipped).toBe(1);
  });

  it("puts the layers back where they were on the photo it was saved from", () => {
    const layers = layersFromTemplate(save().template, { geom: landscape, exif, profile: {}, measure, logoFor: () => ({ src: "x", naturalWidth: 200, naturalHeight: 100 }) });
    const expected = [model, logo, caption].map((l) => ({
      x: (l.x * 3000 + landscape.left) / landscape.outW, y: (l.y * 2000 + landscape.top) / landscape.outH,
    }));
    layers.forEach((layer, i) => {
      expect(layer.x).toBeCloseTo(expected[i].x, 6);
      expect(layer.y).toBeCloseTo(expected[i].y, 6);
    });
    // Sizes come back against the output width.
    expect(layers[0].fontSize).toBeCloseTo((fontPx * 1920) / landscape.outW, 6);
  });

  it("on a portrait photo the bar keeps its proportions and each edge its distance", () => {
    const portrait = outputGeometry({ fullW: 2000, fullH: 3000, pad: PAD });
    const other = { ...exif, camera_model: "Canon EOS R6 Mark II" };
    const [text, mark] = layersFromTemplate(save().template, { geom: portrait, exif: other, profile: {}, measure, logoFor });
    // Re-resolved for this camera, and its LEFT edge (not its centre) stays put.
    expect(text.text).toBe("Canon EOS R6 Mark II");
    const px = (text.fontSize * portrait.outW) / 1920;
    expect(px).toBeCloseTo(100, 6); // same short edge (2000), same size
    expect(text.x * portrait.outW - measure(text.text, { fontPx: px }) / 2).toBeCloseTo(150, 6);
    // Same distance above the bottom of the (same-height) bar.
    expect(portrait.outH - text.y * portrait.outH).toBeCloseTo(landscape.outH - model.y * 2000, 6);
    // The logo is this camera's, its height kept, its right edge 150px in.
    expect(mark.stickerPath).toBe("data:logo-for-this-camera");
    const widthPx = mark.scale * portrait.outW;
    expect(widthPx / 3).toBeCloseTo((0.04 * 3000) / 2, 6); // height unchanged: 60px
    expect(portrait.outW - (mark.x * portrait.outW + widthPx / 2)).toBeCloseTo(150, 6);
  });

  it("leaves out a token or a logo the new photo has nothing for", () => {
    const layers = layersFromTemplate(save().template, { geom: landscape, exif: {}, profile: {}, measure, logoFor: () => null });
    expect(layers.map((l) => l.text ?? l.type)).toEqual(["Tokyo"]);
  });

  it("a layer carries its place in the template, whatever else the photo leaves out", () => {
    const wash = { id: "o1", type: "overlay", mode: "solid", color: "#000000", opacity: 30, fromPreset: true };
    const { template } = save([wash, model, logo, caption]);
    const keys = (more) => layersFromTemplate(template, { geom: landscape, exif, profile: {}, measure, logoFor, ...more })
      .map((l) => [l.presetKey, l.text ?? l.type]);
    expect(keys()).toEqual([["l0", "overlay"], ["l1", "Canon EOS R5"], ["l2", "sticker"], ["l3", "Tokyo"]]);
    expect(keys({ logoFor: () => null })).toEqual([["l0", "overlay"], ["l1", "Canon EOS R5"], ["l3", "Tokyo"]]);
    expect(keys({ exif: {} })).toEqual([["l0", "overlay"], ["l2", "sticker"], ["l3", "Tokyo"]]);
  });

  it("stores nothing of the template its layers came from", () => {
    const from = { presetId: "bar-id", fromPreset: true };
    const wash = { id: "o1", type: "overlay", mode: "solid", color: "#000000", opacity: 30, ...from, presetKey: "scrim" };
    const keyed = [wash, { ...model, ...from, presetKey: "model" }, { ...logo, ...from, presetKey: "logo" }, caption];
    const { template } = save(keyed);
    expect(JSON.stringify(template)).not.toMatch(/presetKey|presetId|fromPreset/);
    // The file is the one it was before layers were keyed.
    expect(template).toEqual(save(keyed.map(({ presetKey: _key, ...l }) => l)).template);
    // One that has them all the same (edited by hand) is keyed by its place.
    const odd = { ...template, layers: template.layers.map((l) => ({ ...l, presetKey: "scrim" })) };
    expect(layersFromTemplate(odd, { geom: landscape, exif, profile: {}, measure, logoFor }).map((l) => l.presetKey)).toEqual(["l0", "l1", "l2", "l3"]);
  });

  it("an EXIF row and {author} resolve from the photo and the profile", () => {
    expect(tokenSourceOf({ type: "exif", fields: ["aperture", "iso"], labeled: false })).toEqual({ exif: { fields: ["aperture", "iso"], labeled: false } });
    expect(tokenSourceOf({ type: "text", content: "Shanghai" })).toBeNull();
    const { template } = save([{ ...caption, text: "", tokenSource: { content: "© {author}" } }]);
    const [signed] = layersFromTemplate(template, { geom: landscape, exif, profile: { author: "Yi" }, measure, logoFor });
    expect(signed.text).toBe("© Yi");
  });

  // A glow and a sticker's shadow are sizes too, kept in the photo's short
  // edges like the font size and the sticker's height.
  describe("glow and shadow", () => {
    const PADDED = { top: 0.1, right: 0.2, bottom: 0.3, left: 0.2 };
    const here = outputGeometry({ fullW: 3000, fullH: 2000, pad: PADDED });
    const there = outputGeometry({ fullW: 1200, fullH: 1600, pad: PADDED });
    const glowing = { ...caption, glow: true, glowBlur: 48, shadowX: 1, shadowY: 4, shadowBlur: 8, strokeWidth: 2 };
    const sticker = {
      id: "s3", type: "sticker", stickerPath: "/stickers/a.png", naturalWidth: 200, naturalHeight: 100, scale: 0.1,
      shadow: true, shadowX: 2, shadowY: 16, shadowBlur: 20, glow: true, glowBlur: 30, rotation: 0, x: 0.5, y: 0.5,
    };
    const saveHere = (layers) => templateFromLayers({
      id: "user:4", name: "Glow", layers, geom: here, pad: PADDED, bg: null, measure, stickers: [{ id: "a", path: sticker.stickerPath }],
    }).template;
    const place = (template, geom) => layersFromTemplate(template, { geom, exif: {}, profile: {}, measure, logoFor: () => null });
    const px = (value, geom) => (value * geom.outW) / 1920;

    it("come back as they were on the photo the template was saved from", () => {
      const [text, mark] = place(saveHere([glowing, sticker]), here);
      for (const field of ["fontSize", "strokeWidth", "shadowX", "shadowY", "shadowBlur", "glowBlur"]) {
        expect(px(text[field], here), field).toBeCloseTo((glowing[field] * 3000) / 1920, 6);
      }
      for (const field of ["shadowX", "shadowY", "shadowBlur", "glowBlur"]) {
        expect(px(mark[field], here), field).toBeCloseTo((sticker[field] * 3000) / 1920, 6);
      }
    });

    it("scale with the photo: 1200 px across its short side, 0.6 of 2000", () => {
      const [text, mark] = place(saveHere([glowing, sticker]), there);
      expect(px(text.glowBlur, there)).toBeCloseTo(0.6 * (48 * 3000) / 1920, 6);
      expect(text.glowBlur / text.fontSize).toBeCloseTo(48 / 96, 9);
      const heightPx = (mark.scale * there.outW) / 2;
      expect(heightPx).toBeCloseTo(0.6 * 150, 6);
      for (const field of ["shadowX", "shadowY", "shadowBlur", "glowBlur"]) {
        expect(px(mark[field], there) / heightPx, field).toBeCloseTo(((sticker[field] * 3000) / 1920) / 150, 9);
      }
    });

    it("are saved in the style as well, where an older version of the app reads them", () => {
      const [text, mark] = saveHere([glowing, sticker]).layers;
      expect(text).toMatchObject({ fontSize: 96, glowBlur: 48, sizeS: { glowBlur: expect.closeTo((48 * 3000) / 1920 / 2000, 9) } });
      expect(mark).toMatchObject({ shadowY: 16, shadowBlur: 20, glowBlur: 30, sizeS: { shadowY: expect.closeTo((16 * 3000) / 1920 / 2000, 9) } });
      expect(mark.sizeS).not.toHaveProperty("fontSize");
    });

    it("of a template saved before this stay what they were drawn with", () => {
      // As 0.5.29 wrote them: no glow in a text's sizeS, its other sizes in
      // there alone; no sizeS on a sticker.
      const { fontSize: _f, strokeWidth: _w, shadowX: _x, shadowY: _y, shadowBlur: _b, sizeS, ...style } = saveHere([glowing]).layers[0];
      const { glowBlur: _g, ...oldSizes } = sizeS;
      const { sizeS: _s, ...oldSticker } = saveHere([sticker]).layers[0];
      for (const geom of [here, there]) {
        const [text, mark] = place({ layers: [{ ...style, sizeS: oldSizes }, oldSticker] }, geom);
        expect(text.glowBlur).toBe(48);
        expect(px(text.fontSize, geom) / geom.short).toBeCloseTo((96 * 3000) / 1920 / 2000, 9);
        expect(text.shadowBlur / text.fontSize).toBeCloseTo(8 / 96, 9);
        expect(mark).toMatchObject({ shadowX: 2, shadowY: 16, shadowBlur: 20, glowBlur: 30 });
      }
      // A size it has nowhere is none, as it was.
      const [bare] = place({ layers: [{ ...style, sizeS: { fontSize: 0.05 } }] }, here);
      expect(bare).toMatchObject({ shadowX: 0, shadowY: 0, shadowBlur: 0, strokeWidth: 0, glowBlur: 48 });
    });
  });

  it("retyping a token's text drops its source; other edits keep it", () => {
    const moved = dropEditedSources([{ ...model, x: 0.3 }], [model]);
    expect(moved[0].tokenSource).toEqual({ content: "{camera_model}" });
    const retyped = dropEditedSources([{ ...model, text: "My camera" }], [model]);
    expect(retyped[0].tokenSource).toBeUndefined();
    const same = [model];
    expect(dropEditedSources(same, [model])).toBe(same);
  });
});
