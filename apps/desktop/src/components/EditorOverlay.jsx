import api from "../api";
import { Suspense, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { fileName } from "../utils/format";
import { needsOnDemandHd, useOnDemandHdPreview } from "../hooks/useOnDemandHdPreviews";
import useRawEditSource from "../hooks/useRawEditSource";
// AI Repaint is a feature module (features/repaint); its panel stays mounted
// (manifest `mount: "always"`, honoured below by hand).
import { Panel as AiRepaintPanel } from "../../features/repaint/renderer/index.js";
import BeforeAfterCompare from "./editor/BeforeAfterCompare";
import TextPanel from "./editor/TextPanel";
import TextCanvas from "./editor/TextCanvas";
import { useFrameTool } from "./editor/state/useFrameTool";
import { useFramePlacement } from "./editor/state/useFramePlacement";
import { useEditorTestApi } from "./editor/editorTestApi";
import {
  getSourceDimensions,
  releaseCanvasImage,
  buildPreviewSource,
  buildDepthMaskCanvas,
  buildTransformedCanvas,
  bgToCss,
} from "./editor/render/canvasHelpers";
import { drawLayersOnCanvas, loadLayerFonts } from "./editor/render/drawLayers";
import { bgUsesPhoto, photoPalette, photoStyleCss } from "./editor/render/frameBackdrop";
import { paintRoi, roiRectInS2n } from "./editor/render/roiRaster";
import FrameBackgroundCanvas from "./editor/components/FrameBackgroundCanvas";
import MockupCanvas from "./editor/components/MockupCanvas";
import { mockupHidesPhoto, mockupRotation } from "./editor/render/mockupLayout";
import { templateLayoutUnit } from "./editor/render/frameRender";
import { isUserTemplate } from "./editor/frameUserTemplates";
import { createOverlayLayer } from "./editor/textState";
import { isFrameLayer } from "./editor/layerStack";
import { bakeCrop } from "./editor/render/bakeCrop";
import EditorHeader from "./editor/components/EditorHeader";
import EditorLoading from "./editor/components/EditorLoading";
import ToolRail from "./editor/components/ToolRail";
import PanelChrome from "./editor/components/PanelChrome";
import CropPanel from "./editor/components/CropPanel";
import CropOverlay from "./editor/components/CropOverlay";
import AngleRuler from "./editor/components/AngleRuler";
import SplitPanel from "./editor/components/SplitPanel";
import SplitOverlay from "./editor/components/SplitOverlay";
// The LUT tool is a feature module (features/lut): its hooks are called here
// like the core tools' (rules of hooks), its panel is a lazy chunk.
import { Panel as LutPanel, useTool as useLutTool, useLutSource } from "../../features/lut/renderer/index.js";
// The Sticker tool is a feature module too (features/sticker): its hook is
// called here, its panel is a lazy chunk, and its canvas overlay is found
// through the tool table (manifest `editorTool.overlay`).
import { Panel as StickerPanel, useTool as useStickerTool } from "../../features/sticker/renderer/index.js";
import { editorToolFeatures } from "../../features/index.js";
import { BASE_STATE, cloneState, stateEquals } from "./editor/state/editorStateModel";
import { useEditorHistory } from "./editor/state/useEditorHistory";
import { useEditorImage } from "./editor/state/useEditorImage";
import { useRoiRaster } from "./editor/state/useRoiRaster";
import { useEditorViewport } from "./editor/state/useEditorViewport";
import { useEditorSave } from "./editor/state/useEditorSave";
import { useCropTool } from "./editor/state/useCropTool";
import { initialSplitState, useSplitTool } from "./editor/state/useSplitTool";
import { canExportSplit, useSplitExport, resolveSplitOutputDir } from "./editor/state/useSplitExport";
import { useTextTool } from "./editor/state/useTextTool";
import {
  baseViewFor, depthMaskGeometry, fitTransformFor, isWindowView, movesView, panViewBy, screenViewFor, shownTransformFor,
  showsFrame, viewAfterStep, viewKind, zoomViewBy,
} from "./editor/state/editorView";
import { useStickerImageCache } from "./editor/state/useStickerImageCache";
import { useDepthModel } from "./editor/state/useDepthModel";
import { useSceneDepth } from "./editor/state/useSceneDepth";
import { useAddToFolder } from "../hooks/useAddToFolder";
import { usePref } from "../hooks/usePref";
import { Z } from "../ui";
import { LayerScope, keyPressesControl, ownsKeys, useLayer } from "../ui/layers";
import { bool, text } from "../utils/prefs";
import { matchShortcut } from "../shortcuts/store";
import { shouldIgnoreKey } from "./editor/keys";
import {
  PANEL_WIDTH,
  PANEL_GAP,
  CANVAS_SIDE_PADDING,
  getBasePlacement,
  getMinZoomForCrop,
  getImageRect,
  clampImagePlacement,
  canvasActive,
  canvasMockupAsset,
  canvasShapeEquals,
  displayScale,
  effectiveCanvasPad,
  hasPad,
  layersToDisplay,
  layersFromDisplay,
  foldDisplayEdits,
  IDENTITY_VIEW_TRANSFORM,
  padEquals,
} from "./editor/imageMath";
import {
  isTextLayer,
  isStickerLayer,
  isOverlayLayer,
} from "./editor/layerStack";

const SPLIT_DIR_PREF = "split.outputDir";
const SPLIT_SUBFOLDER_PREF = "split.subfolder";
// What a frame template may set on the canvas besides margins and background.
const PRESET_CANVAS_KEYS = ["aspect", "photo"];

// Whether a remembered folder is still there (an unplugged drive, a deleted
// folder: back to the original's folder).
async function dirExists(dir) {
  if (!api.has?.("statDirs")) return false;
  const found = await api.statDirs([dir]).catch(() => []);
  return !!found?.includes(dir);
}

function createInitialSnapshot(viewportSize, transformedPreview) {
  const placement = getBasePlacement(viewportSize, transformedPreview);
  const baseState = {
    ...BASE_STATE,
    split: initialSplitState(),
    imageZoom: 1,
  };
  const imageRect = getImageRect(baseState, transformedPreview, placement);
  return {
    ...baseState,
    cropRect: {
      ...imageRect,
      x: placement.centerX - imageRect.width / 2,
      y: placement.centerY - imageRect.height / 2,
    },
  };
}


export default function EditorOverlay({
  open, item, catalogKey = null, collections, sourceCollectionId, onAddToCollection, onClose, onSaveComplete, pushToast,
}) {
  const { t } = useTranslation("editor");
  // Opened from a folder, what the editor makes (a saved copy, split panels,
  // a repaint) can join it. Saves and split panels are web downloads, not
  // catalog assets, so on the web only the repaint box shows.
  const folderJoin = useAddToFolder({ open, collections, sourceCollectionId, onAddToCollection });
  const fileSaveFolder = api.can("fileSystem") ? folderJoin.folder : null;
  const imageCanvasRef = useRef(null);
  const roiCanvasRef = useRef(null);
  const roiPaintedRef = useRef(null); // what it shows, for the test api: { gradedId }
  const editorRootRef = useRef(null);
  const depthOverlayCanvasRef = useRef(null);
  const nativeSaveSourcePathRef = useRef(null);
  const quickSavePathRef = useRef(null);
  const carryLutRef = useRef(null);
  // Still open, for work that goes on after an await (the Text Apply waits
  // for fonts).
  const openRef = useRef(open);
  openRef.current = open;
  // Set once the image scale slider has moved the photo in this gesture: its
  // release records a step only then. The slider reports a release on every
  // key up and click, Cmd and Shift included, and recording the live state
  // there could cut off the redo steps.
  const zoomSliderMovedRef = useRef(false);
  // Unified undo/redo: ONE timeline over both the transform state AND the layer
  // stack, so Cmd+Z and every panel Undo button reverse the same last action.
  const {
    editorState, editorStateRef,
    layers, layersRef,
    history, historyIndex, historyRef, historyIndexRef, baseSnapshotRef,
    syncHistory, rebaseHistory, apply: applyState, applyLayers, record: recordState, commitCurrent,
    commitLayers, commitLayersCoalesced, flushLayerCommit,
    undo: rawHandleUndo, redo: rawHandleRedo,
  } = useEditorHistory();
  const [spacePressed, setSpacePressed] = useState(false);
  const [viewTransform, setViewTransform] = useState(IDENTITY_VIEW_TRANSFORM);
  const [viewPanning, setViewPanning] = useState(false); // for the cursor
  const [tool, setTool] = useState("crop");
  // The two tools that edit layers on the composed canvas: Text (what is
  // written on the photo) and Frame (the frame around it).
  const layerTool = tool === "text" || tool === "frame";
  const [message, setMessage] = useState("");
  // Split export destination: target folder (null = the original's folder)
  // and whether to create a <stem>_split subfolder inside it. Not part of the
  // undo history — a destination, not an edit. Both are remembered for the
  // next photo (utils/prefs.js); a remembered folder is used only once it has
  // been seen on disk for this photo, so one that is gone is dropped.
  const [splitDirPref, setSplitDirPref, forgetSplitDir] = usePref(SPLIT_DIR_PREF, null, text(4096));
  const [splitSubfolder, setSplitSubfolder] = usePref(SPLIT_SUBFOLDER_PREF, true, bool);
  const [splitDirSeen, setSplitDirSeen] = useState(null);
  const splitOutputDir = splitDirPref && splitDirSeen === splitDirPref ? splitDirPref : null;
  const [compareState, setCompareState] = useState(null); // { afterPath, layout: "side"|"stack" }
  // Stored layers ⇄ the output on screen, for the Text tool's hook: set below,
  // once this render has derived the output.
  const displayBasisRef = useRef(null);
  // Text tool — selection + clipboard + layer CRUD (commits into the shared
  // history via commitLayers).
  const {
    selectedIds, setSelectedIds,
    moveLayer: handleMoveLayer, deleteLayer: handleDeleteLayer,
    addTextLayer, selectLayers, copySelection, pasteClipboard, deleteSelection,
  } = useTextTool({ layers, layersRef, commit: commitLayers, displayBasisRef });
  // Scene-level depth: one Depth Anything V2 inference per source image,
  // cached as both an Image (for visualization) and a Canvas (for pixel reads).
  // RAW originals (.cr3/.3fr/…) can't be decoded by the renderer or sharp, so
  // edit from the HD preview: the camera's embedded JPEG, made when first
  // needed (one the lightbox already made is reused). Where that JPEG is
  // smaller than the RAW (a Fuji GFX embeds 4000×3000 of 11648×8735), a
  // full-size render replaces it, so a save keeps the RAW's pixels
  // (useRawEditSource). Wait for both rather than start on the thumbnail, so
  // edits aren't laid out on a 512px image; fall back to the HD, then the
  // thumbnail, if they fail.
  // The save target still derives from the original path (saveBasePath) →
  // edits land next to the source file as <stem>_edited.jpg, not in the
  // catalog previews dir.
  const isRaw = item?.asset_type === "raw";
  const onDemandHd = useOnDemandHdPreview({ current: item, enabled: open, catalogKey });
  const awaitingHd = open && needsOnDemandHd(item) && onDemandHd === undefined;
  const rawHdPath = isRaw ? (item?.preview_hd_path || item?.image_preview_hd_path || onDemandHd || null) : null;
  const rawEditSource = useRawEditSource({
    item, hdPath: rawHdPath, enabled: open && !awaitingHd,
    onPreviewOnly: (notice) => pushToast?.({
      title: t("overlay.rawPreviewOnlyTitle"),
      message: t(notice.key, notice.values),
      ttl: 9000,
    }),
  });
  const awaitingRawSource = open && isRaw && rawEditSource === undefined;
  const awaitingSource = awaitingHd || awaitingRawSource;
  const lutAvailable = api.can("lut");
  const itemKey = item?.asset_id ?? item?.image_path ?? null;
  // A tool belongs to the photo it was picked on. The editor stays mounted
  // when closed, and the reset below waits for the next photo's picture, so
  // until then the last tool would still be current: a RAW opened after a
  // session that ended in the LUT tool asked for Apple's render at once, and
  // opened on it when that came back before its HD. Reopened, or on the next
  // photo, the editor is on Crop from the first render.
  const toolOwner = open ? itemKey : null;
  const [toolFor, setToolFor] = useState(toolOwner);
  if (toolFor !== toolOwner) {
    setToolFor(toolOwner);
    setTool("crop");
  }
  // Per photo (keyed, so the first render of the next photo is already clean).
  const [bakedItem, setBakedItem] = useState(null);
  const sourceBaked = open && bakedItem === itemKey;
  // The LUT tool grades a RAW on its own render of it (useLutSource): once
  // the tool is opened on a RAW, that render stands in for the picture.
  const lutSource = useLutSource({ open, active: tool === "lut", item, isRaw, available: lutAvailable, sourceBaked });
  const sourceOverrideRef = useRef(null);
  sourceOverrideRef.current = lutSource.sourceOverride;
  const resolvedSourcePath = awaitingSource ? null : (isRaw
    ? (lutSource.sourceOverride || rawEditSource || rawHdPath || item?.image_preview_path || item?.preview_path)
    : item?.image_path) || item?.image_preview_path || item?.raw_preview_path || null;
  // After an Apply the working picture is the baked canvas: the path it came
  // from must not change under it (a render landing late would reload it).
  const frozenSourceRef = useRef({ key: null, path: null });
  const sourcePath = sourceBaked && frozenSourceRef.current.key === itemKey
    ? frozenSourceRef.current.path
    : resolvedSourcePath;
  frozenSourceRef.current = { key: itemKey, path: sourcePath };
  useEffect(() => {
    if (!open) setBakedItem(null);
  }, [open]);
  const saveBasePath = item?.image_path || sourcePath;
  // Image load lives in its own hook. `setSourceImage`/`setPreviewSource` + the
  // ref are exposed so Apply/Text-apply can promote a freshly baked canvas.
  const {
    sourceImage, previewSource, loadState, loadError, sourceImageRef,
    setSourceImage, setPreviewSource,
  } = useEditorImage({
    open,
    sourcePath,
    waiting: awaitingSource,
    decodeErrorLabel: t("overlay.decodeError"),
    missingSourceLabel: t("overlay.noSource"),
  });
  const depth = useSceneDepth({ sourcePath });
  const {
    generating: depthGenerating,
    error: depthError,
    setError: setDepthError,
    sourcePathOnDisk: depthSourcePath,
    fieldImageRef: depthFieldImageRef,
    fieldCanvasRef: depthFieldCanvasRef,
    version: depthFieldVersion,
    feather: depthFeather,
    setFeather: setDepthFeather,
    mapVisible: depthMapVisible,
    setMapVisible: setDepthMapVisible,
  } = depth;
  const clearSceneDepth = depth.clear;
  const loadDepthFromPath = depth.loadFromPath;
  const handleComputeDepth = depth.compute;
  const handleClearDepth = depth.clearAll;

  // Decoded sticker images for the layer renderer — the editor core's: layers
  // carry stickers whether or not the sticker feature is present.
  const stickerImageCache = useStickerImageCache(layers);
  const stickerTool = useStickerTool({ assetId: item?.asset_id });

  const { depthModel, pickDepthModel: handlePickDepthModel, resetDepthModel: handleResetDepthModel } =
    useDepthModel({
      sourcePath,
      onComputeDepth: (opts) => handleComputeDepth(opts),
      onError: setDepthError,
    });

  // A RAW is edited from a picture made of it (its HD preview, a render in a
  // cache); the title names the RAW, not that file.
  const sourceLabel = (isRaw ? fileName(item?.image_path) : null) || fileName(sourcePath) || item?.stem || "Selected asset";
  const {
    aspectKey,
    freeAngle,
    quarterTurns,
    flipX,
    flipY,
    cropRect,
    imageZoom,
  } = editorState;
  const discreteRotationDeg = quarterTurns * 90;
  const rotationDeg = discreteRotationDeg + freeAngle;
  const showCropUi = tool === "crop";
  // Full-resolution photo size in the split region's basis (after quarter turns).
  const splitSourceDims = useMemo(() => {
    if (!sourceImage) return null;
    const { width, height } = getSourceDimensions(sourceImage);
    return quarterTurns % 2 ? { width: height, height: width } : { width, height };
  }, [sourceImage, quarterTurns]);

  // Soft reset (panel "Reset"): clear layers as an undoable step.
  function layerReset() {
    commitLayers([]);
    setSelectedIds(new Set());
    clearSceneDepth();
  }
  // Hard reset (new image / after Apply): clear layers live; the history itself
  // is wiped by the surrounding syncHistory([], -1) + re-seeded by the initial
  // snapshot effect.
  function layerResetHard() {
    applyLayers([]);
    setSelectedIds(new Set());
    clearSceneDepth();
  }


  // Thin wrapper around the pure layer renderer that supplies the sticker
  // image cache from our closure.
  function drawTextLayersOnCanvas(ctx, canvasWidth, canvasHeight, layersToRender) {
    drawLayersOnCanvas(ctx, canvasWidth, canvasHeight, layersToRender, stickerImageCache);
  }

  function currentLayerHead() {
    return layersRef.current || [];
  }

  function getFitTransformForState(state) {
    return fitTransformFor(viewKind(tool, state.canvas), state, { transformedPreview, viewportSize, placement });
  }

  function resetViewToFit(state = editorStateRef.current) {
    setViewTransform(getFitTransformForState(state));
  }

  function applyCanvasPad(nextPad, { record = false } = {}) {
    const s = editorStateRef.current;
    const oldPad = s.canvas?.pad || BASE_STATE.canvas.pad;
    if (padEquals(oldPad, nextPad)) return;
    const nextState = { ...s, canvas: { ...s.canvas, pad: nextPad } };
    // Layers are stored in full-photo coords, so a margin change doesn't move
    // them — the display derivation reflows automatically. Just fit + record.
    resetViewToFit(nextState);
    if (record) recordState(nextState);
    else applyState(nextState);
  }

  // A canvas setting that isn't a margin (ratio, background, the photo's
  // corners and shadow) as one history step; a new shape refits the view.
  function recordCanvas(patch) {
    const s = editorStateRef.current;
    const nextState = { ...s, canvas: { ...s.canvas, ...patch } };
    if (!canvasShapeEquals(s.canvas, nextState.canvas)) resetViewToFit(nextState);
    recordState(nextState);
  }

  // A canvas change that can leave the frame's text or logo unreadable (the
  // background): what would not read is recoloured in the same history step.
  async function recordCanvasReadable(patch) {
    const s = editorStateRef.current;
    const adapted = await adaptFrameColors(currentLayerHead(), { ...s.canvas, ...patch });
    if (!adapted) {
      recordCanvas(patch);
      return;
    }
    const now = editorStateRef.current;
    const nextState = { ...now, canvas: { ...now.canvas, ...patch } };
    if (!canvasShapeEquals(now.canvas, nextState.canvas)) resetViewToFit(nextState);
    applyState(nextState);
    applyLayers(adapted);
    commitCurrent();
  }

  // The photo's corners / shadow while a slider drags (no history), then
  // committed as one step by onCanvasPhotoCommit.
  function applyCanvasPhoto(photo) {
    const s = editorStateRef.current;
    applyState({ ...s, canvas: { ...s.canvas, photo } });
  }

  // The zoom slider's gesture so far, as a step of its own: at its release,
  // and before an undo or redo that comes while it is still going (Cmd+Z
  // with an arrow key held, or the mouse still down), which would otherwise
  // drop it and undo the step before it as well. Before a turn or mirror too,
  // which would be one step with it.
  function flushZoomSlider() {
    if (!zoomSliderMovedRef.current) return;
    zoomSliderMovedRef.current = false;
    commitCurrent();
  }

  // viewTransform isn't in the transform history: an undo or redo that crossed a
  // border or crop change fits it again so the output stays centered (review F5).
  function stepHistory(step) {
    flushWheelCommit?.(); // land a pending wheel edit as its own step first (F8)
    flushZoomSlider();
    const before = editorStateRef.current;
    step();
    const after = editorStateRef.current;
    setViewTransform((current) => viewAfterStep(current, before, after, getFitTransformForState));
  }
  const handleUndo = () => stepHistory(rawHandleUndo);
  const handleRedo = () => stepHistory(rawHandleRedo);

  // A drag on the picture out of the crop tool: the view goes with it, the edit
  // stays as it is.
  function beginOutputViewPan(event) {
    event.preventDefault();
    event.stopPropagation();
    const target = event.currentTarget;
    const startPoint = pointFromClient(event.clientX, event.clientY);
    const startTransform = shownTransform;
    const picture = { rect: baseView?.rect, viewport: viewportSize };
    target?.setPointerCapture?.(event.pointerId);
    setViewPanning(true);

    const onMove = (moveEvent) => {
      if (moveEvent.pointerId !== event.pointerId) return;
      const point = pointFromClient(moveEvent.clientX, moveEvent.clientY);
      setViewTransform(panViewBy(startTransform, point.x - startPoint.x, point.y - startPoint.y, picture));
    };

    const onUp = (upEvent) => {
      if (upEvent.pointerId !== event.pointerId) return;
      if (target?.hasPointerCapture?.(upEvent.pointerId)) target.releasePointerCapture(upEvent.pointerId);
      setViewPanning(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  // The same by the wheel (useViewportWheel).
  function panView(dx, dy) {
    setViewTransform((current) => panViewBy(current, dx, dy, { rect: baseView?.rect, viewport: viewportSize }));
  }
  function zoomView(factor) {
    const fitScale = getFitTransformForState(editorStateRef.current).scale;
    setViewTransform((current) => zoomViewBy(current, factor, { rect: baseView?.rect, viewport: viewportSize, placement, fitScale }));
  }

  async function handleTextApply() {
    flushLayerCommit();
    const head = layersRef.current;
    const source = sourceImageRef.current;
    const state = editorStateRef.current;
    const renderable = head.filter((l) => isTextLayer(l) || isStickerLayer(l) || isOverlayLayer(l));
    if (!source || renderable.length === 0) return;
    // Text in its own fonts, not the fallback a canvas draws while a font
    // loads (loadLayerFonts).
    await loadLayerFonts(renderable);
    // While they loaded the editor may have moved on: an edit, an undo, a
    // second Apply, another photo, closed. Bake what this Apply was for or
    // nothing (every change of layers or state is a new snapshot).
    if (!openRef.current || layersRef.current !== head || sourceImageRef.current !== source
      || editorStateRef.current !== state) return;
    const { width: sw, height: sh } = getSourceDimensions(source);
    const composite = document.createElement("canvas");
    composite.width = sw;
    composite.height = sh;
    const ctx = composite.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, sw, sh);

    // Composite layers with depth-mask awareness — must match the export path
    // in saveImage.js, otherwise Apply bakes text in front of foreground objects
    // even when zPosition < 1 places it behind them.
    const depthCanvas = depthFieldCanvasRef.current;
    // Overlays resolve against the visible content rect (the crop), not the
    // full photo — same mapping as the export path in saveImage.js, otherwise
    // Apply-then-export and direct export bake different gradient slices.
    const forBake = (layer) =>
      layer.type === "overlay" && normalizedCrop ? { ...layer, overlayRect: normalizedCrop } : layer;
    for (const layer of renderable) {
      const useDepth = depthCanvas && layer.zPosition != null && layer.zPosition < 1;
      if (!useDepth) {
        drawTextLayersOnCanvas(ctx, sw, sh, [forBake(layer)]);
        continue;
      }
      const tmp = document.createElement("canvas");
      tmp.width = sw;
      tmp.height = sh;
      drawTextLayersOnCanvas(tmp.getContext("2d"), sw, sh, [forBake(layer)]);
      const mask = buildDepthMaskCanvas(depthCanvas, sw, sh, layer.zPosition, depthFeather);
      const tctx = tmp.getContext("2d");
      tctx.globalCompositeOperation = "destination-in";
      tctx.drawImage(mask, 0, 0);
      ctx.drawImage(tmp, 0, 0);
      releaseCanvasImage(mask);
      releaseCanvasImage(tmp);
    }

    composite.naturalWidth = sw;
    composite.naturalHeight = sh;
    promoteBakedSource(composite, t("overlay.textApplied"));
    layerResetHard();
  }

  // A baked canvas (the crop applied, the layers burnt in) becomes the working
  // picture: later saves start from it (the native fast path is off — the file
  // on disk no longer matches), the history is wiped and re-seeded by the
  // initial-snapshot effect, and the LUT, which is not baked, carries over as
  // the first step after the base.
  function promoteBakedSource(canvas, message) {
    const nextPreview = buildPreviewSource(canvas);
    const previousSource = sourceImageRef.current;
    sourceImageRef.current = canvas;
    setSourceImage(canvas);
    setPreviewSource(nextPreview);
    nativeSaveSourcePathRef.current = null;
    carryLutRef.current = editorStateRef.current.lut;
    setBakedItem(itemKey);
    releaseCanvasImage(previousSource);
    baseSnapshotRef.current = null;
    quickSavePathRef.current = null;
    syncHistory([], -1);
    applyState(BASE_STATE);
    setViewTransform(IDENTITY_VIEW_TRANSFORM); // review F4: drop the old fit
    setMessage(message);
  }

  // Reset editor state for a new source image (the image load itself lives in
  // useEditorImage). Also kicks off a cached-depth lookup for this source.
  const resetItemRef = useRef(null);
  useEffect(() => {
    if (!open) resetItemRef.current = null; // a reopened editor starts fresh
    if (!open || !sourcePath) return undefined;
    // A tool swapping the picture for another rendering of the same photo
    // (the LUT tool on a RAW): keep the tool, the edits and the history.
    if (resetItemRef.current === itemKey && sourceOverrideRef.current === sourcePath) {
      nativeSaveSourcePathRef.current = sourcePath;
      return undefined;
    }
    resetItemRef.current = itemKey;
    let active = true;
    setTool("crop");
    setMessage("");
    setCompareState(null);
    setSplitDirSeen(null);
    const splitDir = splitDirPref;
    if (splitDir) void dirExists(splitDir).then((found) => { if (active && found) setSplitDirSeen(splitDir); });
    setDepthError(null);
    baseSnapshotRef.current = null;
    quickSavePathRef.current = null;
    nativeSaveSourcePathRef.current = sourcePath;
    flushLayerCommit(); // drop any pending layer scrub before wiping history
    zoomSliderMovedRef.current = false; // a slider drag cut off by closing does not carry over
    syncHistory([], -1);
    applyState(BASE_STATE);
    setViewTransform(IDENTITY_VIEW_TRANSFORM); // review F7: don't carry a stale fit across photos
    layerResetHard();

    // Auto-load cached depth if it exists for this source image. Same image
    // (path + size + mtime) hits the cache; no ML inference.
    if (api.has("computeDepth") && api.can("depth")) {
      api.computeDepth({ sourcePath, checkOnly: true })
        .then((cached) => {
          if (active && cached?.outputPath) {
            loadDepthFromPath(cached.outputPath).catch(() => {});
          }
        })
        .catch(() => {});
    }

    return () => {
      active = false;
    };
  }, [open, sourcePath]); // eslint-disable-line react-hooks/exhaustive-deps

  // Photo + rotation/flip — bridges the loaded image and the transform state;
  // feeds the viewport geometry, save, and the frame tool.
  const transformedPreview = useMemo(() => {
    if (!previewSource) return null;
    return buildTransformedCanvas(previewSource, previewSource.width, previewSource.height, discreteRotationDeg, flipX, flipY);
  }, [previewSource, discreteRotationDeg, flipX, flipY]);

  // Viewport geometry (ref, measured size, placement, image rect, normalized
  // crop, composed output view, coord mapping).
  const { viewportRef, viewportSize, placement, imageRect, normalizedCrop, outputView, pointFromClient } =
    useEditorViewport({ open, transformedPreview, editorState });

  // Once the preview + viewport are ready, seed the initial centered-crop
  // snapshot (also the "Reset" target). Stays here — it records into history.
  useEffect(() => {
    if (!transformedPreview || !placement || baseSnapshotRef.current) return;
    // Do not put the zero-size placeholder stage into undo/Reset history.
    if (viewportSize.width <= 0 || viewportSize.height <= 0) return;
    const initial = createInitialSnapshot(viewportSize, transformedPreview);
    baseSnapshotRef.current = cloneState(initial);
    recordState(initial);
    // An Apply re-seeds the history; the LUT chosen before it comes back as
    // the first step after the base, so it can still be undone.
    if (carryLutRef.current) {
      recordState({ ...cloneState(initial), lut: carryLutRef.current });
      carryLutRef.current = null;
    }
  }, [placement, transformedPreview, viewportSize]); // eslint-disable-line react-hooks/exhaustive-deps

  // The margins as laid out: the user's, widened to the canvas ratio.
  const layoutPad = useMemo(
    () => effectiveCanvasPad(editorState.canvas, transformedPreview, normalizedCrop),
    [editorState.canvas, transformedPreview, normalizedCrop],
  );
  // Layers are STORED in full-photo coords; the panels edit in the current
  // display basis. Derive display layers on render, and fold edits back to
  // storage in the change callbacks — a pure, drift-free boundary (a field that
  // was not edited keeps its stored value) that replaces the old imperative
  // basis remapping.
  const displayLayers = useMemo(
    () => layersToDisplay(layers, transformedPreview, normalizedCrop, layoutPad),
    [layers, transformedPreview, normalizedCrop, layoutPad],
  );
  const toDisplay = (stored) => layersToDisplay(stored, transformedPreview, normalizedCrop, layoutPad);
  const fromDisplay = (shown) => layersFromDisplay(shown, transformedPreview, normalizedCrop, layoutPad);
  displayBasisRef.current = { toDisplay, fromDisplay };
  const toStorage = (dl) => foldDisplayEdits(dl, displayLayers, layers, fromDisplay);
  const applyLayersDisplay = (dl) => applyLayers(toStorage(dl));
  const commitLayersDisplay = (dl) => commitLayers(toStorage(dl));
  const commitLayersCoalescedDisplay = (dl, sig) => commitLayersCoalesced(toStorage(dl), sig);

  // What the tool shows of the edit (editorView.js). Text, Frame and LUT show what
  // is saved, the cropped content in its margins (LUT without the layers), through a
  // clipping window; every other view is the plain crop-space photo.
  const view = viewKind(tool, editorState.canvas);
  const baseView = baseViewFor(view, outputView);

  // Crop / transform tool — pointer interactions + commit ops. Owns
  // activeInteraction (cursor) and the in-flight pointer/angle drag state.
  // The wheel works in every tool but Split: in the others it zooms the crop box
  // and the photo too, and pans the view.
  const {
    activeInteraction,
    commitAspect, commitTransform,
    beginCropResize, beginImagePan,
    handlePointerMove, handlePointerEnd,
    beginAngleDrag, updateAngle, endAngleDrag,
    flushWheelCommit,
  } = useCropTool({
    open: open && tool !== "split", previewSource, transformedPreview, viewportSize, placement, imageRect,
    viewportRef, editorState, editorStateRef, pointFromClient,
    apply: applyState, record: recordState, commitCurrent, rebaseHistory, layersRef,
    view: { kind: view, pan: panView, zoom: zoomView },
  });

  // Seamless split tool — region interactions + aspect/count commits, recorded
  // into the same history via editorState.split (docs/split-carousel-plan.md).
  const splitTool = useSplitTool({
    active: tool === "split", transformedPreview, placement, sourceDims: splitSourceDims,
    editorState, editorStateRef, pointFromClient,
    apply: applyState, record: recordState, commitCurrent,
  });
  const splitToolRef = useRef(splitTool);
  splitToolRef.current = splitTool;
  const splitCenter = splitTool.rectPx
    ? { x: splitTool.rectPx.x + splitTool.rectPx.width / 2, y: splitTool.rectPx.y + splitTool.rectPx.height / 2 }
    : null;
  // The viewport routes pointer events to whichever tool owns the drag.
  const viewportPointerMove = tool === "split" ? splitTool.handlePointerMove : handlePointerMove;
  const viewportPointerEnd = tool === "split" ? splitTool.handlePointerEnd : handlePointerEnd;

  // A drag on the picture, or anywhere with Space held: in the crop tool the photo
  // moves under the box, elsewhere the view, and nothing of what is saved (Split
  // has neither). A double click fits that view again.
  const beginPan = view === "workspace" ? beginImagePan : movesView(view) ? beginOutputViewPan : undefined;
  const panning = viewPanning || activeInteraction === "image-pan";
  const photoCursor = !beginPan ? "default" : panning && !spacePressed ? "grabbing" : "grab";
  const onPhotoDoubleClick = movesView(view) ? () => resetViewToFit() : undefined;

  // The camera the photo plays back on, when the frame has one.
  const mockupAsset = canvasMockupAsset(editorState.canvas);
  // Fit the view where the kind of view changes (another tool, undo past a
  // camera) and where the picture comes back (a RAW's other rendering). While
  // rendering: the frame's background and camera draw in effects that run before
  // this component's, and the size the view left behind gives them can be many
  // times the stage's.
  const hasPicture = !!transformedPreview;
  const fitKey = `${view}|${hasPicture}`;
  const [fittedFor, setFittedFor] = useState(fitKey);
  if (fittedFor !== fitKey) {
    setFittedFor(fitKey);
    resetViewToFit(editorState);
  }
  const shownTransform = shownTransformFor(view, viewTransform, baseView, viewportSize);
  const screenOutputView = screenViewFor(view, baseView, shownTransform);
  const screenOutputRect = screenOutputView?.rect ?? null;
  const screenImageRect = (tool === "split" ? splitTool.splitImageRect : screenOutputView?.photoRect) || imageRect;
  // What the photo turns about, the middle of the crop, where that is on screen.
  const screenCropRect = cropRect ? screenOutputView?.contentRect : null;
  const cropCenter = screenCropRect
    ? { x: screenCropRect.x + screenCropRect.width / 2, y: screenCropRect.y + screenCropRect.height / 2 }
    : null;
  const windowView = isWindowView(view) ? screenOutputView : null;
  const framed = showsFrame(view, editorState.canvas);
  // On a camera's "screen" the mockup draws the photo, on its display.
  const mockupHasPhoto = !!(framed && mockupAsset && mockupHidesPhoto(editorState.canvas.mockup));
  // The draw effects below key on presence, not identity: imageRect is a
  // fresh object every render and windowView flips with the tool, which mounts
  // another canvas. They draw before the paint: that one is never seen empty.
  const windowActive = !!windowView;
  const hasImageRect = !!imageRect;

  // The part of the photo the crop keeps, sharp, over the preview: that is all of
  // the photo at 2200 px, so a tight crop of it is soft.
  const { roi, frames } = useRoiRaster({
    open, active: open && isWindowView(view) && !mockupHasPhoto, busy: viewPanning || !!activeInteraction,
    source: sourceImage, previewSource, viewTransform, quarterTurns, flipX, flipY, freeAngle, normalizedCrop,
  });

  // LUT tool (docs/lut-plan.md): the graded preview is drawn over the photo
  // at the chosen strength, and the save gets the LUT as a full-size step.
  const lutTool = useLutTool({
    open, active: tool === "lut", previewSource, editorStateRef, lut: editorState.lut,
    // No thumbnails of the camera's JPEG only to throw them away.
    base: lutSource.base, baseReady: !lutSource.rendering,
    discreteRotationDeg, flipX, flipY, freeAngle, normalizedCrop, roi, sourcePath,
    apply: applyState, record: recordState, pushToast,
  });

  // The crop in the preview's pixels: what photo-made backgrounds sample.
  const previewContentRect = useMemo(() => {
    if (!transformedPreview) return null;
    const W = transformedPreview.width, H = transformedPreview.height;
    const c = normalizedCrop || { x: 0, y: 0, width: 1, height: 1 };
    return { x: c.x * W, y: c.y * H, width: Math.max(1, c.width * W), height: Math.max(1, c.height * H) };
  }, [transformedPreview, normalizedCrop]);

  // The feature modules' tool hooks by rail key, for the table-driven overlay
  // (each hook is called above by name — rules of hooks).
  const featureTools = { lut: lutTool, sticker: stickerTool };
  const ActiveOverlay = editorToolFeatures.find((row) => row.key === tool)?.Overlay || null;

  useLayoutEffect(() => {
    const canvas = imageCanvasRef.current;
    if (!canvas || !transformedPreview || !hasImageRect) return;
    canvas.width = transformedPreview.width;
    canvas.height = transformedPreview.height;
    const context = canvas.getContext("2d");
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(transformedPreview, 0, 0);
    if (lutTool.shown && lutTool.gradedTransformed.width === canvas.width && lutTool.gradedTransformed.height === canvas.height) {
      context.globalAlpha = lutTool.strength;
      context.drawImage(lutTool.gradedTransformed, 0, 0);
      context.globalAlpha = 1;
    }
  }, [transformedPreview, hasImageRect, windowActive, lutTool.shown, lutTool.gradedTransformed, lutTool.strength]);

  // The raster over it, and which of the two is seen, in one go: the raster as long
  // as it is graded as the preview is, the preview wherever there is none. Under the
  // raster the preview is hidden, or a photo that is part transparent would be there
  // twice. Set here and not in the JSX, so that no frame shows the one of now with
  // the pixels of before.
  const roiGraded = lutTool.shown ? lutTool.gradedRoi : null;
  const roiReady = !!roi && (!lutTool.shown || !!roiGraded);
  useLayoutEffect(() => {
    const canvas = roiCanvasRef.current;
    const painted = !!canvas && roiReady && paintRoi(canvas, frames, roi, roiGraded?.canvas, lutTool.strength);
    roiPaintedRef.current = painted ? { gradedId: roiGraded?.id ?? null } : null;
    // Inherited rather than "visible": the photo's window may be hidden.
    if (canvas) canvas.style.visibility = painted ? "" : "hidden";
    if (imageCanvasRef.current) imageCanvasRef.current.style.visibility = painted ? "hidden" : "";
    // Of the crop, `frames` only moves the raster (the JSX): what is drawn goes by
    // the turns and mirrors.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roi, roiReady, roiGraded, lutTool.strength, quarterTurns, flipX, flipY, windowActive, hasImageRect]);
  useLayoutEffect(() => {
    roi?.store.pin(roi.key, lutTool.gradedRoi?.key, lutTool.roiGrading?.from);
  }, [roi, lutTool.gradedRoi, lutTool.roiGrading]);
  const roiRect = roi && frames && windowView ? roiRectInS2n(frames, roi.box) : null;

  // Paint the depth field into a display canvas with the SAME intrinsic dimensions
  // as the source canvas. This way the two canvases share identical
  // intrinsic-to-CSS scaling and stay pixel-aligned at any zoom.
  useLayoutEffect(() => {
    if (!depthMapVisible) return;
    const canvas = depthOverlayCanvasRef.current;
    const depthCanvas = depthFieldCanvasRef.current;
    if (!canvas || !depthCanvas || !transformedPreview) return;
    canvas.width = transformedPreview.width;
    canvas.height = transformedPreview.height;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(depthCanvas, 0, 0, canvas.width, canvas.height);
  }, [depthMapVisible, depthFieldVersion, depthFieldCanvasRef, transformedPreview, windowActive]);


  // Layers are stored in full-photo coords and converted to the current display
  // basis at render (displayLayers, below) — pad/crop changes need no imperative
  // layer remap, and undo/redo can't drift them.

  // Refit when the stage or photo orientation changes under a fixed
  // viewTransform (window resize, quarter-turn) — review F5. After
  // useCropTool's effects, which put the crop box into the new stage. Not on
  // every change of the crop: the wheel zooms the view by it.
  useEffect(() => {
    resetViewToFit(editorStateRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewportSize.width, viewportSize.height, discreteRotationDeg, hasPicture]);

  function handleReset() {
    if (!baseSnapshotRef.current) return;
    // The crop panel's Reset is about the geometry; a chosen LUT stays.
    recordState({ ...cloneState(baseSnapshotRef.current), lut: editorStateRef.current.lut });
    setMessage("");
  }

  // Save / export pipeline. buildSaveArgs assembles the full saveEditedImage
  // context from current state; the hook reads it through a ref so a backdoor
  // save after a transform runs against the latest state.
  const buildSaveArgs = (savePath) => ({
    savePath,
    sourcePath,
    // What the result is a version of. For a RAW that is the RAW, not the
    // preview the pixels came from — or the export comes out unlinked.
    originPath: saveBasePath,
    sourceImage,
    transformedPreview,
    rotationDeg,
    quarterTurns,
    freeAngle,
    flipX,
    flipY,
    normalizedCrop,
    canvasPad: editorState.canvas?.pad,
    canvasBg: editorState.canvas?.bg,
    canvasScrim: editorState.canvas?.scrim,
    canvasAspect: editorState.canvas?.aspect ?? null,
    canvasPhoto: editorState.canvas?.photo ?? null,
    canvasMockup: editorState.canvas?.mockup ?? null,
    layers,
    depthFieldCanvas: depthFieldCanvasRef.current,
    depthFeather,
    drawLayersToCtx: drawTextLayersOnCanvas,
    nativeSaveSourcePath: nativeSaveSourcePathRef.current,
    isLayerRenderable: (layer) => isTextLayer(layer) || isStickerLayer(layer) || isOverlayLayer(layer),
    gradeContent: lutTool.grader(),
  });
  const { saving, executeSaveRef, handleExport, handleQuickSave } = useEditorSave({
    saveBasePath,
    buildSaveArgs,
    canSave: () => !!(cropRect && imageRect),
    quickSavePathRef,
    onSaveComplete,
    pushToast,
    t,
    onSaveStart: () => setMessage(""),
    joinFolder: folderJoin.joinFolder,
  });

  // P1 split works on the plain photo: layers and canvas margins need the
  // composited path (docs/split-carousel-plan.md, P2).
  const splitBlockedBy = (currentLayers, canvas) => (
    currentLayers.length > 0 || canvasActive(canvas) || canvas?.scrim ? t("split.layersBlocked") : null
  );
  const splitBlockedReason = splitBlockedBy(layers, editorState.canvas);
  const splitExport = useSplitExport({
    saveBasePath, sourcePath, sourceImageRef, nativeSaveSourcePathRef, editorStateRef,
    getGrader: lutTool.grader,
    getCount: () => splitToolRef.current.count,
    getBlockedReason: () => splitBlockedBy(currentLayerHead(), editorStateRef.current.canvas),
    pushToast, t,
    // No path: App refreshes the gallery; the split hook raises its own toast.
    onSaveComplete: () => onSaveComplete?.(),
    joinFolder: folderJoin.joinFolder,
  });
  // The panel's button and Enter go by the same value.
  const splitCanExport = canExportSplit({
    blockedReason: splitBlockedReason, region: splitTool.rect, count: splitTool.count, exporting: splitExport.exporting,
  });
  const splitExportRef = useRef(null);
  splitExportRef.current = (outputDir = splitOutputDir, subfolder = splitSubfolder) => splitExport.exportSplit({ outputDir, subfolder });
  const splitExportingRef = useRef(false);
  splitExportingRef.current = splitExport.exporting;
  // Destination as of the latest render, for the e2e backdoor (its effect
  // does not re-run on destination changes).
  const splitDestRef = useRef(null);
  splitDestRef.current = { outputDir: splitOutputDir, subfolder: splitSubfolder };
  async function chooseSplitFolder() {
    const dir = await api.pickDirectory({ defaultPath: resolveSplitOutputDir(saveBasePath, splitOutputDir, false) || undefined });
    if (!dir) return;
    setSplitDirPref(dir);
    setSplitDirSeen(dir);
  }

  // Frame presets — their own module so EditorOverlay stays the orchestrator.
  // Presets are generated on the cropped/transformed photo and applied as
  // editable layers + canvas margins (unified canvas model).
  const frameTool = useFrameTool({
    active: tool === "frame",
    item,
    transformedPreview,
    normalizedCrop,
  });
  // Fresh handle to the frame tool for the e2e backdoor (frameTool is a new
  // object each render; the backdoor effect's deps don't track it).
  const frameToolRef = useRef(null);
  frameToolRef.current = frameTool;

  // The ratio and the photo's corners and shadow as the last template set
  // them. A template that says nothing about one keeps the user's own, but
  // not another template's: from a 9:16 story to an info bar, the story's
  // ratio goes. Compared by value, so a slider moved since makes it the user's.
  const presetCanvasRef = useRef({});
  function keptCanvas(res, key) {
    if (res[key] !== undefined) return res[key];
    const cur = editorStateRef.current.canvas?.[key] ?? null;
    const fromPreset = presetCanvasRef.current;
    if (key in fromPreset && JSON.stringify(fromPreset[key] ?? null) === JSON.stringify(cur)) return null;
    return cur;
  }

  // Apply a frame preset (`res` from generatePresetLayers) or clear it (res=null)
  // as ONE atomic history entry: set canvas margins/bg/scrim AND replace the
  // preset's layers (keeping the user's own, re-expressed into the new basis)
  // together, so a single undo reverses the whole preset. Crop and zoom/offset
  // stay untouched — the composed output view wraps the CROPPED photo. Sets
  // layerBasisRef so the basis-sync effect treats the fresh head as current.
  // `relayout`: the same template laid out again on a changed canvas: what the
  // template itself set (presetCanvasRef) stays as it was.
  function setCanvasPreset(res, { relayout = false } = {}) {
    const s = editorStateRef.current;
    const nextPad = res ? res.pad : { top: 0, right: 0, bottom: 0, left: 0 };
    const nextState = res
      ? { ...s, canvas: { pad: res.pad, bg: res.bg, scrim: null, aspect: keptCanvas(res, "aspect"), photo: keptCanvas(res, "photo"), mockup: res.mockup ?? null } }
      : { ...s, canvas: { ...s.canvas, pad: nextPad, bg: null, scrim: null, aspect: null, photo: null, mockup: null } };
    if (!relayout) {
      presetCanvasRef.current = res
        ? Object.fromEntries(PRESET_CANVAS_KEYS.filter((k) => res[k] !== undefined).map((k) => [k, res[k]]))
        : {};
    }
    // Layers are full-photo coords, basis-independent — the user's own layers
    // stay put; the preset's generated layers already arrive in full-photo coords.
    // Re-applying a preset REPLACES the previous preset's layers (don't stack).
    const cur = currentLayerHead().filter((l) => !l.fromPreset);
    if (res?.stickerImages) {
      for (const [src, img] of res.stickerImages) stickerImageCache.set(src, img);
    }
    // Apply state + layers live, then commit a single combined (atomic) entry.
    const presetOverlay = res?.scrim
      ? createOverlayLayer({ ...res.scrim, sourceLabel: t("text.overlayLayer"), fromPreset: true })
      : null;
    applyState(nextState);
    // The preset scrim used to be canvas metadata beneath every layer. Keep
    // that visual order, but represent it as a normal editable stack item.
    applyLayers(res ? [...(presetOverlay ? [presetOverlay] : []), ...cur, ...res.layers] : cur);
    commitCurrent();
    resetViewToFit(nextState);
    setTool("frame");
  }

  // A template's layers with its colours changed where they would not read on
  // the background it is laid out on (a saved template's dark text on a dark
  // blurred photo, a built-in's dark ink on the black the user picked), so
  // they land in the same step as the template.
  async function withReadableColors(res) {
    const adapted = await adaptFrameColors(res.layers, {
      pad: res.pad, bg: res.bg, aspect: keptCanvas(res, "aspect"), photo: keptCanvas(res, "photo"), mockup: res.mockup ?? null,
    });
    return adapted ? { ...res, layers: adapted } : res;
  }

  async function applyFramePreset(tpl) {
    const res = await frameToolRef.current?.generatePresetLayers?.(tpl);
    if (!res) return;
    setCanvasPreset(await withReadableColors(res));
  }

  function clearFramePreset() {
    setCanvasPreset(null);
  }

  // The template whose layers the frame has now, by the id they carry (so
  // after an undo it is the one on screen); null when it has none.
  function currentPreset() {
    const id = currentLayerHead().find((l) => l.fromPreset && l.presetId)?.presetId;
    return id ? frameToolRef.current?.templates?.find((t) => t.id === id) || null : null;
  }

  // The canvas changing shape under a template (another ratio, camera, fit,
  // way of holding it): its text and logos are laid out again on the new
  // canvas, with the margins, background and photo style as they are now, so
  // nothing is left off it, in colours that read on that background. Edits
  // made to those layers go with the old layout. Without a template, just
  // the change.
  async function relayoutCanvas(patch) {
    const s = editorStateRef.current;
    const tpl = currentPreset();
    if (!tpl || !previewContentRect) {
      recordCanvas(patch);
      return;
    }
    const canvas = { ...s.canvas, ...patch };
    // The margins back in the template's unit: a built-in's layout reference
    // as laid out now (its camera's, when it has one), a saved template's the
    // photo's short edge.
    const unit = isUserTemplate(tpl) ? 1 : templateLayoutUnit(
      { ...tpl, canvas: { ...tpl.canvas, mockup: s.canvas?.mockup ?? undefined } },
      previewContentRect.width, previewContentRect.height,
    );
    const pad = Object.fromEntries(Object.entries(s.canvas?.pad || {}).map(([edge, v]) => [edge, (v || 0) / unit]));
    const res = await frameToolRef.current?.generatePresetLayers?.({
      ...tpl,
      canvas: {
        ...tpl.canvas, pad, aspect: canvas.aspect ?? null, photo: canvas.photo ?? null,
        ...(canvas.bg ? { bg: canvas.bg } : {}),
        ...(tpl.canvas?.mockup && canvas.mockup ? { mockup: canvas.mockup } : {}),
      },
    });
    if (res) setCanvasPreset(await withReadableColors(res), { relayout: true });
    else recordCanvas(patch);
  }

  // Another camera or way of holding it: laid out again. The display's
  // corners, the camera's exposure and reflection move nothing: just the
  // change (`live` mid-drag, recorded on release).
  function changeMockup(patch, { live = false } = {}) {
    const s = editorStateRef.current;
    const cur = s.canvas?.mockup;
    if (!cur) return;
    const mockup = { ...cur, ...patch };
    if (Object.keys(patch).every((key) => key === "exposure" || key === "reflection" || key === "radius")) {
      const next = { ...s, canvas: { ...s.canvas, mockup } };
      if (live) applyState(next);
      else recordState(next);
      return;
    }
    relayoutCanvas({ mockup });
  }

  const {
    placePersonalLogo, placeCameraLogo, chooseCameraLogo, addFrameText, saveFrameTemplate, adaptFrameColors,
    logoDropActive, handleLogoDrop, handleLogoDragOver, handleLogoDragLeave,
  } = useFramePlacement({
    transformedPreview, normalizedCrop, editorStateRef, layersRef, stickerImageCache, frameToolRef,
    commitLayers, setSelectedIds, setTool, pushToast, t,
  });

  // e2e backdoor (editorTestApi.js): the handles are passed fresh each render.
  useEditorTestApi(open, {
    executeSaveRef, previewReady: !!previewSource, resetItemRef, itemKey, baseSnapshotRef, sourceImageRef,
    addTextLayer, applyText: handleTextApply, commitLayers, loadDepthFromPath, layers, tool, setTool,
    editorState, editorStateRef, layersRef, cropRect, displayLayers, selectedIds, historyIndexRef, historyRef,
    imageRect, screenOutputRect, screenOutputView, viewTransform: shownTransform, placement, viewportSize,
    commitAspect, applyCanvasPad, clearFramePreset, applyFramePreset, frameToolRef,
    deleteLayer: handleDeleteLayer, moveLayer: handleMoveLayer, selectLayers, undo: handleUndo, redo: handleRedo,
    lutTool, sourcePath, imageCanvasRef, roi, roiCanvasRef, roiPaintedRef, frames,
    splitToolRef, splitDestRef, splitExportingRef, splitExportRef, saveBasePath,
  });

  function handleApply() {
    flushLayerCommit();
    if (!sourceImage || !cropRect || !imageRect) return;
    const normalized = normalizedCrop;
    if (!normalized) return;

    // Re-base layers to the baked photo BEFORE the source swaps: the cropped
    // content becomes the new full photo, so full-photo coords are re-expressed
    // relative to the crop sub-rect (review F4). The margins are discarded.
    const bakedLayers = layersToDisplay(currentLayerHead(), transformedPreview, normalized, null);

    // The crop cut out of the full-resolution source becomes the working picture.
    const cropped = bakeCrop(sourceImage, { cropRect, imageRect, discreteRotationDeg, flipX, flipY, freeAngle });
    promoteBakedSource(cropped, t("overlay.applied"));
    applyLayers(bakedLayers); // history was just wiped; initial-snapshot effect will record it
  }

  // A surface layer (ui/layers.js): Escape closes the editor unless a field
  // has the focus or something is open over the editor (a dialog, a picker,
  // Settings), and then the editor's shortcuts stand aside too.
  const editorLayer = useLayer(open, { kind: "surface", z: Z.editor, escapeFromFields: false, onEscape: () => onClose?.() });

  // Shortcut handlers are effect events: they read whatever state is current
  // when a key arrives, while the listener itself is bound once per open.
  const onEditorKeyDown = useEffectEvent((event) => {
    if (event.defaultPrevented) return;
    if (!ownsKeys(editorLayer)) return;
    if (shouldIgnoreKey(event)) return;
    // Space or Return on a button the keyboard focused presses that button:
    // not Apply, and no hand tool. Only a button in the editor: focus left
    // behind it on the page is not where the user is.
    if (keyPressesControl(event, editorRootRef.current)) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      if (event.shiftKey) handleRedo();
      else handleUndo();
      return;
    }
    // Save (⌘S unless rebound in Settings → Keyboard Shortcuts).
    if (matchShortcut(event, ["editor"])?.id === "editor.save") {
      event.preventDefault();
      void handleQuickSave();
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "c" && layerTool && selectedIds.size > 0) {
      event.preventDefault();
      copySelection();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "v" && layerTool) {
      event.preventDefault();
      pasteClipboard();
      return;
    }
    if ((event.key === "Delete" || event.key === "Backspace") && layerTool && selectedIds.size > 0) {
      event.preventDefault();
      deleteSelection();
      return;
    }
    if (event.key === "Enter" && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
      event.preventDefault();
      if (tool !== "split") handleApply();
      else if (splitCanExport) void splitExportRef.current?.();
    }
    if (event.key === " ") {
      setSpacePressed(true);
    }
  });
  const onEditorKeyUp = useEffectEvent((event) => {
    if (shouldIgnoreKey(event)) return;
    if (event.key === " ") {
      setSpacePressed(false);
    }
  });
  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event) => onEditorKeyDown(event);
    const handleKeyUp = (event) => onEditorKeyUp(event);
    // Let go of in another window, or after the editor closed, Space says nothing:
    // it would go on moving the view, and keep the pointer from the sticker's box.
    const releaseSpace = () => setSpacePressed(false);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", releaseSpace);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", releaseSpace);
      releaseSpace();
    };
  }, [open]);

  if (!open) return null;

  const edited = !stateEquals(editorState, baseSnapshotRef.current || BASE_STATE);
  const dimsLabel = (() => {
    if (!sourceImage || !imageRect) return null;
    // Scale between screen and source pixels: quarter turns only — the free
    // angle is a rotation about the crop centre and does not change scale.
    const radians = (discreteRotationDeg * Math.PI) / 180;
    const absCos = Math.abs(Math.cos(radians));
    const absSin = Math.abs(Math.sin(radians));
    const { width: sourceWidth, height: sourceHeight } = getSourceDimensions(sourceImage);
    const nativeWidth = sourceWidth * absCos + sourceHeight * absSin;
    const scale = nativeWidth / imageRect.width;
    const dims = `${sourceWidth} × ${sourceHeight}`;
    if (tool === "split" && splitTool.rect && splitSourceDims) {
      const panelW = Math.round((splitTool.rect.width * splitSourceDims.width) / splitTool.count);
      const panelH = Math.round(splitTool.rect.height * splitSourceDims.height);
      return `· ${dims} · ${t("overlay.tools.split")} ${splitTool.count} × ${panelW} × ${panelH}`;
    }
    if (!showCropUi || !cropRect) return `· ${dims}`;
    const cropW = Math.round(cropRect.width * scale);
    const cropH = Math.round(cropRect.height * scale);
    return `· ${dims} · Crop ${cropW} × ${cropH}`;
  })();
  // Switching tools resets the depth-map debug overlay for every tool except
  // text (which owns the depth toggle).
  const selectTool = (next) => {
    setTool(next);
    if (next !== "text") setDepthMapVisible(false);
    // Text and Frame each edit their own layers: a selection that belongs to
    // the other tool is dropped on the way in.
    if (next === "text" || next === "frame") {
      const frame = next === "frame";
      setSelectedIds((ids) => new Set([...ids].filter((id) => isFrameLayer(layersRef.current.find((l) => l.id === id)) === frame)));
    }
  };

  return (
    <LayerScope layer={editorLayer}>
    <div
      ref={editorRootRef}
      className="fixed inset-0 flex flex-col bg-app text-text"
      style={{ zIndex: Z.editor }}
      data-layer="editor"
      onDragOver={handleLogoDragOver}
      onDragLeave={handleLogoDragLeave}
      onDrop={handleLogoDrop}
    >
      {/* The drop hint sits over the stage and the ruler: zIndex 60 inside the editor's own stacking context. */}
      {logoDropActive && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-app/60" style={{ zIndex: 60 }} data-logo-drop-hint="true">
          <div className="rounded-xl border border-dashed border-border bg-chrome px-6 py-4 text-[13px] text-text shadow-overlay">
            {t("border.dropLogo")}
          </div>
        </div>
      )}
      <EditorHeader
        sourceLabel={sourceLabel}
        edited={edited}
        dimsLabel={dimsLabel}
        saving={saving}
        exportDisabled={saving || loadState !== "ready"}
        onExport={handleExport}
        folder={fileSaveFolder}
        addToFolder={folderJoin.addToFolder}
        onAddToFolderChange={folderJoin.setAddToFolder}
        onClose={onClose}
        t={t}
      />

      <div
        ref={viewportRef}
        data-editor-viewport="true"
        className="relative min-h-0 flex-1 overflow-hidden bg-app"
        style={{ cursor: spacePressed && beginPan ? "grab" : activeInteraction === "rotate" ? "crosshair" : panning ? "grabbing" : "default" }}
        onPointerDown={spacePressed ? beginPan : undefined}
        onPointerMove={viewportPointerMove}
        onPointerUp={viewportPointerEnd}
        onPointerCancel={viewportPointerEnd}
      >
        {/* Nothing drawn yet: the catalog's preview stands in, dimmed. */}
        {loadState === "loading" || lutSource.rendering ? (
          <EditorLoading
            previewPath={imageRect ? null : item?.preview_hd_path || item?.image_preview_hd_path || item?.image_preview_path || item?.preview_path || null}
            viewportSize={viewportSize}
            over={windowView?.contentRect || screenImageRect}
            label={isRaw && awaitingSource ? t("overlay.renderingRaw")
              : lutSource.rendering || (lutSource.sourceOverride && !sourceBaked) ? t("lut:base.rendering")
              : t("overlay.loading")}
            hint={isRaw && awaitingSource ? t("overlay.renderingRawHint") : null}
          />
        ) : null}
        {loadState === "error" ? <div className="absolute inset-0 grid place-items-center text-[13px] text-muted">{loadError || message || "Failed to load image"}</div> : null}

        {imageRect ? (
          <>
            {windowView ? (
              <>
                {/* The output (Text, Frame, LUT): a clipping window showing the
                    CROPPED photo, with a frame inset by the margins in a
                    bg-filled output canvas — mirrors exactly what saveImage
                    renders. */}
                {!framed ? null : bgUsesPhoto(editorState.canvas?.bg) ? (
                  <FrameBackgroundCanvas
                    rect={windowView.rect}
                    contentRect={windowView.contentRect}
                    bg={editorState.canvas?.bg}
                    photoStyle={editorState.canvas?.photo}
                    userPad={editorState.canvas?.pad}
                    source={transformedPreview}
                    srcRect={previewContentRect}
                  />
                ) : (
                  <div
                    className="absolute"
                    style={{
                      left: `${windowView.rect.x}px`, top: `${windowView.rect.y}px`,
                      width: `${windowView.rect.width}px`, height: `${windowView.rect.height}px`,
                      background: bgToCss(editorState.canvas?.bg),
                    }}
                  />
                )}
                <div
                  className="absolute overflow-hidden"
                  data-frame-photo={framed ? "true" : undefined}
                  style={{
                    left: `${windowView.contentRect.x}px`, top: `${windowView.contentRect.y}px`,
                    width: `${windowView.contentRect.width}px`, height: `${windowView.contentRect.height}px`,
                    ...(framed ? photoStyleCss(editorState.canvas?.photo, Math.min(windowView.contentRect.width, windowView.contentRect.height)) : {}),
                    ...(mockupHasPhoto ? { visibility: "hidden" } : {}),
                    cursor: photoCursor,
                  }}
                  // In Text and Frame the layers' canvas is over it, with its own.
                  onPointerDown={beginPan}
                  onDoubleClick={onPhotoDoubleClick}
                >
                  <div
                    className="absolute inset-0"
                    style={freeAngle ? { transform: `rotate(${freeAngle}deg)` } : undefined}
                  >
                    <canvas
                      ref={imageCanvasRef}
                      className="absolute block select-none"
                      style={{
                        left: `${windowView.photoRect.x - windowView.contentRect.x}px`,
                        top: `${windowView.photoRect.y - windowView.contentRect.y}px`,
                        width: `${windowView.photoRect.width}px`,
                        height: `${windowView.photoRect.height}px`,
                      }}
                    />
                    {/* Its pixels, and whether it or the preview is seen, are the
                        layout effect's. */}
                    {roiRect && (
                      <canvas
                        ref={roiCanvasRef}
                        data-roi="true"
                        className="pointer-events-none absolute block select-none"
                        style={{
                          left: `${windowView.photoRect.x - windowView.contentRect.x + roiRect.x * windowView.photoRect.width}px`,
                          top: `${windowView.photoRect.y - windowView.contentRect.y + roiRect.y * windowView.photoRect.height}px`,
                          width: `${roiRect.w * windowView.photoRect.width}px`,
                          height: `${roiRect.h * windowView.photoRect.height}px`,
                        }}
                      />
                    )}
                    {depthMapVisible && depthFieldImageRef.current && (
                      <canvas
                        ref={depthOverlayCanvasRef}
                        className="pointer-events-none absolute block select-none"
                        style={{
                          left: `${windowView.photoRect.x - windowView.contentRect.x}px`,
                          top: `${windowView.photoRect.y - windowView.contentRect.y}px`,
                          width: `${windowView.photoRect.width}px`,
                          height: `${windowView.photoRect.height}px`,
                          opacity: 0.7,
                        }}
                      />
                    )}
                  </div>
                </div>
                {framed && mockupAsset && (
                  <MockupCanvas
                    rect={windowView.rect}
                    contentRect={windowView.contentRect}
                    spec={editorState.canvas.mockup}
                    source={transformedPreview}
                    srcRect={previewContentRect}
                    freeAngle={freeAngle}
                  />
                )}
              </>
            ) : (
              /* Rotating image layer — only the image rotates */
              <div
                className="absolute inset-0"
                style={(() => {
                  // Split: the photo turns about the REGION centre, matching the
                  // export (region cut as one crop with the free angle, then sliced).
                  const origin = tool === "split" ? splitCenter : cropCenter;
                  return origin ? { transform: `rotate(${freeAngle}deg)`, transformOrigin: `${origin.x}px ${origin.y}px` } : undefined;
                })()}
              >
                <canvas
                  ref={imageCanvasRef}
                  className="absolute block select-none"
                  style={{
                    left: `${screenImageRect.x}px`,
                    top: `${screenImageRect.y}px`,
                    width: `${screenImageRect.width}px`,
                    height: `${screenImageRect.height}px`,
                    cursor: photoCursor,
                  }}
                  onPointerDown={beginPan}
                  onDoubleClick={onPhotoDoubleClick}
                />

                {/* Show depth map (debug overlay) — a canvas mirror of the source canvas.
                    Same intrinsic dimensions, same CSS rect, same parent transform → the two
                    share an identical compositor box and stay pixel-aligned at any zoom. */}
                {depthMapVisible && depthFieldImageRef.current && (
                  <canvas
                    ref={depthOverlayCanvasRef}
                    className="pointer-events-none absolute block select-none"
                    style={{
                      left: `${screenImageRect.x}px`,
                      top: `${screenImageRect.y}px`,
                      width: `${screenImageRect.width}px`,
                      height: `${screenImageRect.height}px`,
                      opacity: 0.7,
                    }}
                  />
                )}
              </div>
            )}

            {/* Layer stack — text groups + depth layers, in user-defined order.
                Wrappers use zIndex: auto so DOM order = paint order; later siblings paint on top.
                The side panel (z=20) and crop overlay (z=10) stay above the entire stack
                regardless of how many layers the user adds. */}
            {layerTool && (
              <div className="absolute inset-0 isolate">
                <TextCanvas
                  layers={displayLayers}
                  selectedIds={selectedIds}
                  imageRect={screenOutputRect || screenImageRect}
                  overlayRect={screenOutputView?.contentRect || screenImageRect}
                  depthMaskGeom={depthMaskGeometry(windowView, normalizedCrop)}
                  onSelectionChange={setSelectedIds}
                  onLayersChange={applyLayersDisplay}
                  onLayersCommit={commitCurrent}
                  isLocked={(layer) => isFrameLayer(layer) !== (tool === "frame")}
                  tool={tool}
                  depthFieldCanvas={depthFieldCanvasRef.current}
                  depthFieldVersion={depthFieldVersion}
                  depthFeather={depthFeather}
                  backgroundPanRect={screenOutputView?.contentRect || screenImageRect}
                  onBackgroundPointerDown={beginOutputViewPan}
                  onBackgroundDoubleClick={onPhotoDoubleClick}
                />
              </div>
            )}

            {/* The active feature tool's canvas overlay (manifest
                `editorTool.overlay`): today the Sticker tool's drag-to-draw
                marquee that limits subject detection to a sub-rect when
                VisionKit can't find the subject in the full frame. With Space
                held it lets the pointer through to the photo (pointer-events is
                inherited), which moves the view. */}
            {ActiveOverlay && imageRect && (
              <div className={spacePressed ? "pointer-events-none" : undefined} onDoubleClick={onPhotoDoubleClick}>
                <ActiveOverlay imageRect={screenImageRect} tool={featureTools[tool]} />
              </div>
            )}

            {showCropUi && (
              <CropOverlay
                cropRect={cropRect}
                viewportSize={viewportSize}
                onBeginResize={beginCropResize}
              />
            )}

            {tool === "split" && splitTool.rectPx && (
              <SplitOverlay
                rect={splitTool.rectPx}
                count={splitTool.count}
                viewportSize={viewportSize}
                onBeginResize={splitTool.beginResize}
                onBeginMove={splitTool.beginMove}
              />
            )}
          </>
        ) : null}


        <div className="pointer-events-none absolute right-3 top-1/2 z-20 flex -translate-y-1/2 items-center gap-3">
          <PanelChrome width={PANEL_WIDTH}>
            {tool === "crop" ? (
              <CropPanel
                t={t}
                aspectKey={aspectKey}
                onCommitAspect={commitAspect}
                quarterTurns={quarterTurns}
                flipX={flipX}
                flipY={flipY}
                onCommitTransform={(patch) => {
                  flushZoomSlider(); // the turn keeps the zoom: an arrow key still held on the slider is its own step
                  commitTransform(patch);
                }}
                imageZoom={imageZoom}
                minZoom={getMinZoomForCrop(cropRect, transformedPreview, placement, freeAngle)}
                // Live while the slider drags, one undo step when it is let
                // go (or a key press ends): recording every step filled the
                // 80-step history in one drag.
                onZoomChange={(value) => {
                  if (!transformedPreview || !placement) return;
                  if (!zoomSliderMovedRef.current) {
                    flushWheelCommit?.(); // a pending wheel zoom is its own step (F8)
                    zoomSliderMovedRef.current = true;
                  }
                  applyState(clampImagePlacement(
                    { ...editorStateRef.current, imageZoom: value },
                    transformedPreview,
                    placement,
                  ));
                }}
                onZoomCommit={flushZoomSlider}
                onReset={handleReset}
                canReset={loadState === "ready"}
                onUndo={handleUndo}
                canUndo={historyIndex > 0}
                onRedo={handleRedo}
                canRedo={historyIndex >= 0 && historyIndex < history.length - 1}
                onApply={handleApply}
                canApply={loadState === "ready"}
              />
            ) : layerTool ? (
              <TextPanel
                layers={displayLayers}
                selectedIds={selectedIds}
                onLayersChange={commitLayersDisplay}
                onLayersCoalesced={commitLayersCoalescedDisplay}
                onSelectionChange={setSelectedIds}
                onApply={handleTextApply}
                onReset={layerReset}
                onUndo={handleUndo}
                onRedo={handleRedo}
                canUndo={historyIndex > 0}
                canRedo={historyIndex >= 0 && historyIndex < history.length - 1}
                onDeleteLayer={handleDeleteLayer}
                hasSceneDepth={!!depthSourcePath}
                depthGenerating={depthGenerating}
                depthError={depthError}
                onComputeDepth={handleComputeDepth}
                onClearDepth={handleClearDepth}
                depthFeather={depthFeather}
                onDepthFeatherChange={setDepthFeather}
                depthMapVisible={depthMapVisible}
                onToggleDepthMap={setDepthMapVisible}
                depthModel={depthModel}
                onPickDepthModel={handlePickDepthModel}
                onResetDepthModel={handleResetDepthModel}
                framePresets={frameTool.templates}
                frameThumbs={frameTool.thumbs}
                frameCellAspect={frameTool.cellAspect}
                onApplyPreset={applyFramePreset}
                onClearPreset={clearFramePreset}
                onSaveTemplate={saveFrameTemplate}
                onRenameTemplate={(id, name) => frameTool.renameTemplate(id, name)}
                onDuplicateTemplate={(id, name) => frameTool.duplicateTemplate(id, name)}
                onDeleteTemplate={(id) => frameTool.deleteTemplate(id)}
                mode={tool}
                onAddFrameInfo={(key, tokenSource) => addFrameText({
                  text: frameTool.resolveSource(tokenSource), tokenSource, secondary: key === "lens_model" || key === "exif",
                })}
                onAddFrameText={() => addFrameText({ text: t("frame.newText") })}
                onPlaceLogo={(logo) => placePersonalLogo(logo)}
                cameraLogo={frameTool.cameraLogo}
                onPlaceCameraLogo={(mark) => placeCameraLogo(mark)}
                onChooseCameraLogo={(logo, scope) => chooseCameraLogo(logo, scope)}
                canvasPad={editorState.canvas?.pad}
                canvasBg={editorState.canvas?.bg}
                canvasAspect={editorState.canvas?.aspect ?? null}
                canvasPhoto={editorState.canvas?.photo ?? null}
                bgPalette={transformedPreview ? photoPalette(transformedPreview, previewContentRect) : null}
                onCanvasPad={(patch) => {
                  // Live (no history) while dragging the slider — keeps it smooth.
                  const s = editorStateRef.current;
                  applyCanvasPad({ ...s.canvas.pad, ...patch });
                }}
                onCanvasPadCommit={() => recordState(editorStateRef.current)}
                onCanvasBg={(nextBg, { live = false } = {}) => {
                  const s = editorStateRef.current;
                  // A slider mid-drag: show it, record on release.
                  if (live) {
                    applyState({ ...s, canvas: { ...s.canvas, bg: nextBg } });
                    return;
                  }
                  const patch = { bg: nextBg };
                  // A background made from the photo needs room to show: with
                  // no margin of the user's own yet, give it one, and the photo
                  // soft corners and a shadow so it sits on it. A canvas ratio
                  // doesn't count: it only widens one axis, and picking it
                  // before or after the background ends the same.
                  if (bgUsesPhoto(nextBg) && !bgUsesPhoto(s.canvas?.bg)) {
                    if (!hasPad(s.canvas?.pad)) patch.pad = { top: 0.08, right: 0.08, bottom: 0.08, left: 0.08 };
                    if (!s.canvas?.photo) patch.photo = { radius: 15, shadow: 45 };
                  }
                  recordCanvasReadable(patch);
                }}
                onCanvasAspect={(aspect) => relayoutCanvas({ aspect })}
                onCanvasPhoto={applyCanvasPhoto}
                onCanvasPhotoCommit={() => recordState(editorStateRef.current)}
                canvasMockup={mockupAsset ? editorState.canvas.mockup : null}
                mockupRotation={mockupAsset && previewContentRect
                  ? mockupRotation(mockupAsset, editorState.canvas.mockup, previewContentRect.width, previewContentRect.height)
                  : 0}
                onCanvasMockup={changeMockup}
                mockupMissing={frameTool.mockupMissing}
                styleBasis={displayScale(transformedPreview, normalizedCrop, layoutPad)}
              />
            ) : tool === "split" ? (
              <SplitPanel
                t={t}
                aspectKey={splitTool.aspectKey}
                customAspect={splitTool.custom}
                onCommitAspect={splitTool.commitAspect}
                count={splitTool.count}
                isAutoCount={splitTool.isAutoCount}
                onCommitCount={splitTool.commitCount}
                rect={splitTool.rect}
                previewSource={transformedPreview}
                sourceDims={splitSourceDims}
                onResetRegion={splitTool.resetRegion}
                outputDir={resolveSplitOutputDir(saveBasePath, splitOutputDir, splitSubfolder)}
                subfolder={splitSubfolder}
                onSubfolderChange={setSplitSubfolder}
                onChooseFolder={chooseSplitFolder}
                onUseOriginalFolder={splitOutputDir ? forgetSplitDir : null}
                folder={fileSaveFolder}
                addToFolder={folderJoin.addToFolder}
                onAddToFolderChange={folderJoin.setAddToFolder}
                blockedReason={splitBlockedReason}
                canExport={splitCanExport}
                exporting={splitExport.exporting}
                progress={splitExport.progress}
                onExport={() => splitExportRef.current?.()}
                onUndo={handleUndo}
                canUndo={historyIndex > 0}
                onRedo={handleRedo}
                canRedo={historyIndex >= 0 && historyIndex < history.length - 1}
              />
            ) : tool === "lut" ? (
              <Suspense fallback={null}>
                <LutPanel
                  tool={lutTool}
                  lut={editorState.lut}
                  base={lutTool.base}
                  onUndo={handleUndo}
                  canUndo={historyIndex > 0}
                  onRedo={handleRedo}
                  canRedo={historyIndex >= 0 && historyIndex < history.length - 1}
                />
              </Suspense>
            ) : tool === "sticker" ? (
              <div className="flex max-h-[calc(100vh-10rem)] flex-col overflow-hidden">
                <Suspense fallback={null}>
                  <StickerPanel
                    sourcePath={sourcePath}
                    sourceLabel={sourceLabel}
                    pushToast={pushToast}
                    region={stickerTool.region}
                    onClearRegion={stickerTool.clear}
                  />
                </Suspense>
              </div>
            ) : null}
            {/* Always mounted so data loads when editor opens, hidden when not active */}
            <div className={tool === "ai" ? "flex max-h-[calc(100vh-10rem)] flex-col" : "hidden"}>
              <AiRepaintPanel
                sourcePath={sourcePath}
                outputBasePath={saveBasePath}
                onCompareChange={setCompareState}
                compareState={compareState}
                onRepaintComplete={onSaveComplete}
                folder={folderJoin.folder}
                addToFolder={folderJoin.addToFolder}
                onAddToFolderChange={folderJoin.setAddToFolder}
                targetCollectionId={folderJoin.targetCollectionId}
              />
            </div>
          </PanelChrome>

          <ToolRail tool={tool} onSelect={selectTool} t={t} />
        </div>

        {showCropUi ? (
          <AngleRuler
            value={freeAngle}
            viewportWidth={viewportSize.width}
            viewportHeight={viewportSize.height}
            centerX={placement?.centerX ?? (CANVAS_SIDE_PADDING + Math.max(200, viewportSize.width - PANEL_WIDTH - PANEL_GAP - CANVAS_SIDE_PADDING * 2) / 2 - 26)}
            onChangeStart={beginAngleDrag}
            onChange={updateAngle}
            onChangeEnd={endAngleDrag}
          />
        ) : null}

        {/* Compare overlay rendered outside viewport */}
      </div>

      {compareState?.afterPath && sourcePath ? (
        <BeforeAfterCompare
          beforePath={sourcePath}
          afterPath={compareState.afterPath}
          layout={compareState.layout}
          onClose={() => setCompareState(null)}
          onLayoutChange={(layout) => setCompareState((s) => s ? { ...s, layout } : s)}
        />
      ) : null}
    </div>
    </LayerScope>
  );
}
