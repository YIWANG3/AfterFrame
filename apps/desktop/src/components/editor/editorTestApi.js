// Test backdoor — lets the e2e specs drive the editor (save to a known path,
// switch tools, read state …) without the native dialogs. The methods are
// merged into window.__afterframeTest beside App's (openEditor, closeEditor,
// getEditorOpen …) while the editor is open.
//
// The method table is rebuilt every render so each closure sees the current
// state, and installed once per open through a ref: re-installing on every
// state change (the old shape) left gaps a polling spec could land in. The
// handles bag is therefore read fresh on every call, never captured.

import { useEffect, useRef } from "react";
import { nextTask } from "../../utils/nextTask";
import { d4Dims, d4FromLegacy, makeFrames } from "../../../shared/editGeometry.mjs";
import { photoOf } from "./doc/commands";
import { getSourceDimensions } from "./render/canvasHelpers";
import { getBasePlacement, getStageBounds } from "./imageMath";
import { editOf, screenCrop } from "./state/cropGestures";
import { resolveSplitOutputDir } from "./state/useSplitExport";
import { lastEncode } from "./render/encodeCanvas";
import { roiRectInS2n } from "./render/roiRaster";
import { traceNextSave } from "./render/saveImage";

// An edit lands in editRef at once and is rendered a render later. A backdoor call
// runs outside React's events, so that render waits for a task of its own, and a spec
// that polled getState() (the refs) could go on a frame early: a save, which read what
// was rendered, had an undone rotation still rotated, a 1:1 crop uncropped
// (18-editor-transform on CI, 2026-11-24 and 11-27). A save reads the edit itself now
// (saveArgs.js), but the picture and its depth as they are rendered, and an effect of a
// render can be what makes the edit (useSplitTool's region). Wait until the rendered
// edit, and the crop tool's zoom, are the ones there are, on two checks in a row so a
// commit made by an effect of that render is waited for too. A text layer's font and a
// sticker's picture are waited for by the save itself.
async function renderCaughtUp(latest, caller, timeoutMs = 5000) {
  const caughtUp = () => {
    const h = latest();
    return h.edit === h.editRef.current && h.cropView === h.cropViewRef.current;
  };
  const deadline = performance.now() + timeoutMs;
  for (let inARow = 0; inARow < 2;) {
    inARow = caughtUp() ? inARow + 1 : 0;
    if (inARow === 2) return;
    // A save of an older state would fail the way the race did; say why.
    if (performance.now() > deadline) throw new Error(`${caller}: the editor had not rendered its latest state after ${timeoutMs} ms`);
    await nextTask();
  }
}

// A canvas on the page that is seen: shown, not hidden, with a size.
function isSeen(canvas) {
  if (!canvas?.isConnected || !canvas.width) return false;
  const { display, visibility } = getComputedStyle(canvas);
  const { width, height } = canvas.getBoundingClientRect();
  return display !== "none" && visibility === "visible" && width > 0 && height > 0;
}

// The pixel at fractions of a canvas, [r, g, b, a]. Copied to a canvas of its own
// to be read: reading one over and over would have it moved off the GPU.
function pixelAt(canvas, fx, fy) {
  const at = (f, size) => Math.min(size - 1, Math.max(0, Math.floor(f * size)));
  const sample = document.createElement("canvas");
  sample.width = 1;
  sample.height = 1;
  const context = sample.getContext("2d");
  context.drawImage(canvas, at(fx, canvas.width), at(fy, canvas.height), 1, 1, 0, 0, 1, 1);
  return [...context.getImageData(0, 0, 1, 1).data];
}

// What the artboard has drawn, if it is there (in a frame) and seen:
// ArtboardCanvas's drawn(), else null.
function seenArtboard(artboard) {
  return artboard && isSeen(artboard.canvas) ? artboard.drawn() : null;
}

// The crop as it is now (of the refs, which an edit is in at once) in the stage's
// pixels, the photo turned as it is now: { cropRect, imageZoom, imageOffsetX,
// imageOffsetY }. No box before the photo is opened and the stage measured.
function cropOnStage({ editorStateRef, cropViewRef, baseSnapshotRef, previewSource, viewportSize }) {
  const state = editorStateRef.current;
  const { zoom } = cropViewRef.current;
  if (!baseSnapshotRef.current || !previewSource || !viewportSize.width || !viewportSize.height) {
    return { cropRect: null, imageZoom: zoom, imageOffsetX: 0, imageOffsetY: 0 };
  }
  const { w: width, h: height } = d4Dims(d4FromLegacy(state), previewSource.width, previewSource.height);
  const preview = { width, height };
  return screenCrop(editOf(state, cropViewRef.current), preview, getBasePlacement(viewportSize, preview));
}

// `latest()` is the handles bag of the latest render, for a method that
// awaits: its own `h` is the one of the render it was called in.
export function buildEditorTestApi(h, latest) {
  return {
    // The save runs the latest executeSave (executeSaveRef) once the render
    // has caught up with the edits before it (renderCaughtUp).
    // Each step goes to the log (app-logs/ on CI): a save that hangs says where.
    saveAs: async (path) => {
      const log = (step) => console.info(`[saveAs] ${step}`);
      log("waiting for the render");
      await renderCaughtUp(latest, "saveAs");
      log("rendered");
      traceNextSave(log);
      try {
        return await latest().executeSaveRef.current?.(path);
      } finally {
        traceNextSave(null);
        log("done");
      }
    },
    // Preview decoded. 18-editor-transform polls this while it deliberately
    // holds back viewport measurements, so it must not imply a measured stage.
    getPreviewReady: () => !!h.previewSource,
    // Ready to EDIT: preview decoded AND the initial snapshot is in history.
    // waitForEditor({ preview: true }) waits for this — on a slow runner the
    // viewport measures late, the base snapshot lands after the test's first
    // edit, and an undo at history index 0 is a no-op (CI 19-editor-layers,
    // 2026-09-17). And reset for this photo: a reopened editor still holds
    // the last session's preview and snapshot until its picture is decided
    // (a RAW's HD, seconds on an Intel Mac), and an edit made then is wiped.
    getEditReady: () => h.resetItemRef.current === h.itemKey && !!h.previewSource && !!h.baseSnapshotRef.current,
    sampleSourcePixel: (fx = 0.5, fy = 0.5) => {
      const source = h.sourceImageRef.current;
      const { width, height } = getSourceDimensions(source);
      if (!source || !width || !height) return null;
      const sample = document.createElement("canvas");
      sample.width = 1;
      sample.height = 1;
      const sx = Math.min(width - 1, Math.max(0, Math.round(fx * (width - 1))));
      const sy = Math.min(height - 1, Math.max(0, Math.round(fy * (height - 1))));
      sample.getContext("2d").drawImage(source, sx, sy, 1, 1, 0, 0, 1, 1);
      return [...sample.getContext("2d").getImageData(0, 0, 1, 1).data];
    },
    addTextLayer: (text) => h.addTextLayer(text),
    setTestLayers: (next) => h.commitLayers(() => next),
    // A depth field (a file's path or a data URL) as the photo's, as if it had been
    // worked out.
    loadTestDepth: (path) => h.adoptDepthField(path),
    // The mask a layer is shown through, going by the page, and the size it is:
    // { url, width, height }, null without one.
    getLayerMask: async (id) => {
      const wrapper = document.querySelector(`[data-editor-layer-wrapper="${CSS.escape(id)}"]`);
      const url = wrapper && /^url\("(.+)"\)$/.exec(getComputedStyle(wrapper).maskImage)?.[1];
      if (!url) return null;
      const image = new Image();
      image.src = url;
      await image.decode();
      return { url, width: image.naturalWidth, height: image.naturalHeight };
    },
    getLayerCount: () => h.layers.length,
    getTool: () => h.tool,
    setTool: (t) => h.setTool(t),
    // Characterization backdoor for the refactor safety-net (Phase 0).
    getState: () => {
      const s = h.editorStateRef.current;
      const { cropRect, imageZoom, imageOffsetX, imageOffsetY } = cropOnStage(h);
      return {
        tool: h.tool,
        aspectKey: s.aspectKey,
        quarterTurns: s.quarterTurns,
        freeAngle: s.freeAngle,
        flipX: s.flipX,
        flipY: s.flipY,
        crop: { ...s.crop },
        // The crop tool's view of it (the zoom) and where that puts the box.
        imageZoom, imageOffsetX, imageOffsetY, cropRect,
        hasCrop: !!cropRect,
        // The crop as of the latest committed render, where it is on the stage
        // before the view transform. `cropRect` above is of the ref, updated
        // synchronously by record(); polling it can pass a frame before the render
        // that shows it. And it is the crop tool's: in Text, Frame and LUT this
        // one, and imageRect, are at zoom 1.
        cropRectRendered: h.cropRect,
        // `layers` is the STORED (full-photo) basis; `displayLayers` is the
        // derived current-basis position shown on screen.
        layers: h.layers.map((l) => ({
          id: l.id, type: l.type, x: l.x, y: l.y, scale: l.scale,
          naturalWidth: l.naturalWidth, naturalHeight: l.naturalHeight,
          // Text styling the panel/gesture specs assert on.
          text: l.text, fontFamily: l.fontFamily, fontSize: l.fontSize, italic: l.italic, fillColor: l.fillColor, rotation: l.rotation,
          strokeEnabled: !!l.strokeEnabled, strokeWidth: l.strokeWidth, shadow: !!l.shadow, shadowX: l.shadowX, bgMode: l.bgMode,
          shadowY: l.shadowY, shadowBlur: l.shadowBlur, glow: !!l.glow, glowBlur: l.glowBlur,
          bgRadius: l.bgRadius, fromPreset: !!l.fromPreset,
          presetId: l.presetId ?? null, presetKey: l.presetKey ?? null,
          // Data URLs are megabytes — expose only the kind, not the payload.
          stickerPathKind: typeof l.stickerPath === "string"
            ? (l.stickerPath.startsWith("data:") ? "data" : "path")
            : null,
          logoRef: l.logoRef || null,
          handwriting: l.handwriting
            ? { text: l.handwriting.text, provider: l.handwriting.provider, styleId: l.handwriting.styleId }
            : null,
          // Overlay (蒙层) model: paint + where it covers.
          ...(l.type === "overlay" ? {
            fromPreset: !!l.fromPreset, mode: l.mode, opacity: l.opacity,
            edge: l.edge, coverage: l.coverage,
            gradientStops: l.gradient?.stops?.map((st) => ({ ...st })) || null,
            gradientAngle: l.gradient?.angle,
          } : {}),
        })),
        displayLayers: h.displayLayers.map((l) => ({ id: l.id, x: l.x, y: l.y })),
        selectedIds: [...h.selectedIds],
        historyIndex: h.historyIndexRef.current,
        historyLength: h.historyRef.current.length,
        canvasPad: s.canvas?.pad,
        canvasBg: s.canvas?.bg || null,
        canvasAspect: s.canvas?.aspect ?? null,
        canvasPhoto: s.canvas?.photo ?? null,
        canvasMockup: s.canvas?.mockup ?? null,
        imageRect: h.imageRect,
        // On screen, unlike imageRect and cropRect: what the tool shows (the whole
        // photo in Sticker and AI, the output in the others).
        outputRect: h.screenOutputRect,
        outputContentRect: h.screenOutputView?.contentRect || null,
        viewTransform: h.viewTransform, // as it is shown
        placement: h.placement,
        stageBounds: getStageBounds(h.viewportSize),
      };
    },
    // The document of the edit as it is now (shared/editDocument.mjs), a copy of it.
    getDocument: () => structuredClone(h.editRef.current.doc),
    // What is wrong with the documents that became steps since the photo was opened:
    // [{ code, path }], none unless there is a bug.
    getDocumentProblems: () => structuredClone(h.getDocumentProblems()),
    // How the edit is looked at, which is no part of it. The crop tool's window looks at
    // the middle of the crop, as a fraction of the photo as it is turned.
    getView: () => {
      const { cx, cy } = h.editorStateRef.current.crop;
      return {
        tool: h.tool,
        selection: [...h.selectedIds],
        viewport: { w: h.viewportSize.width, h: h.viewportSize.height },
        cropView: { zoom: h.cropViewRef.current.zoom, center: { x: cx, y: cy } },
        artboardView: { ...h.artboardView },
      };
    },
    // The spaces of the photo as it is edited now (makeFrames), in the px of the
    // "preview" or of the "full" picture. For in the page: M and P do not leave it.
    getFrames: (rendition) => {
      const source = rendition === "preview" ? h.previewSource : h.sourceImageRef.current;
      if (!source) return null;
      const { width, height } = getSourceDimensions(source);
      return makeFrames(photoOf(h.editRef.current.doc).geometry, { s1: { w: width, h: height } });
    },
    setAspect: (key) => h.commitAspect(key),
    // The crop tool's zoom, which is no edit.
    setView: ({ zoom }) => h.setCropView({ zoom }),
    setPad: (pad) => {
      h.applyCanvasPad({ top: 0, right: 0, bottom: 0, left: 0, ...pad }, { record: true });
    },
    clearFramePreset: () => h.clearFramePreset(),
    applyFramePreset: (templateId) => {
      const tpl = h.frameToolRef.current?.templates?.find((x) => x.id === templateId);
      return tpl ? h.applyFramePreset(tpl) : undefined;
    },
    deleteLayer: (id) => h.deleteLayer(id),
    moveLayer: (id, dir) => h.moveLayer(id, dir),
    selectLayers: (ids) => h.selectLayers(ids),
    undo: () => h.undo(),
    redo: () => h.redo(),
    // For a spec that needs what a render does between two backdoor calls:
    // getState()'s cropRectRendered and imageRect are the last render's
    // (130-turn-keeps-crop).
    waitForRender: () => renderCaughtUp(latest, "waitForRender"),
    // Canvas saves encoded so far, and how the last one was: { count, path:
    // "worker" | "main" } (encodeCanvas).
    getLastEncode: () => lastEncode(),
    // LUT tool (docs/lut-plan.md): getLutState, refreshLuts — the hook's own.
    ...h.lutTool.testApi,
    // Sticker tool: getStickerSelection, the part of the photo selected for
    // detection ({ cx, cy, w, h } of the photo as it is turned), or null.
    ...h.stickerTool.testApi,
    // The preview as drawn (graded at the current strength), 0..1 coords. Null in
    // a frame, where the artboard is drawn instead (sampleVisiblePixel).
    sampleDisplayPixel: (fx = 0.5, fy = 0.5) => {
      const canvas = h.imageCanvasRef.current;
      if (!canvas?.width) return null;
      const x = Math.min(canvas.width - 1, Math.max(0, Math.round(fx * (canvas.width - 1))));
      const y = Math.min(canvas.height - 1, Math.max(0, Math.round(fy * (canvas.height - 1))));
      return [...canvas.getContext("2d").getImageData(x, y, 1, 1).data];
    },
    // The sharp raster (useRoiRaster): whether it is what is seen, going by the
    // page, and the LUT it is drawn graded by then. It is over the preview, or, in a
    // frame, what the photo on the artboard is cut out of.
    getRoi: () => {
      const artboard = seenArtboard(h.artboardRef.current);
      const shown = h.artboardRef.current ? artboard?.tier === "roi" : isSeen(h.roiCanvasRef.current);
      const gradedId = artboard ? artboard.lutId : h.roiPaintedRef.current?.gradedId;
      return {
        shown,
        gradedId: shown ? gradedId ?? null : null,
        key: h.roi?.key ?? null,
        box: h.roi?.box ?? null,
        scale: h.roi?.scale ?? null,
      };
    },
    // The artboard, as it is drawn (ArtboardCanvas): { key, tier, lutId, width,
    // height, content, settled }. Null without a frame, and before it is drawn.
    getArtboard: () => seenArtboard(h.artboardRef.current),
    // The photo's pixel that is seen at a point of the content, 0..1 across what
    // the crop keeps: the raster's if it is seen, else the preview's. In a frame the
    // artboard's there, which on a camera's "screen" can be the camera. Null when
    // none is, and in the tools that show the whole photo.
    sampleVisiblePixel: (fx = 0.5, fy = 0.5) => {
      if (h.artboardRef.current) {
        const artboard = seenArtboard(h.artboardRef.current);
        if (!artboard) return null;
        const { content, width, height } = artboard;
        return pixelAt(
          h.artboardRef.current.canvas,
          (content.x + fx * content.width) / width, (content.y + fy * content.height) / height,
        );
      }
      if (!h.frames) return null;
      const [u, v] = h.frames.P("S3n", "S2n")([fx, fy]);
      if (h.roi && isSeen(h.roiCanvasRef.current)) {
        const rect = roiRectInS2n(h.frames, h.roi.box);
        return pixelAt(h.roiCanvasRef.current, (u - rect.x) / rect.w, (v - rect.y) / rect.h);
      }
      return isSeen(h.imageCanvasRef.current) ? pixelAt(h.imageCanvasRef.current, u, v) : null;
    },
    // Split tool (read through refs so the values are always current).
    getSplitState: () => {
      const st = h.splitToolRef.current;
      const dest = h.splitDestRef.current;
      return {
        aspectKey: st.aspectKey, count: st.count, isAutoCount: st.isAutoCount,
        rect: st.rect, rectPx: st.rectPx, splitImageRect: st.splitImageRect,
        custom: st.custom,
        outputDir: dest.outputDir, subfolder: dest.subfolder,
        resolvedOutputDir: resolveSplitOutputDir(h.saveBasePath, dest.outputDir, dest.subfolder),
        exporting: h.splitExportingRef.current,
      };
    },
    exportSplit: (dir, subfolder) => h.splitExportRef.current?.(
      dir ?? h.splitDestRef.current.outputDir, subfolder ?? h.splitDestRef.current.subfolder,
    ),
  };
}

// `handles` is the bag of refs, values and callbacks the methods read; pass
// it fresh on every render.
export function useEditorTestApi(open, handles) {
  const handlesRef = useRef(handles);
  handlesRef.current = handles;
  const testApiRef = useRef(null);
  testApiRef.current = buildEditorTestApi(handles, () => handlesRef.current);

  useEffect(() => {
    if (!open) return undefined;
    const keys = Object.keys(testApiRef.current);
    const target = (window.__afterframeTest = window.__afterframeTest || {});
    for (const k of keys) target[k] = (...args) => testApiRef.current[k](...args);
    return () => {
      for (const k of keys) delete target[k];
    };
  }, [open]);
}
