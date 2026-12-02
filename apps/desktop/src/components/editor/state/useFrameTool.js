// Frame-preset state for the editor's Text tool (the unified canvas model —
// docs/unified-canvas-plan.md). Loads the logo registry, keeps per-template
// preview thumbs, and turns a template into editable LAYERS + canvas margins
// via generatePresetLayers. The old baked-frame pipeline (FrameStage /
// FramePanel) is gone; rendering and export go through TextCanvas + saveImage.

import api from "../../../api";
import { useEffect, useMemo, useRef, useState } from "react";
import { FRAME_TEMPLATES, FRAME_FONTS } from "../frameTemplates";
import { brandIdForExif, builtInBrandMarks, builtInModelMarks, cameraNamesFor, mineFor, modelKeyFor, normalizeMake } from "../render/frameLogos";
import { labelledExif, loadLogoRegistry, prepareLogoNeed, setBrandLogo, subscribeBrandLogos } from "../render/brandLogos";
import { renderFrame, collectLogoNeeds, geometry, buildFrameLayers, drawFrameBase, onPhotoPixels } from "../render/frameRender";
import { effectiveCanvasPad, layersFromDisplay, resolveCanvasPad } from "../imageMath";
import { createDefaultLayer, createOverlayLayer, createStickerLayer, measureTextWidthDOM } from "../textState";
import {
  USER_TEMPLATE_PREFIX, isUserTemplate, layersFromTemplate, logoElementOf, logoRefOf, outputGeometry,
  renderUserTemplate, resolveSource, templateFromLayers, tokenSourceOf,
} from "../frameUserTemplates";
import { localFileUrl } from "../../../utils/format";
import { nextTask } from "../../../utils/nextTask";
import { IN_MEMORY } from "../render/canvasHelpers";
import { ensurePersonalLogos, isPersonalLogoRef, personalLogoKey } from "../render/personalLogos";
import { prepareMockup } from "../render/mockupRender";
import { mockupMatchFor, pickMockupId } from "../mockups";
import { scaledSizes } from "../layerSizeFields";

// The choices a registry was read with (or a profile holds): logos per brand
// and model, and the user's camera names.
const choicesOf = (p) => JSON.stringify([p?.brandLogos || {}, p?.cameraNames || {}]);

// Presets always generate at neutral knob settings (the old FramePanel's
// text/margin/logo-color knobs retired with the baked pipeline).
const ADJUST = { text: 1, margin: 1 };

// Canvas measureText silently substitutes a system fallback until the bundled
// @font-face (Outfit, font-display: swap) has actually loaded. buildFrameLayers
// measures each text line to place its VISUAL CENTER (box.cx), and the editor
// centers left/right-anchored preset text at that center — so a wrong-width
// measure shifts a line by an amount PROPORTIONAL to its width, i.e. a wider
// line (the EXIF row) drifts further right than a narrower one (the model row),
// breaking their shared left edge. The baked preview pins the left edge instead,
// so it stays correct — which is why the mismatch only shows in the editor.
// Force the frame fonts to load before measuring (frame-lab awaits
// document.fonts.ready for the same reason). Memoized: fonts load once.
let _frameFontsReady = null;
function ensureFrameFontsLoaded() {
  if (_frameFontsReady) return _frameFontsReady;
  const fonts = typeof document !== "undefined" ? document.fonts : null;
  if (!fonts?.load) return (_frameFontsReady = Promise.resolve());
  const jobs = [];
  for (const family of new Set(Object.values(FRAME_FONTS))) {
    for (const weight of [300, 400, 500, 600, 700]) {
      try { jobs.push(fonts.load(`${weight} 16px "${family}"`)); } catch { /* unknown family — skip */ }
    }
  }
  // allSettled: a single weight/family that fails to load must not skip the
  // document.fonts.ready wait for the ones that do.
  _frameFontsReady = Promise.allSettled(jobs).then(() => fonts.ready).catch(() => {});
  return _frameFontsReady;
}

// EXIF lives in nested image_metadata / raw_metadata (same shape the Inspector
// reads), NOT flat fields. Prefer RAW metadata when it carries the capture.
export function exifFromItem(src) {
  const imageMeta = src?.image_metadata || {};
  const rawMeta = src?.raw_metadata || {};
  const exp = rawMeta.capture_time ? rawMeta : imageMeta;
  const camera_model = rawMeta.camera_model || imageMeta.camera_model || "";
  return {
    camera_model,
    lens_model: rawMeta.lens_model || imageMeta.lens_model || "",
    // Real EXIF Make ("Hasselblad"), separate from Model ("CFV 100C/907X") —
    // brand auto-match needs this (some models omit the brand name).
    make: rawMeta.camera_make || imageMeta.camera_make || camera_model,
    focal_length: exp.focal_length,
    aperture: exp.aperture,
    shutter_speed: exp.shutter_speed,
    iso: exp.iso,
    capture_time: exp.capture_time,
  };
}

// Crop (fractions) + rotate/flip are already baked into `transformedPreview`;
// this slices out the cropped region as the base photo the frame wraps — the
// SAME content basis the composed preview (getOutputView) and the save path
// use, so preset pad/layer fractions line up with both.
function buildBaseCanvas(transformedPreview, crop) {
  const fullW = transformedPreview.width || transformedPreview.naturalWidth;
  const fullH = transformedPreview.height || transformedPreview.naturalHeight;
  const r = crop
    ? {
        x: Math.round(crop.x * fullW), y: Math.round(crop.y * fullH),
        w: Math.max(1, Math.round(crop.width * fullW)), h: Math.max(1, Math.round(crop.height * fullH)),
      }
    : { x: 0, y: 0, w: fullW, h: fullH };
  const c = document.createElement("canvas");
  c.width = r.w; c.height = r.h;
  c.getContext("2d").drawImage(transformedPreview, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
  return c;
}

export function useFrameTool({ active, item, transformedPreview, normalizedCrop }) {
  // Start from the browse item, then upgrade to full detail (complete EXIF) —
  // once per asset, not per tool activation.
  const [exif, setExif] = useState(() => exifFromItem(item));
  useEffect(() => { setExif(exifFromItem(item)); }, [item]);
  useEffect(() => {
    if (!item?.asset_id) return;
    let alive = true;
    (async () => {
      const detail = await api.getAssetDetailById(item.asset_id);
      if (alive && detail) setExif(exifFromItem(detail));
    })();
    return () => { alive = false; };
  }, [item?.asset_id]);

  const [logos, setLogos] = useState(null); // loadLogoRegistry(): { base, registry, svgs, brandLogos }
  const [thumbs, setThumbs] = useState(new Map()); // templateId -> dataURL
  const [cellAspect, setCellAspect] = useState(0.8); // uniform thumb cell w/h, adapts to the photo
  const logosPromiseRef = useRef(null);
  const logoCacheRef = useRef(new Map());
  const thumbsKeyRef = useRef(null);

  // Quantize the crop so sub-pixel zoom/pan jitter (ULP drift on every wheel
  // tick) doesn't invalidate the thumbnail cache and trigger a full-res rebuild
  // (review F9). Only a meaningful crop change (~1e-4) rotates the key.
  const cropKey = normalizedCrop
    ? [normalizedCrop.x, normalizedCrop.y, normalizedCrop.width, normalizedCrop.height]
        .map((v) => v.toFixed(4)).join(",")
    : "full";
  const exifKey = JSON.stringify(exif);

  // The watermark profile ({author}) and the user's own templates. Read on
  // every activation (Settings may have changed the name since); the promise
  // lets generatePresetLayers wait for the first read.
  const [profile, setProfile] = useState({});
  const [userTemplates, setUserTemplates] = useState([]);
  const userDataRef = useRef(null);
  function loadUserData() {
    if (!userDataRef.current) {
      userDataRef.current = (async () => {
        const [nextProfile, templates] = await Promise.all([
          api.getWatermarkProfile?.().catch(() => null),
          api.listFrameTemplates?.().catch(() => null),
        ]);
        setProfile(nextProfile || {});
        setUserTemplates(Array.isArray(templates) ? templates : []);
        return { profile: nextProfile || {} };
      })();
    }
    return userDataRef.current;
  }
  // Read again on each visit to the tool and each photo opened: the editor
  // can stay in the Frame tool from one photo to the next. A read is dropped
  // when the tool is put down, so a preset applied the moment it is picked
  // up again, before this effect has run, reads the profile anew instead of
  // the last visit's (a camera renamed since went unseen).
  useEffect(() => {
    if (!active) return undefined;
    userDataRef.current = null;
    loadUserData();
    return () => { userDataRef.current = null; };
  }, [active, item?.asset_id]);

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

  // Load the logo registry once; generatePresetLayers awaits this same promise
  // so a preset clicked before the IPC resolves still gets its logo layers.
  // The registry carries the user's choice of logo for each camera brand.
  function loadLogos() {
    if (!logosPromiseRef.current) {
      const read = loadLogoRegistry().then((next) => {
        // A read overtaken by a newer one (a choice saved meanwhile) is dropped.
        if (logosPromiseRef.current === read) setLogos(next);
        return next;
      });
      logosPromiseRef.current = read;
    }
    return logosPromiseRef.current;
  }
  useEffect(() => { if (active) loadLogos(); }, [active]);
  // A brand given another logo (here or in Settings), or my logos changed:
  // read the registry again, if it was read (thumbnails redraw with it).
  function reloadLogos() {
    if (!logosPromiseRef.current) return;
    logosPromiseRef.current = null;
    loadLogos();
  }
  useEffect(() => subscribeBrandLogos(reloadLogos), []); // eslint-disable-line react-hooks/exhaustive-deps
  // The profile is read again on each visit to the tool: choices changed
  // where nothing announced them (a settings import) are picked up then.
  useEffect(() => {
    if (!logos || !profile) return;
    if (choicesOf(profile) !== choicesOf(logos)) reloadLogos();
  }, [profile]); // eslint-disable-line react-hooks/exhaustive-deps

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

  // A camera logo layer's name in the layer list: the logo it shows, which is
  // the brand ("Canon") or the name of my logo the brand was given.
  // `level` "brand": a brand mark placed from the brand row (not the model's).
  function brandLabel(lg, level) {
    const id = brandIdForExif(exif, lg.registry);
    const brand = id ? lg.registry.byId.get(id) : null;
    const names = cameraNamesFor(exif, lg.base, lg.namer);
    if (level === "brand") return brand?.mine?.name || names?.brandName || undefined;
    return mineFor(brand, exif.camera_model)?.name || names?.brandName || undefined;
  }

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
  // like (logo included) instead of a bare name list. Cached by content — a
  // tool re-entry with the same photo/crop/EXIF reuses the existing map.
  useEffect(() => {
    if (!active || !transformedPreview || !logos) return;
    const key = `${cropKey}|${exifKey}`;
    const prev = thumbsKeyRef.current;
    if (prev && prev.tp === transformedPreview && prev.key === key && prev.logos === logos
      && prev.userTemplates === userTemplates && prev.profile === profile) return;
    let alive = true;
    // Debounce: during a wheel pan/zoom the crop changes every tick; without
    // this the full-res buildBaseCanvas + per-template renderFrame + JPEG encode
    // ran on each one. Coalesce to the last settled crop (review F9).
    const timer = setTimeout(() => {
    (async () => {
      await ensureFrameFontsLoaded(); // measure against Outfit, not a fallback
      if (!alive) return;
      const base = buildBaseCanvas(transformedPreview, normalizedCrop);
      const tw = 260;
      const th = Math.max(1, Math.round((base.height * tw) / base.width));
      const scaled = document.createElement("canvas");
      scaled.width = tw;
      scaled.height = th;
      scaled.getContext("2d").drawImage(base, 0, 0, tw, th);
      // Every thumbnail is read back, and one drawn on the GPU waits for it
      // here, on the main thread, each time. On a slow GPU (the macOS CI
      // machine's) those waits added up to a minute in which nothing else ran,
      // a save included. So only the small photo is read from the GPU, once;
      // the rest is drawn in memory, and between two templates whatever is
      // waiting gets to run.
      const small = document.createElement("canvas");
      small.width = tw;
      small.height = th;
      small.getContext("2d", IN_MEMORY).drawImage(scaled, 0, 0);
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
        thumbsKeyRef.current = { tp: transformedPreview, key, logos, userTemplates, profile };
        setThumbs(next);
        setCellAspect(repAspect);
      }
    })();
    }, 200);
    return () => { alive = false; clearTimeout(timer); };
  }, [active, transformedPreview, logos, cropKey, exifKey, userTemplates, profile]); // eslint-disable-line react-hooks/exhaustive-deps

  // A frame preset becomes editable LAYERS + canvas margins/background/scrim.
  // Everything is computed on the CROPPED base, matching the composed output
  // basis (content + margins) that TextCanvas positions against and saveImage
  // renders.
  async function generatePresetLayers(asGiven) {
    if (!transformedPreview) return null;
    let lg = await loadLogos(); // waits out the registry IPC — no dropped logos
    const { profile: currentProfile } = await loadUserData();
    // Choices changed unannounced since the registry was read (a settings
    // import): read it again before a template picks this camera's logo.
    if (choicesOf(currentProfile) !== choicesOf(lg)) {
      logosPromiseRef.current = null;
      lg = await loadLogos();
    }
    await ensureFrameFontsLoaded(); // box.cx is measured below — needs Outfit, not a fallback
    const base = buildBaseCanvas(transformedPreview, normalizedCrop);
    // A camera mockup: the photo's own camera (or the one asked for), its
    // picture loaded for the preview.
    const tpl = await prepareMockup(asGiven, labelledExif(exif, lg), base.width, base.height);
    if (isUserTemplate(tpl)) return placeLayers({ ...(await userTemplateLayers(tpl, lg, base, currentProfile)), presetId: tpl.id });
    await ensureLogos(lg, tpl, base.height || 1200);
    const g = geometry(base, tpl, ADJUST);
    const isOverlay = onPhotoPixels(tpl);

    // Presets with text over photo pixels pick its color by the luminance
    // behind it — draw the composed background (bg + photo + scrim) once so
    // buildFrameLayers can sample it, restoring the baked pipeline's adaptive
    // contrast.
    let sampleCtx = null;
    if (isOverlay) {
      const sample = document.createElement("canvas");
      sample.width = g.outW;
      sample.height = g.outH;
      sampleCtx = sample.getContext("2d", { willReadFrequently: true });
      drawFrameBase(sampleCtx, tpl, base, g);
    }

    const built = buildFrameLayers(sampleCtx, {
      template: tpl, exif: labelledExif(exif, lg), profile: currentProfile, geom: g, adjust: ADJUST, factor: g.wref / g.outW,
      registry: lg.registry, logoImages: logoCacheRef.current,
      logoColor: null, isOverlay,
    });
    // Convert layout-ref-based template pad → the editor's short-edge basis so
    // the same pixel margin lands whatever the editor uses (g.wref is the
    // renderer's layout reference; see frameRender.layoutRef).
    const tp = tpl.canvas?.pad || {};
    const short = Math.min(base.width, base.height);
    const k = g.wref / short;
    const pad = {
      top: (tp.top || 0) * k, right: (tp.right || 0) * k,
      bottom: (tp.bottom || 0) * k, left: (tp.left || 0) * k,
    };
    // The margins the layers were laid out in: the template's own, widened
    // when it has a canvas ratio.
    const layoutPad = {
      top: g.padPx.top / short, right: g.padPx.right / short,
      bottom: g.padPx.bottom / short, left: g.padPx.left / short,
    };
    // A flat colour, or one of the editor's own backgrounds (the photo's
    // colours, the photo blurred) as the editor stores it.
    const bg = tpl.canvas?.bg?.mode ? { ...tpl.canvas.bg } : { color: tpl.canvas?.bg?.color || "#ffffff" };
    // Most built-ins say nothing about the ratio or the photo's corners and
    // shadow (undefined: the editor keeps its own); a few set them.
    const aspect = tpl.canvas && "aspect" in tpl.canvas ? tpl.canvas.aspect ?? null : undefined;
    const photo = tpl.canvas && "photo" in tpl.canvas ? (tpl.canvas.photo ? { ...tpl.canvas.photo } : null) : undefined;
    const scrim = tpl.canvas?.scrim ? { ...tpl.canvas.scrim } : null;
    // A preset with no camera takes the camera away.
    const mockup = tpl.canvas?.mockup ? { ...tpl.canvas.mockup } : null;
    // Convert generated elements to real editable layers. TextCanvas centers
    // layers at x/y (ignores align), so anchor everything at the element's
    // VISUAL center (box.cx/cy). Logos become sticker layers whose stickerPath
    // is the tinted logo's data URL (prepareLogo returns an Image already backed
    // by a data URL) so they load in TextCanvas + the save path.
    const stickerImages = new Map();
    const layers = built.map((l) => {
      const { ei, box, ...rest } = l;
      const cx = box?.cx ?? l.x;
      const cy = box?.cy ?? l.y;
      if (l.type === "text") {
        // box.cx was derived from a canvas measureText width. In the editor the
        // text is a DOM element, and canvas vs DOM widths can differ (e.g. a web
        // font that canvas measures as a fallback) —
        // which shifts a left/right-anchored line by an amount proportional to
        // its width, breaking the shared edge (the wider EXIF row drifts more
        // than the model row). Re-derive the visual center from a DOM measure,
        // which is by construction identical to how the line is rendered. The
        // true edge anchor is recovered as `cx − dir·box.w/2` (both terms share
        // the same measurement, so its error cancels); center-anchored text is
        // width-independent and left as-is.
        const dir = l.align === "left" ? 1 : l.align === "right" ? -1 : 0;
        let x = cx;
        if (dir !== 0 && box) {
          const anchorX = cx - dir * (box.w / 2);
          const fontPxRender = ((l.fontSize || 0) * g.outW) / 1920; // px basis box.w was measured at
          const domWFrac = measureTextWidthDOM(l.text, {
            fontPx: fontPxRender, weight: l.fontWeight, italic: l.italic, family: l.fontFamily, tracking: l.tracking,
          }) / g.outW;
          x = anchorX + dir * (domWFrac / 2);
        }
        // Where the words came from ({camera_model}, an EXIF row), so "save as
        // template" can resolve them again for another photo.
        const tokenSource = tokenSourceOf(tpl.elements[l.ei]);
        return { ...createDefaultLayer({}), ...rest, x, y: cy, align: "center", fromPreset: true, ...(tokenSource ? { tokenSource } : {}) };
      }
      if (l.type === "sticker") {
        const img = logoCacheRef.current.get(l.stickerPath);
        if (!img?.src) return null;
        stickerImages.set(img.src, img);
        return createStickerLayer(
          { stickerPath: img.src, naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight, sourceLabel: brandLabel(lg) },
          {
            x: cx, y: cy, scale: l.scale, rotation: l.rotation ?? 0, opacity: l.opacity ?? 100, fromPreset: true,
            // Which mark this is, not its pixels: a saved template finds the
            // matching logo for the next photo's camera.
            logoRef: logoRefOf(tpl.elements[l.ei]),
          },
        );
      }
      return null;
    }).filter(Boolean);
    return placeLayers({ pad, layoutPad, bg, aspect, photo, scrim, mockup, stickerImages, layers, presetId: tpl.id });
  }

  // A user template's layers on this photo, as generatePresetLayers returns
  // them before placing: margins, background, and layers in the output basis.
  async function userTemplateLayers(tpl, lg, base, currentProfile) {
    await ensureLogos(lg, userLogoTemplate(tpl), base.height || 1200);
    const personal = await personalLogosOf(tpl);
    const pad = { top: 0, right: 0, bottom: 0, left: 0, ...(tpl.canvas?.pad || {}) };
    const bg = tpl.canvas?.bg || { color: "#ffffff" };
    // A template saved before ratios and photo corners existed has neither
    // key: undefined leaves the editor's own settings alone.
    const aspect = tpl.canvas && "aspect" in tpl.canvas ? tpl.canvas.aspect ?? null : undefined;
    const photo = tpl.canvas && "photo" in tpl.canvas ? tpl.canvas.photo ?? null : undefined;
    const mockup = tpl.canvas?.mockup ? { ...tpl.canvas.mockup } : null;
    const layoutPad = resolveCanvasPad({ pad, aspect, mockup }, base.width, base.height);
    const stickerImages = new Map();
    const geom = outputGeometry({ fullW: base.width, fullH: base.height, pad: layoutPad });
    const layers = layersFromTemplate(tpl, {
      geom, exif: labelledExif(exif, lg), profile: currentProfile, measure: measureTextWidthDOM,
      logoFor: (ref) => {
        const img = logoFor(lg, ref, personal);
        if (img?.src) stickerImages.set(img.src, img);
        return img;
      },
    }).map((l) => {
      if (l.type === "overlay") return createOverlayLayer({ ...l, fromPreset: true });
      if (l.type === "sticker") {
        const { stickerPath, naturalWidth, naturalHeight, sourceLabel, ...rest } = l;
        const label = l.logoRef && !isPersonalLogoRef(l.logoRef) ? brandLabel(lg) : sourceLabel;
        return createStickerLayer({ stickerPath, naturalWidth, naturalHeight, sourceLabel: label }, { ...rest, fromPreset: true });
      }
      return { ...createDefaultLayer({}), ...l, fromPreset: true };
    });
    return { pad, layoutPad, bg, aspect, photo, scrim: null, mockup, stickerImages, layers };
  }

  // Generated layers → STORED layers, plus the canvas treatment. `layoutPad`
  // is the margin the layers were laid out in when a ratio widened it.
  // `presetId`: the template, kept on each layer so the frame can be laid out
  // again when the canvas changes shape (EditorOverlay.relayoutCanvas).
  function placeLayers({ pad, layoutPad, bg, aspect, photo, scrim, mockup = null, stickerImages, layers, presetId = null }) {
    const lp = layoutPad || pad;
    // Layers are STORED in full-photo coords. The elements above were computed on
    // the cropped base:
    //  • pad=0 → they're in CONTENT (crop) fractions; map content → full photo.
    //  • pad>0 → they're in composed-output fractions; layersFromDisplay converts
    //    those → full photo (and is an identity no-op for pad=0).
    const padZero = !(lp.top || lp.right || lp.bottom || lp.left);
    const c = normalizedCrop;
    if (padZero && c && (c.x || c.y || c.width !== 1 || c.height !== 1)) {
      for (const l of layers) {
        l.x = c.x + l.x * c.width;
        l.y = c.y + l.y * c.height;
        // Width-fraction / 1920-ref props: content basis → full-photo basis.
        Object.assign(l, scaledSizes(l, c.width));
      }
    }
    return {
      pad, bg, aspect, photo, scrim, mockup, stickerImages,
      layers: layersFromDisplay(layers, transformedPreview, normalizedCrop, lp).map((l) => (presetId ? { ...l, presetId } : l)),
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

  async function persistTemplates(next) {
    const saved = await api.saveFrameTemplates(next);
    setUserTemplates(Array.isArray(saved) ? saved : next);
  }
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
