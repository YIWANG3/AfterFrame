// Frame-preset state for the editor's Text tool (the unified canvas model —
// docs/unified-canvas-plan.md). Keeps per-template preview thumbs, and turns a
// template into editable LAYERS + canvas margins via generatePresetLayers. What
// they are made with (the EXIF, the profile, the logo registry …) is read by
// useFrameResources. The old baked-frame pipeline (FrameStage / FramePanel) is
// gone; rendering and export go through TextCanvas + saveImage.

import { useEffect, useMemo, useRef, useState } from "react";
import { FRAME_TEMPLATES } from "../frameTemplates";
import { builtInBrandMarks, builtInModelMarks, cameraNamesFor, modelKeyFor, normalizeMake } from "../render/frameLogos";
import { labelledExif, prepareLogoNeed, setBrandLogo } from "../render/brandLogos";
import { renderFrame, collectLogoNeeds, geometry, buildFrameLayers, drawFrameBase, onPhotoPixels } from "../render/frameRender";
import { effectiveCanvasPad, getContentDims, resolveCanvasPad } from "../imageMath";
import { measureTextWidthDOM } from "../textState";
import {
  USER_TEMPLATE_PREFIX, isUserTemplate, layersFromTemplate, logoElementOf, outputGeometry,
  renderUserTemplate, resolveSource, templateFromLayers,
} from "../frameUserTemplates";
import { builtinCanvas, builtinPresetLayers, userPresetLayers } from "./presetLayers";
import { localFileUrl } from "../../../utils/format";
import { nextTask } from "../../../utils/nextTask";
import { inMemoryCopy } from "../render/inMemoryCopy";
import { releaseCanvasImage } from "../render/canvasHelpers";
import { ensurePersonalLogos, isPersonalLogoRef, personalLogoKey } from "../render/personalLogos";
import { prepareMockup } from "../render/mockupRender";
import { mockupMatchFor, pickMockupId } from "../mockups";
import { placeOnPhoto } from "./placeOnPhoto";
import { cameraLabel, choicesOf, ensureFrameFontsLoaded } from "./useFrameResources";

// Presets always generate at neutral knob settings (the old FramePanel's
// text/margin/logo-color knobs retired with the baked pipeline).
const ADJUST = { text: 1, margin: 1 };

// The thumbnails' photo: the content, a few times smaller than it is.
const THUMB_WIDTH = 260;
function thumbPhoto(content) {
  const canvas = document.createElement("canvas");
  canvas.width = THUMB_WIDTH;
  canvas.height = Math.max(1, Math.round((content.height * THUMB_WIDTH) / content.width));
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(content, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// `plain` is the content as it is seen (usePlainPreview): what a template frames, and
// what its text is coloured by. `whenGraded` waits until that is under the LUT chosen
// (useLutTool). `resources` is useFrameResources's.
export function useFrameTool({ active, transformedPreview, normalizedCrop, freeAngle = 0, plain, whenGraded, resources }) {
  const { layoutKey, ready: plainReady, layoutPlain } = plain;
  const { exif, exifKey, profile, userTemplates, logos, loadLogos, loadUserData } = resources;

  const [thumbs, setThumbs] = useState(new Map()); // templateId -> dataURL
  const [cellAspect, setCellAspect] = useState(0.8); // uniform thumb cell w/h, adapts to the photo
  const logoCacheRef = useRef(new Map());
  const thumbsKeyRef = useRef(null);

  // Library stickers a user template carries, loaded by path for the thumbnails.
  const stickerCacheRef = useRef(new Map());
  async function loadTemplateStickers(tpl) {
    for (const layer of tpl.layers || []) {
      const src = layer.type === "sticker" && !layer.logoRef ? layer.stickerPath : null;
      if (!src || stickerCacheRef.current.has(src)) continue;
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.src = localFileUrl(src);
      try { await img.decode(); } catch { continue; }
      stickerCacheRef.current.set(src, img);
    }
  }

  // A user template asks for brand logos by logoRef: the same needs as a
  // built-in template made of just those logo elements. The user's own logos
  // (source: "personal") come from ensurePersonalLogos instead.
  const userLogoTemplate = (tpl) => ({
    elements: (tpl.layers || []).filter((l) => l.logoRef && !isPersonalLogoRef(l.logoRef)).map((l) => logoElementOf(l.logoRef)),
  });
  const personalLogosOf = (tpl) => ensurePersonalLogos((tpl.layers || []).map((l) => l.logoRef));
  function logoFor(lg, ref, personal) {
    if (isPersonalLogoRef(ref)) return personal?.get(personalLogoKey(ref)) || null;
    const need = collectLogoNeeds({ elements: [logoElementOf(ref)] }, exif, lg.registry, { outH: 1600 })[0];
    return need ? logoCacheRef.current.get(need.key) || null : null;
  }

  async function ensureLogos(lg, tpl, geomH, override) {
    for (const n of collectLogoNeeds(tpl, exif, lg.registry, { outH: geomH }, override)) {
      if (logoCacheRef.current.has(n.key)) continue;
      const img = await prepareLogoNeed(n, lg.svgs);
      if (img) logoCacheRef.current.set(n.key, img);
    }
  }

  const brandLabel = (lg, level) => cameraLabel(exif, lg, level);

  // ── This photo's camera logos ───────────────────────────────────────────
  // The camera's brand and model (as the app names them), the built-in marks
  // of each, and which of my logos the brand and the model were given: the
  // Frame tool's camera logo rows.
  const cameraLogo = useMemo(() => {
    if (!logos) return null;
    const names = cameraNamesFor(exif, logos.base, logos.namer);
    if (!names) return null;
    const builtIn = logos.base.byId.get(names.brandKey) || null;
    const brand = logos.registry.byId.get(names.brandKey);
    const model = String(exif.camera_model || "").trim();
    const toMarks = (variants) => variants.flatMap((variant) => {
      const svg = logos.svgs[variant.file];
      // One colour is tinted by frames, unlike Leica's red dot or a two-colour lockup.
      return svg ? [{
        id: variant.id,
        src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
        tintable: !variant.colorLocked && !variant.tintableColors?.length,
      }] : [];
    });
    return {
      ...names, model,
      // Mine, for the whole brand / for this model (its own or one named the
      // same: a drone's other lens). A deleted logo is no choice.
      brandChoice: brand?.mine?.personal || null,
      modelChoice: (model && brand?.mineModels?.find((v) => v.model === normalizeMake(model))?.personal) || null,
      brandMarks: toMarks(builtInBrandMarks(builtIn)),
      modelMarks: toMarks(builtInModelMarks(builtIn, model)),
    };
  }, [logos, exifKey]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The image a brand logoRef shows on this photo now (its mark, or the logo
   *  chosen for the brand); null when the camera has none. */
  async function brandLogoFor(ref) {
    const lg = await loadLogos();
    const need = collectLogoNeeds({ elements: [logoElementOf(ref)] }, exif, lg.registry, { outH: 1600 })[0];
    if (!need) return null;
    if (!logoCacheRef.current.has(need.key)) {
      const img = await prepareLogoNeed(need, lg.svgs);
      if (img) logoCacheRef.current.set(need.key, img);
    }
    return logoCacheRef.current.get(need.key) || null;
  }

  /** The layer-list name of this camera's logo as it stands now (`level`
   *  "brand": of the brand's, whatever the model has). */
  async function cameraLogoLabel(level) {
    return brandLabel(await loadLogos(), level);
  }

  /** Give this camera's brand ("brand") or its model ("model") one of my
   *  logos, or (null) take that choice back; resolves once the registry has
   *  been read again. Models named the same are one camera with one choice,
   *  kept on this model (the registry lends it to the others). */
  async function setCameraLogo(logoId, scope = "brand") {
    if (!cameraLogo) return;
    if (scope !== "model") await setBrandLogo(cameraLogo.brandKey, logoId);
    else if (cameraLogo.modelKey) {
      const { brandKey, model, modelKey } = cameraLogo;
      const chosen = logos?.brandLogos || {};
      for (const other of logos?.namer.sameCamera(brandKey, model) || []) {
        const key = modelKeyFor(brandKey, other);
        if (key !== modelKey && chosen[key]) await setBrandLogo(key, null);
      }
      await setBrandLogo(modelKey, logoId);
    }
    await loadLogos();
  }

  // Small framed previews of every template, so the panel shows what each looks
  // like (logo included) instead of a bare name list. Cached by content: a
  // tool re-entry with the same photo, edit and EXIF reuses the existing map.
  // Not while the LUT chosen is being graded: they'd be of the photo without it,
  // and made again in a moment.
  useEffect(() => {
    if (!active || !plainReady || !logos) return;
    const key = `${layoutKey}|${exifKey}`;
    const prev = thumbsKeyRef.current;
    if (prev && prev.key === key && prev.logos === logos
      && prev.userTemplates === userTemplates && prev.profile === profile) return;
    let alive = true;
    // Debounce: an undo or redo, or the LUT, can change the photo again at once;
    // without this a full-size cut + per-template renderFrame + JPEG encode
    // ran on each change. Coalesce to the last settled one (review F9).
    const timer = setTimeout(() => {
    (async () => {
      await ensureFrameFontsLoaded(); // measure against Outfit, not a fallback
      if (!alive) return;
      const content = layoutPlain(transformedPreview, normalizedCrop, freeAngle);
      const scaled = thumbPhoto(content);
      releaseCanvasImage(content);
      // Every thumbnail is read back, and one drawn on the GPU waits for it
      // here, on the main thread, each time: on a slow GPU (the macOS CI
      // machine's) for up to a minute, in which nothing else ran, a save
      // included. So they are drawn in memory, from a small photo that is
      // itself read from the GPU in a worker, and between two templates
      // whatever is waiting gets to run.
      const small = await inMemoryCopy(scaled);
      if (!alive) return;
      const next = new Map();
      let repAspect = small.width / small.height;
      for (const tpl of FRAME_TEMPLATES) {
        await nextTask();
        if (!alive) return;
        await ensureLogos(logos, tpl, small.height);
        const ready = await prepareMockup(tpl, labelledExif(exif, logos), small.width, small.height);
        if (!alive) return;
        const framed = renderFrame({ photo: small, exif: labelledExif(exif, logos), profile, template: ready, registry: logos.registry, logoImages: logoCacheRef.current, inMemory: true });
        // Size uniform cells to the first (dominant "bar") template's actual
        // output, so cells adapt to the photo orientation and waste little space.
        if (tpl.id === FRAME_TEMPLATES[0].id) repAspect = framed.width / framed.height;
        next.set(tpl.id, framed.toDataURL("image/jpeg", 0.82));
      }
      for (const tpl of userTemplates) {
        await nextTask();
        if (!alive) return;
        await ensureLogos(logos, userLogoTemplate(tpl), small.height);
        await loadTemplateStickers(tpl);
        const personal = await personalLogosOf(tpl);
        const ready = await prepareMockup(tpl, labelledExif(exif, logos), small.width, small.height);
        if (!alive) return;
        const framed = renderUserTemplate({
          photo: small, template: ready, exif: labelledExif(exif, logos), profile, measure: measureTextWidthDOM,
          logoFor: (ref) => logoFor(logos, ref, personal), stickerImages: stickerCacheRef.current, inMemory: true,
        });
        next.set(tpl.id, framed.toDataURL("image/jpeg", 0.82));
      }
      if (alive) {
        thumbsKeyRef.current = { key, logos, userTemplates, profile };
        setThumbs(next);
        setCellAspect(repAspect);
      }
    })();
    }, 200);
    return () => { alive = false; clearTimeout(timer); };
  }, [active, plainReady, layoutKey, logos, exifKey, userTemplates, profile]); // eslint-disable-line react-hooks/exhaustive-deps

  // A frame preset becomes editable LAYERS + canvas margins/background/scrim.
  // Everything is computed on the CROPPED photo, matching the composed output
  // basis (content + margins) that TextCanvas positions against and saveImage
  // renders.
  async function generatePresetLayers(asGiven) {
    if (!transformedPreview) return null;
    let lg = await loadLogos(); // waits out the registry IPC — no dropped logos
    const { profile: currentProfile } = await loadUserData();
    // Choices changed unannounced since the registry was read (a settings
    // import): read it again before a template picks this camera's logo.
    if (choicesOf(currentProfile) !== choicesOf(lg)) lg = await loadLogos({ fresh: true });
    await ensureFrameFontsLoaded(); // box.cx is measured below — needs Outfit, not a fallback
    const size = getContentDims(transformedPreview, normalizedCrop);
    // A camera mockup: the photo's own camera (or the one asked for), its
    // picture loaded for the preview.
    const tpl = await prepareMockup(asGiven, labelledExif(exif, lg), size.width, size.height);
    const presetId = tpl.id;
    if (isUserTemplate(tpl)) {
      return { ...placeLayers({ ...(await userTemplateLayers(tpl, lg, size, currentProfile)), presetId }), presetId };
    }
    await ensureLogos(lg, tpl, size.height || 1200);
    const g = geometry(size, tpl, ADJUST);
    const isOverlay = onPhotoPixels(tpl);

    // Presets with text over photo pixels pick its color by the luminance
    // behind it — draw the composed background (bg + photo + scrim) once so
    // buildFrameLayers can sample it, restoring the baked pipeline's adaptive
    // contrast. The photo as it is seen, under its LUT: waited for last, so
    // that nothing changes between its being cut and its being sampled.
    let sampleCtx = null;
    if (isOverlay) {
      await whenGraded();
      const base = layoutPlain(transformedPreview, normalizedCrop, freeAngle);
      const sample = document.createElement("canvas");
      sample.width = g.outW;
      sample.height = g.outH;
      sampleCtx = sample.getContext("2d", { willReadFrequently: true });
      drawFrameBase(sampleCtx, tpl, base, g);
      releaseCanvasImage(base);
    }

    const built = buildFrameLayers(sampleCtx, {
      template: tpl, exif: labelledExif(exif, lg), profile: currentProfile, geom: g, adjust: ADJUST, factor: g.wref / g.outW,
      registry: lg.registry, logoImages: logoCacheRef.current,
      logoColor: null, isOverlay,
    });
    const { layers, stickerImages } = builtinPresetLayers({
      built, tpl, g, measure: measureTextWidthDOM, images: logoCacheRef.current, label: brandLabel(lg),
    });
    const canvas = builtinCanvas(tpl, g, Math.min(size.width, size.height));
    return { ...placeLayers({ ...canvas, stickerImages, layers, presetId }), presetId };
  }

  // A user template's layers on this photo, as generatePresetLayers returns
  // them before placing: margins, background, and layers in the output basis.
  async function userTemplateLayers(tpl, lg, size, currentProfile) {
    await ensureLogos(lg, userLogoTemplate(tpl), size.height || 1200);
    const personal = await personalLogosOf(tpl);
    const pad = { top: 0, right: 0, bottom: 0, left: 0, ...(tpl.canvas?.pad || {}) };
    const bg = tpl.canvas?.bg || { color: "#ffffff" };
    // A template saved before ratios and photo corners existed has neither
    // key: undefined leaves the editor's own settings alone.
    const aspect = tpl.canvas && "aspect" in tpl.canvas ? tpl.canvas.aspect ?? null : undefined;
    const photo = tpl.canvas && "photo" in tpl.canvas ? tpl.canvas.photo ?? null : undefined;
    const mockup = tpl.canvas?.mockup ? { ...tpl.canvas.mockup } : null;
    const layoutPad = resolveCanvasPad({ pad, aspect, mockup }, size.width, size.height);
    const stickerImages = new Map();
    const geom = outputGeometry({ fullW: size.width, fullH: size.height, pad: layoutPad });
    const layers = userPresetLayers(layersFromTemplate(tpl, {
      geom, exif: labelledExif(exif, lg), profile: currentProfile, measure: measureTextWidthDOM,
      logoFor: (ref) => {
        const img = logoFor(lg, ref, personal);
        if (img?.src) stickerImages.set(img.src, img);
        return img;
      },
    }), { label: brandLabel(lg) });
    return { pad, layoutPad, bg, aspect, photo, scrim: null, mockup, stickerImages, layers };
  }

  // Generated layers → STORED layers, plus the canvas treatment. `layoutPad`
  // is the margin the layers were laid out in when a ratio widened it.
  // `presetId`: the template, kept on each layer so the frame can be laid out
  // again when the canvas changes shape (EditorOverlay.relayoutCanvas).
  function placeLayers({ pad, layoutPad, bg, aspect, photo, scrim, mockup = null, stickerImages, layers, presetId = null }) {
    // Layers are STORED in full-photo coords; the elements above were computed on
    // the cropped base plus the margins (placeOnPhoto).
    const placed = placeOnPhoto(layers, transformedPreview, normalizedCrop, layoutPad || pad);
    return {
      pad, bg, aspect, photo, scrim, mockup, stickerImages,
      layers: placed.map((l) => (presetId ? { ...l, presetId } : l)),
    };
  }

  // The photo's camera has no mockup picture (a phone, a maker not here, no
  // EXIF): the Frame panel says so. { camera: its name or null } or null.
  const mockupMissing = useMemo(() => {
    const labelled = labelledExif(exif, logos);
    if (mockupMatchFor(labelled) !== "none") return null;
    return { camera: labelled.camera_label || labelled.camera_model || null };
  }, [exifKey, logos]); // eslint-disable-line react-hooks/exhaustive-deps

  // The user's own templates first, then the built-ins.
  const templates = useMemo(() => [...userTemplates, ...FRAME_TEMPLATES], [userTemplates]);

  const persistTemplates = resources.saveUserTemplates;
  // The editor's current look as a new template. `layers` are the STORED
  // layers; pad/bg the canvas. Returns how many layers could not be kept.
  async function saveTemplate(name, { layers, pad, bg, aspect = null, photo = null, mockup = null }) {
    if (!transformedPreview) return null;
    // Layers are pinned to the edges of the canvas as laid out (a ratio
    // widens the margins, a camera's body too); the template keeps the user's
    // margins, ratio and camera.
    const geom = outputGeometry({
      fullW: transformedPreview.width || transformedPreview.naturalWidth,
      fullH: transformedPreview.height || transformedPreview.naturalHeight,
      crop: normalizedCrop, pad: effectiveCanvasPad({ pad, aspect, mockup }, transformedPreview, normalizedCrop),
    });
    // The photo's own camera is saved as "auto", so the template gives each
    // photo its own camera; a camera picked by hand stays that camera.
    const own = mockup && pickMockupId(labelledExif(exif, logos), { portrait: geom.contentH > geom.contentW * 1.02 });
    const savedMockup = mockup ? { ...mockup, id: mockup.id === own ? "auto" : mockup.id } : null;
    const id = `${USER_TEMPLATE_PREFIX}${crypto.randomUUID()}`;
    const { template, skipped } = templateFromLayers({ id, name, layers, geom, pad, bg, aspect, photo, mockup: savedMockup, measure: measureTextWidthDOM });
    await persistTemplates([template, ...userTemplates]);
    return { template, skipped };
  }
  // The id never changes: an agent holding it keeps working after a rename.
  const renameTemplate = (id, name) => persistTemplates(userTemplates.map((t) => (t.id === id ? { ...t, name } : t)));
  const duplicateTemplate = (id, name) => {
    const source = userTemplates.find((t) => t.id === id);
    if (!source) return null;
    const copy = { ...JSON.parse(JSON.stringify(source)), id: `${USER_TEMPLATE_PREFIX}${crypto.randomUUID()}`, name };
    const at = userTemplates.indexOf(source) + 1;
    return persistTemplates([...userTemplates.slice(0, at), copy, ...userTemplates.slice(at)]);
  };
  const deleteTemplate = (id) => persistTemplates(userTemplates.filter((t) => t.id !== id));

  return {
    templates,
    thumbs, cellAspect,
    generatePresetLayers,
    saveTemplate, renameTemplate, duplicateTemplate, deleteTemplate,
    // A token source ({camera_model}, an EXIF row, {author}) for this photo.
    resolveSource: (source) => resolveSource(source, labelledExif(exif, logos), profile),
    logosReady: !!logos,
    cameraLogo, brandLogoFor, cameraLogoLabel, setCameraLogo,
    mockupMissing,
    // Which of my logos cameras use ({ brand or brand#model: logo id }).
    brandLogos: logos?.brandLogos || null,
  };
}
