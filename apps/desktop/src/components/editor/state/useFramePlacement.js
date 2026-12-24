// Putting things INTO the frame from the Frame panel: my logos, the camera's
// logo, photo info / free text, a logo dropped in from Finder, a picture from a
// file, and saving the look as a template. Each is one of the user's own on the
// artboard, pinned to the edges it is nearest (doc/frameCommands.addPlaced), as a step
// of its own. Where it lands comes from logoPlacement (a picture from a file: the
// middle), on the artboard as it is laid out (the margins with the ratio's and a
// camera's body in them, and what is on it); the colour it starts
// with from how light what is behind it is, the photo as it is seen
// (useLayoutEnv's photoLight, read in a worker) or the margin.

import { useRef, useState } from "react";
import api from "../../../api";
import { affine, makeFrames } from "../../../../shared/editGeometry.mjs";
import { createDefaultLayer, createStickerLayer } from "../textState";
import { FRAME_FONTS } from "../frameTemplates";
import { textForFont } from "../render/frameGlyphs";
import { scaledSizes } from "../layerSizeFields";
import { outputGeometry } from "../frameUserTemplates";
import { bandEdge, layerBoxes, placeLogo, placeText } from "../logoPlacement";
import { invalidatePersonalLogos, preparePersonalLogo } from "../render/personalLogos";
import { bgUsesPhoto } from "../render/frameBackdrop";
import { marginLightness } from "../render/sampleBase";
import { photoOf } from "../doc/commands";
import { addPlaced, frameOf, hasCameraLogo } from "../doc/frameCommands";
import { exportScaleOf } from "../doc/layout";
import { placedAt } from "../doc/legacyLayers";
import { isShownIn, leavesOn } from "../doc/nodeTree";
import { until } from "./until";

// A layer's sizes are of 1920 px across the photo it is stored on.
const TEXT_SIZE_BASIS = 1920;
const PALETTE_WAIT_MS = 2000;

const isLogoFileDrag = (event) => [...(event.dataTransfer?.items || [])]
  .some((entry) => entry.kind === "file" && (entry.type === "image/svg+xml" || entry.type === "image/png"));

// What of a margin is outside a camera's body, as an output geometry has its content:
// the band a bar is in is past it.
function insideBands(geom, bands) {
  const top = bands.top * geom.short;
  return { ...geom, top, contentH: geom.outH - top - bands.bottom * geom.short };
}

// The rectangles what is on the artboard covers (logoPlacement.layerBoxes), in output px
// of `geom`: what is on the photo by its layer, the rest by its box as laid out. What is in a
// group covers what it covers by itself, not all of the group's box. A wash is nothing a logo
// would collide with, and what is hidden is not drawn (the layout has a box for it all the
// same). `layers`: the v1 layers, which have nothing hidden.
export function occupiedOn(geom, { doc, layout, layers, measure }) {
  const attached = new Set(leavesOn(doc, "photo").map(({ id }) => id));
  const frame = frameOf(doc);
  const elements = frame?.visible ? layout.resolved[frame.id] ?? [] : [];
  const ids = [
    ...elements.filter(({ type, visible }) => type !== "shape" && visible !== false).map(({ id }) => id),
    ...leavesOn(doc, "board").filter(({ id, type }) => type !== "shape" && isShownIn(doc, id)).map(({ id }) => id),
  ];
  const boxes = ids.flatMap((id) => {
    const box = layout.boxes[id];
    if (!box) return [];
    const { x, y, w, h } = affine.bbox(box.quad);
    return [{ x: x * geom.short, y: y * geom.short, w: w * geom.short, h: h * geom.short }];
  });
  return [...layerBoxes(layers.filter(({ id }) => attached.has(id)), geom, measure), ...boxes];
}

// `photoLight`: useLayoutEnv's, how light the photo as it is seen is, read once it is graded
// by its LUT; `palette`: usePlainLayer's, the colours of a palette background. `whenGraded`:
// useLutTool's. What waits for the LUT does so before it reads the edit, which may change
// meanwhile. `inTurn`: what is placed comes after what
// was asked for before (EditorOverlay's frameTurns): a template still on its way would
// be put on after it. `layoutRef`: useEditDocument's, the artboard as it is laid out;
// `measure`, `pictureSize`: useLayoutEnv's, what a text is measured with there and a
// sticker's picture's size. `s1`: the photo's own pixels, { w, h }, for a picture from a
// file. `command`: a step of the document's (useEditDocument). `onLogoDropped()`: a logo
// that was dropped in is one of mine now and about to be placed; false where the edit can't
// take it yet (a drag of the crop), and it is asked again. Without it, the Frame tool opens.
// `owner`: what tells this opening of a photo from the next (useImageInsert's): a logo is
// placed in the one it was dropped in alone.
export function useFramePlacement({
  transformedPreview, normalizedCrop, photoLight, palette, whenGraded, editorStateRef, editRef, layersRef, layoutRef, measure,
  blobs, pictureSize, s1 = null, stickerImageCache, frameToolRef, command, setSelectedIds, setTool, onLogoDropped = null, pushToast, t,
  inTurn, locked = false, owner = null,
}) {
  const geometryRef = useRef(null);
  geometryRef.current = { transformedPreview, normalizedCrop, palette };
  // A palette background's colours, once they are read (from when the Frame tool is open):
  // waited for a moment, not guessed.
  async function paletteColors(limit = PALETTE_WAIT_MS) {
    const until = performance.now() + limit;
    for (;;) {
      const colors = geometryRef.current.palette?.get() ?? null;
      if (colors || performance.now() > until) return colors;
      await new Promise((resolve) => { setTimeout(resolve, 30); });
    }
  }
  // The artboard as it is laid out now, in px of the turned photo: the output geometry of
  // the crop and the layout's margins (frameUserTemplates.outputGeometry), its bands, and
  // what is on it. Null without a picture.
  function currentGeometry() {
    const { transformedPreview: source, normalizedCrop: crop } = geometryRef.current;
    if (!source) return null;
    const layout = layoutRef.current;
    const fullW = source.width || source.naturalWidth;
    const fullH = source.height || source.naturalHeight;
    const geom = outputGeometry({ fullW, fullH, crop, pad: layout.pad });
    const occupied = occupiedOn(geom, { doc: editRef.current.doc, layout, layers: layersRef.current, measure });
    // How light what is behind a spot is, 0..1: the photo as it is seen there, or the margin
    // (marginLightness). Where that is the photo, or made of it, the photo is read first
    // (in a worker): never by what was read of the edit before. What could not be read is
    // taken as light, as a white board is.
    const bg = editorStateRef.current.canvas?.bg;
    const lightAt = async (spot, onPhoto) => {
      const ofPhoto = onPhoto || bg?.mode === "blur" ? await photoLight(geom) : null;
      const photoAt = (where) => ofPhoto?.(where) ?? 1;
      if (onPhoto) return photoAt(spot);
      const colors = bg?.mode === "palette" ? await paletteColors() : null;
      return marginLightness({ geom, layout: geom, bg, palette: () => colors, photoLight: photoAt }, spot);
    };
    // A bar is in what of a margin is outside a camera's body; with none, things go on the photo.
    const around = bandEdge(layout.bands) ? insideBands(geom, layout.bands) : geom;
    return { geom, around, bands: layout.bands, size: layout.size, occupied, lightAt };
  }

  // What is put in the frame: one of the user's own, made as a layer of the frame (its sizes
  // of the turned photo's width), where `spot` is (px of `g.geom`), pinned to the edges it
  // is nearest. A step of its own, and what is selected.
  function put(layer, { cx, cy }, g) {
    const { fullW, short } = g.geom;
    const sized = { ...layer, ...scaledSizes(layer, fullW / short) };
    const node = placedAt(sized, { x: cx / short, y: cy / short }, g.size, { measure, blobs, pictureSize });
    command((doc) => addPlaced(doc, node.type === "text" ? { ...node, autoColor: true } : node));
    setSelectedIds(new Set([node.id]));
  }

  // Where a logo goes (placeLogo), with the geometry it was worked out in; null
  // without a picture.
  function spotForLogo(aspect) {
    const g = currentGeometry();
    if (!g) return null;
    return { g, spot: placeLogo({ geom: g.around, pad: g.bands, aspect, occupied: g.occupied }) };
  }
  // The same, and whether what is behind it there is dark; null when dropped, too.
  // Only where that is the photo, or made of it, is there a LUT to wait for.
  async function spotForTintedLogo(aspect, dropped) {
    let placed = spotForLogo(aspect);
    if (placed && (placed.spot.region === "photo" || bgUsesPhoto(editorStateRef.current.canvas?.bg))) {
      await whenGraded();
      placed = dropped() ? null : spotForLogo(aspect);
    }
    if (!placed) return null;
    const { g, spot } = placed;
    const light = await g.lightAt(spot, spot.region === "photo");
    return dropped() ? null : { ...placed, dark: light < 0.55 };
  }

  // A picture's layer at a spot, its width the spot's.
  const logoLayer = (img, sourceLabel, spot, g, more) => createStickerLayer(
    { stickerPath: img.src, naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight, sourceLabel },
    { scale: spot.width / g.geom.fullW, ...more },
  );

  // "My logo" into the frame. Where and at what size come from logoPlacement
  // (a bar's right end, or beside what is already there; the photo's corner
  // with no bar); a recolourable logo goes black on a light background and
  // white on a dark one; the others keep their colours.
  async function addPersonalLogo(logo, dropped) {
    if (!logo) return;
    const aspect = logo.width / Math.max(1, logo.height);
    const placed = logo.tintable ? await spotForTintedLogo(aspect, dropped) : spotForLogo(aspect);
    if (!placed) return;
    const color = logo.tintable ? (placed.dark ? "#ffffff" : "#141414") : null;
    const img = await preparePersonalLogo(logo, color);
    if (dropped()) return;
    stickerImageCache.set(img.src, img);
    put(logoLayer(img, logo.name, placed.spot, placed.g, { logoRef: { source: "personal", id: logo.id, color } }), placed.spot, placed.g);
  }
  const placePersonalLogo = (logo) => inTurn((dropped) => addPersonalLogo(logo, dropped));

  // One of the camera's logos into the frame: from the brand row (`level`
  // "brand": Sony's "symbol" α or its "wordmark", or the brand's logo of mine)
  // or the model row (its own logo), placed like my logos and coloured for
  // what is behind it. It follows the photo's camera, and the logo chosen for it.
  async function addCameraLogo({ level = "brand", variant } = {}, dropped) {
    const tool = frameToolRef.current;
    if (!tool?.cameraLogo) return;
    const ref = { variant: variant || "wordmark", kind: null, strict: false, color: "#141414", ...(level === "brand" ? { scope: "brand" } : {}) };
    const probe = await tool.brandLogoFor(ref);
    if (!probe) return;
    const placed = await spotForTintedLogo(probe.naturalWidth / Math.max(1, probe.naturalHeight), dropped);
    if (!placed) return;
    if (placed.dark) ref.color = "#ffffff";
    const img = (await tool.brandLogoFor(ref)) || probe;
    const sourceLabel = await tool.cameraLogoLabel(level);
    if (dropped()) return;
    stickerImageCache.set(img.src, img);
    put(logoLayer(img, sourceLabel, placed.spot, placed.g, { logoRef: ref }), placed.spot, placed.g);
  }
  const placeCameraLogo = (mark) => inTurn((dropped) => addCameraLogo(mark, dropped));

  // Give the camera's brand, or just its model, one of my logos (null: take
  // that choice back). No step: the camera's logos on the artboard are laid out with
  // the logo chosen, each keeping its edge and its weight (doc/layout.js). A frame
  // that has none, whether or not the camera has a picture for it now, gets the new
  // logo placed.
  async function chooseCameraLogo(logo, scope) {
    const tool = frameToolRef.current;
    if (!tool) return;
    const logoId = logo?.id || null;
    const chosen = tool.setCameraLogo(logoId, scope);
    await inTurn(async (dropped) => {
      await chosen;
      if (!logoId || dropped() || hasCameraLogo(editRef.current.doc)) return;
      await addCameraLogo({ level: scope === "model" ? "model" : "brand" }, dropped);
    });
  }

  // Photo info or free text into the frame: a bar's left end (then its
  // centre, its right end), dark on a light background and light on a dark
  // one; with no bar, the photo's bottom-left corner. Gives whether there was
  // anything to add (a photo without a lens has no lens line).
  const addFrameText = ({ text: asGiven, tokenSource = null, secondary = false }) => inTurn(async (dropped) => {
    const g = currentGeometry();
    if (!g || !asGiven) return false;
    const family = FRAME_FONTS.grotesk;
    // A camera name's α in a font without one: its own a (frameGlyphs).
    const text = textForFont(asGiven, family);
    const widthAt = (fontPx) => measure(text, { fontPx, weight: 400, family });
    const spot = placeText({ geom: g.around, pad: g.bands, widthAt, scale: secondary ? 0.75 : 1, occupied: g.occupied });
    const onPhoto = spot.region === "photo";
    const under = { cx: spot.cx, cy: spot.cy, width: widthAt(spot.fontPx), height: spot.fontPx * 1.2 };
    const light = await g.lightAt(under, onPhoto);
    if (dropped()) return false;
    put(createDefaultLayer({
      text, ...(tokenSource ? { tokenSource } : {}),
      fontFamily: family, fontWeight: 400, fontSize: (spot.fontPx * TEXT_SIZE_BASIS) / g.geom.fullW,
      fillColor: light < 0.55 ? "#f4f4f4" : "#1a1a1a",
      shadow: onPhoto, shadowColor: light < 0.55 ? "#000000" : "#ffffff",
    }), spot, g);
    return true;
  });

  // A picture from a file, decoded: in the middle of the artboard, as large as fits half its
  // width and half its height, and never larger than its own pixels are in the file that is
  // saved. By the document and its layout alone, which have a crop that was landed in this
  // very event: in units of the photo's short side as cropped (a short side of 1). The layer
  // has the path it was chosen by, whatever the picture's URL is.
  function putPicture({ path, img, name }) {
    const { doc } = editRef.current;
    const layout = layoutRef.current;
    const { w, h } = layout.size;
    const { s2, s3 } = makeFrames(photoOf(doc).geometry, { s1 });
    const fullW = s2.w / Math.min(s3.w, s3.h);
    const { naturalWidth, naturalHeight } = img;
    const width = Math.min(w / 2, (h / 2) * (naturalWidth / naturalHeight), naturalWidth / exportScaleOf(doc, layout, s1));
    const layer = createStickerLayer({ stickerPath: path, naturalWidth, naturalHeight, sourceLabel: name }, { scale: width / fullW });
    put(layer, { cx: w / 2, cy: h / 2 }, { geom: { fullW, short: 1 }, size: layout.size });
  }

  // An SVG or PNG dragged in from Finder becomes one of my logos, placed at once. Not
  // while the layers are `locked` (Split, D3; no picture to place it on): the drag is not
  // taken, so App's own handler has the pointer say nothing can be dropped, and the tool stays.
  const [logoDropActive, setLogoDropActive] = useState(false);
  const canImportLogo = api.has("importPersonalLogo") && !locked;
  // By the time it is one of mine the edit may be elsewhere than when it was dropped: in
  // Split, or another photo's, it stays in the library. (Its turn is taken only then: that is
  // not dropped with the photo that was left.)
  const nowRef = useRef(null);
  nowRef.current = { locked, takesLogo: onLogoDropped ?? (() => { setTool("frame"); return true; }) };
  // The same photo opened again is another opening.
  const openingRef = useRef({ owner });
  if (openingRef.current.owner !== owner) openingRef.current = { owner };
  const placeDroppedLogo = (logo, opening) => inTurn(async (dropped) => {
    const isLeft = () => dropped() || nowRef.current.locked || openingRef.current !== opening;
    await until(() => isLeft() || nowRef.current.takesLogo());
    if (!isLeft()) await addPersonalLogo(logo, dropped);
  });
  async function handleLogoDrop(event) {
    setLogoDropActive(false);
    const files = [...(event.dataTransfer?.files || [])].filter((file) => /\.(svg|png)$/i.test(file.name));
    if (!canImportLogo || !files.length) return;
    event.preventDefault();
    const opening = openingRef.current;
    for (const file of files) {
      const filePath = api.getPathForFile(file) || file.path;
      if (!filePath) continue;
      const res = await api.importPersonalLogo(filePath);
      if (res?.error) {
        pushToast?.({
          title: t(`border.logoErrors.${res.error}`, { message: res.message || "", defaultValue: t("border.logoErrors.failed", { message: res.error }) }),
          tone: "error", ttl: 6000,
        });
        continue;
      }
      if (!res?.logo) continue;
      invalidatePersonalLogos();
      await placeDroppedLogo(res.logo, opening);
      pushToast?.({ title: t("border.logoImported"), message: res.logo.name, ttl: 3000 });
    }
  }
  function handleLogoDragOver(event) {
    if (!canImportLogo || !isLogoFileDrag(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    if (!logoDropActive) setLogoDropActive(true);
  }
  function handleLogoDragLeave(event) {
    if (!event.currentTarget.contains(event.relatedTarget)) setLogoDropActive(false);
  }

  // "Save as template": the frame as it is seen (its margins, background, ratio and
  // camera, and everything on the artboard in the colours it is drawn in) becomes one of
  // the user's frame templates. What is attached to the photo stays with the photo, and the
  // notice says so: a layer is attached by having been dragged onto it.
  async function saveFrameTemplate(name) {
    try {
      const res = await frameToolRef.current?.saveTemplate?.(name, { doc: editRef.current.doc, layout: layoutRef.current, measure });
      if (!res) return;
      const leftOut = [
        res.skipped && t("border.templateSkipped", { count: res.skipped }),
        res.leftOnPhoto && t("border.templateOnPhoto", { count: res.leftOnPhoto }),
      ].filter(Boolean);
      pushToast?.({
        title: t("border.templateSaved"),
        message: leftOut.length ? leftOut.join(" · ") : name,
        ttl: leftOut.length ? 7000 : 4000,
      });
    } catch (error) {
      pushToast?.({ title: t("border.templateFailed"), message: String(error?.message || error), tone: "error", ttl: 7000 });
    }
  }

  return {
    placePersonalLogo, placeCameraLogo, chooseCameraLogo, addFrameText, putPicture, saveFrameTemplate,
    logoDropActive, handleLogoDrop, handleLogoDragOver, handleLogoDragLeave,
  };
}
