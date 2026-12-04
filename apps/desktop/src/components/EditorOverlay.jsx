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
import { getSourceDimensions, buildTransformedCanvas } from "./editor/render/canvasHelpers";
import { savedEdit, saveArgs } from "./editor/render/saveArgs";
import { bgUsesPhoto, photoRadiusPx } from "./editor/render/frameBackdrop";
import { depthMaskForView, depthPlacement, drawDepthField } from "./editor/render/depthProjection";
import { paintRoi, roiRectInS2n } from "./editor/render/roiRaster";
import ArtboardCanvas from "./editor/components/ArtboardCanvas";
import { mockupHidesPhoto, mockupRotation } from "./editor/render/mockupLayout";
import { templateLayoutUnit } from "./editor/render/frameRender";
import { isUserTemplate } from "./editor/frameUserTemplates";
import { createOverlayLayer } from "./editor/textState";
import { addLayers, changeLayers, orderLayers, patchLayers } from "./editor/layerEdits";
import { isFrameLayer } from "./editor/layerStack";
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
import { BASE_STATE, withGeometryOf } from "./editor/state/editorStateModel";
import { useEditDocument } from "./editor/state/useEditDocument";
import { useEditorView } from "./editor/state/useEditorView";
import { useEditorImage } from "./editor/state/useEditorImage";
import { useRoiRaster } from "./editor/state/useRoiRaster";
import { usePlainPreview } from "./editor/state/usePlainPreview";
import { useSettledPalette } from "./editor/state/useSettledPalette";
import { useTurns } from "./editor/state/useTurns";
import { useEditorViewport } from "./editor/state/useEditorViewport";
import { useEditorSave } from "./editor/state/useEditorSave";
import { useHeldOriginal } from "./editor/state/useHeldOriginal";
import { useCropTool } from "./editor/state/useCropTool";
import { initialSplitState, useSplitTool } from "./editor/state/useSplitTool";
import { canExportSplit, useSplitExport, resolveSplitOutputDir } from "./editor/state/useSplitExport";
import { useTextTool } from "./editor/state/useTextTool";
import { useLastTool } from "./editor/state/useLastTool";
import {
  baseViewFor, fitTransformFor, isWindowView, maxScaleFor, movesView, panViewBy, screenViewFor, shownTransformFor,
  showsFrame, viewKind, zoomViewBy,
} from "./editor/state/editorView";
import { editOf, minZoomOf } from "./editor/state/cropGestures";
import { useArtboardFit } from "./editor/state/useArtboardFit";
import { useCarriedCrop } from "./editor/state/useCarriedCrop";
import { useStickerImageCache } from "./editor/state/useStickerImageCache";
import { useLayoutEnv } from "./editor/state/useLayoutEnv";
import { useDepthModel } from "./editor/state/useDepthModel";
import { useRendition } from "./editor/state/useRendition";
import { depthAvailable, useSceneDepth } from "./editor/state/useSceneDepth";
import { useAddToFolder } from "../hooks/useAddToFolder";
import { usePref } from "../hooks/usePref";
import { Z } from "../ui";
import { POINTER_FOCUS_ATTR } from "../ui/buttonLike";
import { LayerScope, keyPressesControl, ownsKeys, useLayer } from "../ui/layers";
import { bool, text } from "../utils/prefs";
import { matchShortcut } from "../shortcuts/store";
import { geometryFromLegacy, makeFrames, mirrorGeometry, turnGeometry } from "../../shared/editGeometry.mjs";
import { enterAction, shouldIgnoreKey } from "./editor/keys";
import {
  PANEL_WIDTH,
  PANEL_GAP,
  CANVAS_SIDE_PADDING,
  canvasActive,
  canvasMockupAsset,
  canvasShapeEquals,
  effectiveCanvasPad,
  getContentDims,
  hasPad,
  layersToDisplay,
  layersFromDisplay,
  IDENTITY_VIEW_TRANSFORM,
  padEquals,
  styleBasisOf,
} from "./editor/imageMath";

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

// What a photo is opened with: all of it, and nothing on it. An edit that differs from
// it is Edited, and the crop panel's Reset goes back to its geometry.
const createInitialSnapshot = () => ({ ...BASE_STATE, split: initialSplitState() });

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
  const artboardRef = useRef(null);
  const editorRootRef = useRef(null);
  const panelRef = useRef(null);
  const depthOverlayCanvasRef = useRef(null);
  // The edit (cropGestures.editOf) the image scale slider began on, once it has moved
  // the photo in this gesture: its release records a step only then. The slider reports
  // a release on every key up and click, Cmd and Shift included, and recording the live
  // state there could cut off the redo steps.
  const zoomSliderFromRef = useRef(null);
  const bgLiveRef = useRef(false); // a slider shows a background that is no step yet
  // How the edit is looked at, which is no part of it.
  const editorView = useEditorView();
  const { cropView, cropViewRef, setCropView, artboardView, setArtboardView, stepWithView } = editorView;
  // What the edit's artboard is laid out with: useLayoutEnv's, below, as it is made of
  // the edit.
  const layoutEnvRef = useRef(null);
  // Unified undo/redo: ONE timeline over the transform state, the layer stack and the
  // depth's softness, so Cmd+Z and every panel Undo button reverse the same last action.
  const {
    edit, editRef, geometryRef, edited: editIsEdited,
    editorState, editorStateRef,
    layers, layersRef,
    depthFeather, depthFeatherRef, setDepthFeather,
    history, historyIndex, historyRef, historyIndexRef, baseSnapshotRef,
    end: endEdit, seed: seedEdit, setPhoto: setEditedPhoto, getProblems: getDocumentProblems, blobs,
    copyLayers, getCopiedLayers,
    mapHistory, apply: applyState, applyLayers, record: recordState, recordGeometry, commitCurrent,
    commitLayers, commitLayersCoalesced, resetPhotoLayers, flushLayerCommit,
    undo: rawHandleUndo, redo: rawHandleRedo,
  } = useEditDocument(editorView, { envRef: layoutEnvRef });
  const [spacePressed, setSpacePressed] = useState(false);
  const [viewPanning, setViewPanning] = useState(false); // for the cursor, and what waits for its end
  const [tool, setTool] = useState("crop");
  // The two tools that edit layers on the composed canvas: Text (what is
  // written on the photo) and Frame (the frame around it).
  const layerTool = tool === "text" || tool === "frame";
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
    moveLayer: handleMoveLayer, deleteLayer: handleDeleteLayer, addText,
    addTextLayer, selectLayers, copySelection, pasteClipboard, deleteSelection,
  } = useTextTool({ layers, layersRef, commit: commitLayers, copyLayers, getCopiedLayers, displayBasisRef });
  // RAW originals (.cr3/.3fr/…) can't be decoded by the renderer or sharp, so
  // edit from the HD preview: the camera's embedded JPEG, made when first
  // needed (one the lightbox already made is reused). Where that JPEG is
  // smaller than the RAW (a Fuji GFX embeds 4000×3000 of 11648×8735), a
  // full-size render replaces it, so a save keeps the RAW's pixels
  // (useRawEditSource). Wait for both rather than start on the thumbnail, so
  // edits aren't laid out on a 512px image; fall back to the HD, then the
  // thumbnail, if they fail.
  // The save target still derives from the original path (saveBasePath) →
  // a copy is offered next to the source file as <stem>_edited.jpg, not in the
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
  const lastToolRef = useLastTool(tool, toolOwner);
  // Changes of the frame wait for different things (logos, fonts, a LUT's grade): they
  // are made in the order they were asked for, so a later choice is what stays. One
  // still waiting is not made any more after an undo, a Clear or another tool, on
  // another photo, or once the editor is closed.
  const frameTurns = useTurns(toolOwner);
  // The LUT tool grades a RAW on its own render of it (useLutSource): once
  // the tool is opened on a RAW, that render stands in for the picture.
  const lutSource = useLutSource({ open, active: tool === "lut", item, isRaw, available: lutAvailable });
  const sourceOverrideRef = useRef(null);
  sourceOverrideRef.current = lutSource.sourceOverride;
  const sourcePath = awaitingSource ? null : (isRaw
    ? (lutSource.sourceOverride || rawEditSource || rawHdPath || item?.image_preview_path || item?.preview_path)
    : item?.image_path) || item?.image_preview_path || item?.raw_preview_path || null;
  const saveBasePath = item?.image_path || sourcePath;
  // Once the photo is overwritten its pixels are read from the copy held of it
  // as it was. sourcePath goes on saying which picture is open: that one is in
  // memory, and changing it would load it again and drop the edit.
  const original = useHeldOriginal(toolOwner);
  const pixelPath = original.copyPath || sourcePath;
  // Image load lives in its own hook.
  const { sourceImage, previewSource, loadState, loadError, sourceImageRef, sourceVersion } = useEditorImage({
    open,
    sourcePath,
    waiting: awaitingSource,
    decodeErrorLabel: t("overlay.decodeError"),
    missingSourceLabel: t("overlay.noSource"),
  });
  // Scene depth: how near each part of the photo is, for layers that go behind
  // something. One field per picture, worked out by a model (Depth Anything V2).
  const rendition = useRendition({ open: open && depthAvailable(), sourcePath });
  const {
    field: depthField,
    generating: depthGenerating,
    error: depthError,
    setError: setDepthError,
    mapVisible: depthMapVisible,
    setMapVisible: setDepthMapVisible,
    compute: handleComputeDepth,
    clear: handleClearDepth,
    adoptField: adoptDepthField,
  } = useSceneDepth({ open, itemKey, sourcePath: pixelPath, rendition, photoChangedLabel: t("text.depth.photoChanged") });

  // Decoded sticker images for the layer renderer — the editor core's: layers
  // carry stickers whether or not the sticker feature is present.
  const stickerImageCache = useStickerImageCache(layers);

  const { depthModel, pickDepthModel: handlePickDepthModel, resetDepthModel: handleResetDepthModel } =
    useDepthModel({ onComputeDepth: handleComputeDepth, onError: setDepthError });

  // A RAW is edited from a picture made of it (its HD preview, a render in a
  // cache); the title names the RAW, not that file.
  const sourceLabel = (isRaw ? fileName(item?.image_path) : null) || fileName(sourcePath) || item?.stem || "Selected asset";
  const {
    aspectKey,
    freeAngle,
    quarterTurns,
    flipX,
    flipY,
  } = editorState;
  const discreteRotationDeg = quarterTurns * 90;
  const showCropUi = tool === "crop";
  // What the tool shows of the edit (editorView.js). Text, Frame and LUT show what
  // is saved, the cropped content in its margins (LUT without the layers); every
  // other view is the plain crop-space photo.
  const view = viewKind(tool);
  // Full-resolution photo size in the split region's basis (after quarter turns).
  const splitSourceDims = useMemo(() => {
    if (!sourceImage) return null;
    const { width, height } = getSourceDimensions(sourceImage);
    return quarterTurns % 2 ? { width: height, height: width } : { width, height };
  }, [sourceImage, quarterTurns]);

  // The text panel's Reset: what is on the photo goes, the frame and the depth stay. So
  // does the softness, as long as there is a slider for it. Without a depth there is none,
  // and Edited would be lit by something the panel has no control for.
  function resetText() {
    dropFrameChanges();
    resetPhotoLayers({ keepFeather: !!depthField });
    setSelectedIds(new Set());
  }

  function currentLayerHead() {
    return layersRef.current || [];
  }

  function getFitTransformForState(state) {
    return fitTransformFor(view, state, { transformedPreview, viewportSize, placement });
  }

  function resetViewToFit(state = editorStateRef.current) {
    setArtboardView(getFitTransformForState(state));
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
  // `patchOf` gives the change of the canvas there is when it is made.
  function recordCanvasReadable(patchOf) {
    return frameTurns.take(async (dropped) => {
      const { canvas } = editorStateRef.current;
      const adapted = await adaptFrameColors(currentLayerHead, { ...canvas, ...patchOf(canvas) });
      if (dropped()) return;
      bgLiveRef.current = false;
      const now = editorStateRef.current;
      const patch = patchOf(now.canvas);
      if (!adapted) {
        recordCanvas(patch);
        return;
      }
      const nextState = { ...now, canvas: { ...now.canvas, ...patch } };
      if (!canvasShapeEquals(now.canvas, nextState.canvas)) resetViewToFit(nextState);
      flushLayerCommit(); // a text that was just typed is a step of its own
      applyState(nextState);
      applyLayers((stored) => changeLayers(stored, adapted));
      commitCurrent();
    });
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
    if (!zoomSliderFromRef.current) return;
    zoomSliderFromRef.current = null;
    commitCurrent();
  }

  // The crop panel's turns and mirrors.
  function turnPhoto(change) {
    flushZoomSlider(); // an arrow key still held on the slider is its own step, not one with the turn
    commitTurn(change);
  }

  // The changes of the frame still waiting are not made any more. A background a slider
  // has put on screen stays there, so it becomes a step of its own.
  function dropFrameChanges() {
    frameTurns.drop();
    if (!bgLiveRef.current) return;
    bgLiveRef.current = false;
    commitCurrent();
  }

  // The artboard view isn't in the history: an undo or redo that crossed a
  // border or crop change fits it again so the output stays centered (review F5).
  function stepHistory(step) {
    dropFrameChanges();
    flushWheelCommit?.(); // land a pending wheel pan as its own step first (F8)
    flushZoomSlider();
    stepWithView(step, editorStateRef, getFitTransformForState);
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
      setArtboardView(panViewBy(startTransform, point.x - startPoint.x, point.y - startPoint.y, picture));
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
    setArtboardView((current) => panViewBy(current, dx, dy, { rect: baseView?.rect, viewport: viewportSize }));
  }
  function zoomView(factor) {
    const maxScale = maxScaleFor(view, getFitTransformForState(editorStateRef.current).scale, cropView.zoom);
    setArtboardView((current) => zoomViewBy(current, factor, { rect: baseView?.rect, placement, maxScale }));
  }

  // Reset editor state for a new source image (the image load itself lives in
  // useEditorImage; its depth, the new photo's own or none, in useSceneDepth).
  const resetItemRef = useRef(null);
  useEffect(() => {
    if (!open) resetItemRef.current = null; // a reopened editor starts fresh
    if (!open || !sourcePath) return undefined;
    // A tool swapping the picture for another rendering of the same photo
    // (the LUT tool on a RAW): keep the tool, the edits and the history.
    if (resetItemRef.current === itemKey && sourceOverrideRef.current === sourcePath) return undefined;
    resetItemRef.current = itemKey;
    let active = true;
    setTool("crop");
    setCompareState(null);
    setSplitDirSeen(null);
    const splitDir = splitDirPref;
    if (splitDir) void dirExists(splitDir).then((found) => { if (active && found) setSplitDirSeen(splitDir); });
    zoomSliderFromRef.current = null; // a slider drag cut off by closing does not carry over
    bgLiveRef.current = false;
    carriedCrop.end();
    endEdit();
    setArtboardView(IDENTITY_VIEW_TRANSFORM); // review F7: don't carry a stale fit across photos
    setSelectedIds(new Set());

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

  // Viewport geometry (ref, measured size, placement, crop and image rect,
  // normalized crop, composed output view, coord mapping).
  const { viewportRef, viewportSize, placement, cropRect, imageRect, normalizedCrop, outputView, pointFromClient } =
    useEditorViewport({ open, transformedPreview, editorState, kind: view, cropZoom: cropView.zoom });

  const carriedCrop = useCarriedCrop({ previewSource, editorStateRef, apply: applyState, mapHistory });

  // What the document is of: the photo itself, whatever file its pixels are read from,
  // and the full size of the rendition that is edited.
  function editedPhoto() {
    const { width, height } = getSourceDimensions(sourceImage);
    return { s1: { w: width, h: height }, source: { assetId: item?.asset_id ?? null, path: saveBasePath } };
  }

  // Once there is a photo and a stage to put it on, what it opens with is recorded,
  // the first step of the history and what Edited and Reset go by.
  useEffect(() => {
    if (!transformedPreview || !placement || baseSnapshotRef.current) return;
    seedEdit(createInitialSnapshot(), editedPhoto());
    carriedCrop.begin(previewSource);
  }, [placement, transformedPreview]); // eslint-disable-line react-hooks/exhaustive-deps

  // Another rendition of it (the LUT tool's own render of a RAW), in the commit that
  // shows it, as useCarriedCrop does.
  useLayoutEffect(() => {
    if (baseSnapshotRef.current && sourceImage) setEditedPhoto(editedPhoto());
  }, [sourceImage]); // eslint-disable-line react-hooks/exhaustive-deps

  // The margins as laid out: the user's, widened to the canvas ratio.
  const layoutPad = useMemo(
    () => effectiveCanvasPad(editorState.canvas, transformedPreview, normalizedCrop),
    [editorState.canvas, transformedPreview, normalizedCrop],
  );
  // Layers are STORED in full-photo coords; the panels edit in the current
  // display basis. Derive display layers on render, and write back what is
  // edited, field by field (layerEdits) — a pure, drift-free boundary (a field
  // that was not edited keeps its stored value) that replaces the old
  // imperative basis remapping.
  const displayLayers = useMemo(
    () => layersToDisplay(layers, transformedPreview, normalizedCrop, layoutPad),
    [layers, transformedPreview, normalizedCrop, layoutPad],
  );
  const toDisplay = (stored) => layersToDisplay(stored, transformedPreview, normalizedCrop, layoutPad);
  const fromDisplay = (shown) => layersFromDisplay(shown, transformedPreview, normalizedCrop, layoutPad);
  // The middle of what the crop keeps, as a layer's place is stored: an angle turns the
  // photo about it.
  const contentCentre = { x: editorState.crop.cx, y: editorState.crop.cy };
  displayBasisRef.current = { toDisplay, fromDisplay, contentCentre };
  // What the panels and the canvas change, by id, in the numbers they show: those of
  // the latest render by the time it is written, whichever one they were made in.
  const patching = (write) => (patches, ...rest) => (
    write((now, head) => patchLayers(now, patches, displayBasisRef.current, head), ...rest)
  );
  const patchLayersLive = patching(applyLayers);
  const commitPatch = patching(commitLayers);
  const coalescePatch = patching(commitLayersCoalesced);
  const addShownLayers = (shown) => commitLayers((now) => addLayers(now, shown, displayBasisRef.current));

  const baseView = baseViewFor(view, outputView);

  // Crop / transform tool — pointer interactions + commit ops. Owns
  // activeInteraction (cursor) and the in-flight pointer/angle drag state.
  // The wheel works in every tool but Split. A sideways one in the crop tool pans the
  // photo under the box, which is an edit; the rest is the view's alone.
  const {
    activeInteraction,
    commitAspect, commitTurn,
    beginCropResize, beginImagePan,
    handlePointerMove, handlePointerEnd,
    beginAngleDrag, updateAngle, endAngleDrag,
    updateZoom,
    flushWheelCommit,
  } = useCropTool({
    open: open && tool !== "split", previewSource, transformedPreview, viewportSize, placement,
    viewportRef, editorStateRef, cropViewRef, setCropView, pointFromClient,
    apply: applyState, record: recordState, recordGeometry, commitCurrent, geometryRef, layersRef,
    view: { kind: view, pan: panView, zoom: zoomView },
  });

  // Seamless split tool — region interactions + aspect/count commits, recorded
  // into the same history via editorState.split (docs/split-carousel-plan.md).
  const splitTool = useSplitTool({
    active: tool === "split", previewSource, transformedPreview, placement, sourceDims: splitSourceDims, normalizedCrop,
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
  useArtboardFit({
    kind: view, hasPicture: !!transformedPreview, viewportSize, turned: quarterTurns % 2 === 1,
    editorState, editorStateRef, fit: resetViewToFit,
  });
  const shownTransform = shownTransformFor(view, artboardView, baseView, viewportSize);
  const screenOutputView = screenViewFor(view, baseView, shownTransform);
  const screenOutputRect = screenOutputView?.rect ?? null;
  const screenImageRect = (tool === "split" ? splitTool.splitImageRect : screenOutputView?.photoRect) || imageRect;
  // What the photo turns about, the middle of the crop, where that is on screen.
  const screenCropRect = cropRect ? screenOutputView?.contentRect : null;
  const cropCenter = screenCropRect
    ? { x: screenCropRect.x + screenCropRect.width / 2, y: screenCropRect.y + screenCropRect.height / 2 }
    : null;
  const windowView = isWindowView(view) ? screenOutputView : null;
  // In a frame the photo is drawn with it, by the artboard.
  const framed = showsFrame(view, editorState.canvas);
  // The draw effects below key on presence, not identity: imageRect is another
  // object with every zoom and pan, and windowView flips with the tool, which mounts
  // another canvas, as the frame does, coming or going. They draw before the
  // paint: that one is never seen empty.
  const windowActive = !!windowView;
  const hasImageRect = !!imageRect;

  // The part of the photo the crop keeps, sharp, in place of the preview's: the
  // preview is all of the photo at 2200 px, so a tight crop of it is soft.
  const roiBusy = viewPanning || !!activeInteraction;
  const { roi, frames } = useRoiRaster({
    open, active: open && isWindowView(view), busy: roiBusy,
    source: sourceImage, previewSource, viewTransform: artboardView, quarterTurns, flipX, flipY, freeAngle, normalizedCrop,
  });

  // LUT tool (docs/lut-plan.md): the graded preview is drawn over the photo
  // at the chosen strength, and the save gets the LUT as a full-size step.
  const lutTool = useLutTool({
    open, active: tool === "lut", previewSource, editorStateRef, lut: editorState.lut,
    // No thumbnails of the camera's JPEG only to throw them away.
    base: lutSource.base, baseReady: !lutSource.rendering,
    discreteRotationDeg, flipX, flipY, freeAngle, normalizedCrop, roi, roiBusy, viewTransform: artboardView, sourcePath,
    apply: applyState, record: recordState, pushToast,
  });

  // The photo as it is seen, cropped, straightened and graded: what the artboard is
  // drawn from.
  const plain = usePlainPreview({
    open, base: transformedPreview, graded: lutTool.gradedTransformed, gradedId: lutTool.gradedId,
    gradedBytes: lutTool.gradedBytes, strength: lutTool.strength, lutShown: lutTool.shown, gradeCurrent: lutTool.gradeCurrent,
    crop: normalizedCrop, freeAngle, roi, gradedRoi: lutTool.gradedRoi, frames,
  });
  // Its colours, for the Frame panel's swatch of them.
  const bgPalette = useSettledPalette(tool === "frame", plain);
  // The size a template is laid out on.
  const contentDims = useMemo(
    () => (transformedPreview ? getContentDims(transformedPreview, normalizedCrop) : null),
    [transformedPreview, normalizedCrop],
  );

  // Sticker tool: the part of the photo that is selected, and the picture of it
  // that detection looks at, held as on screen. No geometry until there is a photo and
  // a measured stage.
  const geometry = useMemo(
    () => (normalizedCrop ? geometryFromLegacy({ quarterTurns, flipX, flipY, freeAngle, normalizedCrop }) : null),
    [quarterTurns, flipX, flipY, freeAngle, normalizedCrop],
  );
  const stickerTool = useStickerTool({ itemKey, source: sourceImage, previewSource, geometry });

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
  }, [transformedPreview, hasImageRect, windowActive, framed, lutTool.shown, lutTool.gradedTransformed, lutTool.strength]);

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
    if (canvas) canvas.style.visibility = painted ? "" : "hidden";
    if (imageCanvasRef.current) imageCanvasRef.current.style.visibility = painted ? "hidden" : "";
    // Of the crop, `frames` only moves the raster (the JSX): what is drawn goes by
    // the turns and mirrors.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roi, roiReady, roiGraded, lutTool.strength, quarterTurns, flipX, flipY, windowActive, framed, hasImageRect]);
  const roiRect = roi && frames && windowView && !framed ? roiRectInS2n(frames, roi.box) : null;

  // Where the photo's depth goes on the output, for the masks of the layers behind
  // something. By the output view, not by where that is on screen: panning and
  // zooming the view move and stretch a mask with its layer.
  const depthMask = useMemo(() => {
    if (!depthField || !layerTool || !outputView || !sourceImage) return null;
    const { width, height } = getSourceDimensions(sourceImage);
    if (!width || !height) return null;
    const frames = makeFrames(
      geometryFromLegacy({ quarterTurns, flipX, flipY, freeAngle, normalizedCrop }),
      { s1: { w: width, h: height } },
    );
    return depthMaskForView({ frames, view: outputView, field: depthField });
  }, [depthField, layerTool, outputView, sourceImage, quarterTurns, flipX, flipY, freeAngle, normalizedCrop]);

  // The depth map over the photo: where the masks have it, turned and mirrored as
  // the photo is. A canvas of the photo's own px, in the same box (the JSX).
  useLayoutEffect(() => {
    const canvas = depthOverlayCanvasRef.current;
    if (!canvas || !depthMapVisible || !depthField || !transformedPreview) return;
    canvas.width = transformedPreview.width;
    canvas.height = transformedPreview.height;
    const s1 = { w: previewSource.width, h: previewSource.height };
    const frames = makeFrames(geometryFromLegacy({ quarterTurns, flipX, flipY }), { s1 });
    drawDepthField(canvas.getContext("2d"), depthField, depthPlacement(depthField, s1), frames.M("S1", "S2"));
  }, [depthMapVisible, depthField, previewSource, transformedPreview, quarterTurns, flipX, flipY, windowActive, hasImageRect]);

  // Layers are stored in full-photo coords and converted to the current display
  // basis at render (displayLayers, below) — pad/crop changes need no imperative
  // layer remap, and undo/redo can't drift them.

  // The crop panel's Reset, of what is set there. The margins, the split and the LUT are
  // other tools' to clear.
  function handleReset() {
    if (!baseSnapshotRef.current) return;
    // A wheel pan or the zoom slider still going is its own step first, or the undo of the
    // reset would not bring it back.
    flushWheelCommit?.();
    flushZoomSlider();
    const now = editorStateRef.current;
    const next = withGeometryOf(now, baseSnapshotRef.current);
    // With nothing to reset only the zoom goes back. recordState would compare with the
    // current step, which can differ in what Reset leaves alone (a region Split made anew).
    if (next === now) setCropView({ zoom: 1 });
    else recordState(next, { zoom: 1 });
  }

  // Save / export pipeline. buildSaveArgs assembles the full saveEditedImage
  // context: the edit as it is when a save asks for it, of the refs, and the photo
  // and its depth as they are rendered. The hook reads it through a ref, for the
  // latter of the latest render.
  const buildSaveArgs = (savePath) => saveArgs({
    savePath,
    sourcePath: pixelPath,
    // What the result is a version of. For a RAW that is the RAW, not the
    // preview the pixels came from — or the export comes out unlinked.
    originPath: saveBasePath,
    sourceImage,
    transformedPreview,
    depthField,
    state: editorStateRef.current,
    layers: layersRef.current,
    depthFeather: depthFeatherRef.current,
    stickerImageCache,
    grader: lutTool.grader,
  });
  const {
    saving, executeSaveRef, offersOverwrite, canOverwrite, hasChanges, handleSaveAs, handleOverwrite, handleSave,
  } = useEditorSave({
    item,
    saveBasePath,
    sourceVersion,
    original,
    shownEdit: { ...savedEdit({ state: editorState, layers, depthFeather }), depthField },
    buildSaveArgs,
    canSave: () => loadState === "ready" && !!normalizedCrop,
    onSaveComplete,
    pushToast,
    t,
    joinFolder: folderJoin.joinFolder,
  });

  // P1 split works on the plain photo: layers and canvas margins need the
  // composited path (docs/split-carousel-plan.md, P2).
  const splitBlockedBy = (currentLayers, canvas) => (
    currentLayers.length > 0 || canvasActive(canvas) || canvas?.scrim ? t("split.layersBlocked") : null
  );
  const splitBlockedReason = splitBlockedBy(layers, editorState.canvas);
  const splitExport = useSplitExport({
    saveBasePath, sourcePath: pixelPath, original, sourceImageRef, editorStateRef,
    getGrader: lutTool.grader,
    getPanels: (state) => splitToolRef.current.panelsOf(state),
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

  // What a frame is made with (the EXIF, the profile, the logos …), and the layout of
  // the document's frame with it. The history lays the edit out with the same env.
  const layoutEnv = useLayoutEnv({
    open, item, itemKey, active: tool === "frame", doc: edit.doc, sourceImage, blobs,
    plain, whenGraded: lutTool.whenGraded, transformedPreview, normalizedCrop, freeAngle,
  });
  layoutEnvRef.current = layoutEnv.env;

  // Frame presets — their own module so EditorOverlay stays the orchestrator.
  // Presets are generated on the cropped/transformed photo and applied as
  // editable layers + canvas margins (unified canvas model).
  const frameTool = useFrameTool({
    active: tool === "frame",
    transformedPreview,
    normalizedCrop,
    freeAngle,
    plain,
    whenGraded: lutTool.whenGraded,
    resources: layoutEnv.resources,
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
  // together, so a single undo reverses the whole preset. The crop
  // stays untouched — the composed output view wraps the CROPPED photo. Sets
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
    if (res?.stickerImages) {
      for (const [src, img] of res.stickerImages) stickerImageCache.set(src, img);
    }
    // Apply state + layers live, then commit a single combined (atomic) entry.
    const presetOverlay = res?.scrim
      ? createOverlayLayer({ ...res.scrim, sourceLabel: t("text.overlayLayer"), fromPreset: true, presetId: res.presetId, presetKey: "scrim" })
      : null;
    applyState(nextState);
    // The preset scrim used to be canvas metadata beneath every layer. Keep
    // that visual order, but represent it as a normal editable stack item.
    applyLayers((now) => {
      const kept = now.filter((l) => !isFrameLayer(l));
      return res ? [...(presetOverlay ? [presetOverlay] : []), ...kept, ...res.layers] : kept;
    });
    commitCurrent();
    resetViewToFit(nextState);
    setTool("frame");
  }

  // A template's layers with its colours changed where they would not read on
  // the background it is laid out on (a saved template's dark text on a dark
  // blurred photo, a built-in's dark ink on the black the user picked), so
  // they land in the same step as the template.
  async function withReadableColors(res) {
    const adapted = await adaptFrameColors(() => res.layers, {
      pad: res.pad, bg: res.bg, aspect: keptCanvas(res, "aspect"), photo: keptCanvas(res, "photo"), mockup: res.mockup ?? null,
    });
    return adapted ? { ...res, layers: changeLayers(res.layers, adapted) } : res;
  }

  function applyFramePreset(tpl) {
    return frameTurns.take(async (dropped) => {
      const res = await frameToolRef.current?.generatePresetLayers?.(tpl);
      if (!res || dropped()) return;
      const readable = await withReadableColors(res);
      if (!dropped()) setCanvasPreset(readable);
    });
  }

  function clearFramePreset() {
    dropFrameChanges();
    setCanvasPreset(null);
  }

  // The template whose layers the frame has now, by the id they carry (so
  // after an undo it is the one on screen); null when it has none. A built-in's
  // scrim on its own is none: with the rest deleted (or nothing to show on a
  // photo without EXIF), another ratio leaves it as the user has it, rather
  // than lay the whole template out again.
  function currentPreset() {
    const id = currentLayerHead().find((l) => l.fromPreset && l.presetId && l.presetKey !== "scrim")?.presetId;
    return id ? frameToolRef.current?.templates?.find((t) => t.id === id) || null : null;
  }

  // The canvas changing shape under a template (another ratio, camera, fit,
  // way of holding it): its text and logos are laid out again on the new
  // canvas, with the margins, background and photo style as they are now, so
  // nothing is left off it, in colours that read on that background. Edits
  // made to those layers go with the old layout. Without a template, just
  // the change (`patchOf` as in recordCanvasReadable).
  const relayoutCanvas = (patchOf) => frameTurns.take(async (dropped) => {
    const s = editorStateRef.current;
    const patch = patchOf(s.canvas);
    if (!patch) return;
    const tpl = currentPreset();
    if (!tpl || !contentDims) {
      recordCanvas(patch);
      return;
    }
    const canvas = { ...s.canvas, ...patch };
    // The margins back in the template's unit: a built-in's layout reference
    // as laid out now (its camera's, when it has one), a saved template's the
    // photo's short edge.
    const unit = isUserTemplate(tpl) ? 1 : templateLayoutUnit(
      { ...tpl, canvas: { ...tpl.canvas, mockup: s.canvas?.mockup ?? undefined } },
      contentDims.width, contentDims.height,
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
    if (dropped()) return;
    if (!res) {
      recordCanvas(patch);
      return;
    }
    const readable = await withReadableColors(res);
    if (!dropped()) setCanvasPreset(readable, { relayout: true });
  });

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
    relayoutCanvas((now) => now.mockup && { mockup: { ...now.mockup, ...patch } });
  }

  const {
    placePersonalLogo, placeCameraLogo, chooseCameraLogo, addFrameText, saveFrameTemplate, adaptFrameColors,
    logoDropActive, handleLogoDrop, handleLogoDragOver, handleLogoDragLeave,
  } = useFramePlacement({
    transformedPreview, normalizedCrop, freeAngle, plain, whenGraded: lutTool.whenGraded,
    editorStateRef, layersRef, stickerImageCache, frameToolRef,
    commitLayers, setSelectedIds, setTool, pushToast, t, inTurn: frameTurns.take,
  });

  // e2e backdoor (editorTestApi.js): the handles are passed fresh each render.
  useEditorTestApi(open, {
    executeSaveRef, previewSource, resetItemRef, itemKey, baseSnapshotRef, sourceImageRef,
    addTextLayer, commitLayers, adoptDepthField, layers, tool, setTool,
    edit, editRef, getDocumentProblems,
    editorState, editorStateRef, layersRef, cropView, cropViewRef, setCropView, artboardView,
    cropRect, displayLayers, selectedIds, historyIndexRef, historyRef,
    imageRect, screenOutputRect, screenOutputView, viewTransform: shownTransform, placement, viewportSize,
    commitAspect, applyCanvasPad, clearFramePreset, applyFramePreset, frameToolRef, layoutEnv, blobs, transformedPreview, normalizedCrop,
    deleteLayer: handleDeleteLayer, moveLayer: handleMoveLayer, selectLayers, undo: handleUndo, redo: handleRedo,
    lutTool, stickerTool, sourcePath, imageCanvasRef, roi, roiCanvasRef, roiPaintedRef, frames, artboardRef,
    splitToolRef, splitDestRef, splitExportingRef, splitExportRef, saveBasePath,
  });

  // Switching tools resets the depth-map debug overlay for every tool except
  // text (which owns the depth toggle).
  const selectTool = (next) => {
    if (next !== tool) dropFrameChanges();
    setTool(next);
    if (next !== "text") setDepthMapVisible(false);
    // Text and Frame each edit their own layers: a selection that belongs to
    // the other tool is dropped on the way in.
    if (next === "text" || next === "frame") {
      const frame = next === "frame";
      setSelectedIds((ids) => new Set([...ids].filter((id) => isFrameLayer(layersRef.current.find((l) => l.id === id)) === frame)));
    }
  };

  // The crop tool's Done: back to the tool from before it, Text on a photo none
  // was used on yet. The crop stays the edit it is, to be undone from there. What
  // is still going on becomes a step of its own first, and a drag on the crop has
  // to end before there is a Done.
  const focusToolRef = useRef(null);
  function finishCrop() {
    if (loadState !== "ready" || activeInteraction) return;
    flushLayerCommit();
    flushWheelCommit?.();
    flushZoomSlider();
    endAngleDrag();
    const next = lastToolRef.current ?? "text";
    const focused = document.activeElement;
    if (panelRef.current?.contains(focused) && !focused.hasAttribute(POINTER_FOCUS_ATTR)) focusToolRef.current = next;
    selectTool(next);
  }
  // The focus the keyboard had in the crop's panel goes with it: on to the button
  // of the tool that is next, not to the page. One the pointer left there is not
  // where the user is (docs/focus-design.md).
  useLayoutEffect(() => {
    const key = focusToolRef.current;
    focusToolRef.current = null;
    if (key && key === tool) editorRootRef.current?.querySelector(`[data-tool="${key}"]`)?.focus();
  }, [tool]);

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
    // not Done, and no hand tool. Only a button in the editor: focus left
    // behind it on the page is not where the user is.
    if (keyPressesControl(event, editorRootRef.current)) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      if (event.shiftKey) handleRedo();
      else handleUndo();
      return;
    }
    // Overwrite and Save As (⌘S and ⇧⌘S unless rebound in Settings → Keyboard
    // Shortcuts).
    const saveKey = matchShortcut(event, ["editor"])?.id;
    if (saveKey === "editor.save" || (saveKey === "editor.saveAs" && offersOverwrite)) {
      event.preventDefault();
      void (saveKey === "editor.save" ? handleSave : handleSaveAs)();
      return;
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
      // Whatever the tool: a control the pointer left focused is not pressed.
      event.preventDefault();
      const action = enterAction(tool, event);
      if (action === "done") finishCrop();
      else if (action === "export" && splitCanExport) void splitExportRef.current?.();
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

  // Until this photo's edit begins (a RAW waits seconds for its picture) it is still the
  // one of the photo before.
  const edited = editIsEdited && resetItemRef.current === itemKey;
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
    return `· ${dims} · ${t("overlay.tools.crop")} ${cropW} × ${cropH}`;
  })();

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
        ready={loadState === "ready"}
        offersOverwrite={offersOverwrite}
        canOverwrite={canOverwrite}
        hasChanges={hasChanges}
        onSaveAs={handleSaveAs}
        onOverwrite={handleOverwrite}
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
        style={{ cursor: spacePressed && beginPan ? "grab" : panning ? "grabbing" : "default" }}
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
              : lutSource.rendering || lutSource.sourceOverride ? t("lut:base.rendering")
              : t("overlay.loading")}
            hint={isRaw && awaitingSource ? t("overlay.renderingRawHint") : null}
          />
        ) : null}
        {loadState === "error" ? <div className="absolute inset-0 grid place-items-center text-[13px] text-muted">{loadError || t("overlay.decodeError")}</div> : null}

        {imageRect ? (
          <>
            {windowView ? (
              <>
                {/* The output (Text, Frame, LUT). In a frame the artboard, drawn as
                    saveImage renders it, and over it a window as large as the
                    photo, to take hold of it by; without one, the CROPPED photo
                    in that window, which clips it. */}
                {framed && (
                  <ArtboardCanvas
                    ref={artboardRef}
                    rect={windowView.rect}
                    contentRect={windowView.contentRect}
                    contentDims={contentDims}
                    bg={editorState.canvas?.bg}
                    photoStyle={editorState.canvas?.photo}
                    mockup={mockupAsset ? editorState.canvas.mockup : null}
                    plain={plain}
                  />
                )}
                <div
                  className="absolute overflow-hidden"
                  data-frame-photo={framed ? "true" : undefined}
                  style={{
                    left: `${windowView.contentRect.x}px`, top: `${windowView.contentRect.y}px`,
                    width: `${windowView.contentRect.width}px`, height: `${windowView.contentRect.height}px`,
                    // What the depth map is clipped to.
                    borderRadius: framed
                      ? `${photoRadiusPx(editorState.canvas?.photo, Math.min(windowView.contentRect.width, windowView.contentRect.height))}px`
                      : undefined,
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
                    {!framed && (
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
                    )}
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
                    {depthMapVisible && depthField && (
                      <canvas
                        ref={depthOverlayCanvasRef}
                        data-depth-map="true"
                        className="pointer-events-none absolute block select-none"
                        style={{
                          left: `${windowView.photoRect.x - windowView.contentRect.x}px`,
                          top: `${windowView.photoRect.y - windowView.contentRect.y}px`,
                          width: `${windowView.photoRect.width}px`,
                          height: `${windowView.photoRect.height}px`,
                          opacity: 0.7,
                          // On a camera's "screen" the photo is not there to lie over.
                          visibility: mockupAsset && mockupHidesPhoto(editorState.canvas.mockup) ? "hidden" : undefined,
                        }}
                      />
                    )}
                  </div>
                </div>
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
                {depthMapVisible && depthField && (
                  <canvas
                    ref={depthOverlayCanvasRef}
                    data-depth-map="true"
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
                  onSelectionChange={setSelectedIds}
                  onPatch={patchLayersLive}
                  onLayersCommit={commitCurrent}
                  isLocked={(layer) => isFrameLayer(layer) !== (tool === "frame")}
                  tool={tool}
                  depthField={depthField}
                  depthFeather={depthFeather}
                  depthMask={depthMask}
                  backgroundPanRect={screenOutputView?.contentRect || screenImageRect}
                  onBackgroundPointerDown={beginOutputViewPan}
                  onBackgroundDoubleClick={onPhotoDoubleClick}
                />
              </div>
            )}

            {/* The active feature tool's canvas overlay (manifest
                `editorTool.overlay`): today the Sticker tool's drag-to-draw
                marquee that limits subject detection to a part of the photo when
                VisionKit can't find the subject in all of it. With Space held it
                lets the pointer through to the photo (pointer-events is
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
          <PanelChrome ref={panelRef} width={PANEL_WIDTH}>
            {tool === "crop" ? (
              <CropPanel
                t={t}
                aspectKey={aspectKey}
                onCommitAspect={commitAspect}
                onTurn={(dir) => turnPhoto((geometry) => turnGeometry(geometry, dir))}
                onMirror={(axis) => turnPhoto((geometry) => mirrorGeometry(geometry, axis))}
                imageZoom={cropView.zoom}
                minZoom={placement ? minZoomOf(editOf(editorState, cropView), transformedPreview) : 0}
                // Live while the slider drags, one undo step when it is let
                // go (or a key press ends): recording every step filled the
                // 80-step history in one drag.
                onZoomChange={(value) => {
                  if (!placement) return;
                  if (!zoomSliderFromRef.current) {
                    flushWheelCommit?.(); // a pending wheel pan is its own step (F8)
                    zoomSliderFromRef.current = editOf(editorStateRef.current, cropViewRef.current);
                  }
                  updateZoom(value, zoomSliderFromRef.current);
                }}
                onZoomCommit={flushZoomSlider}
                onReset={handleReset}
                canReset={loadState === "ready"}
                onUndo={handleUndo}
                canUndo={historyIndex > 0}
                onRedo={handleRedo}
                canRedo={historyIndex >= 0 && historyIndex < history.length - 1}
                onDone={finishCrop}
                canDone={loadState === "ready"}
              />
            ) : layerTool ? (
              <TextPanel
                layers={displayLayers}
                selectedIds={selectedIds}
                onPatch={commitPatch}
                onPatchCoalesced={coalescePatch}
                onAddText={addText}
                onAdd={addShownLayers}
                onOrder={(ids) => commitLayers((now) => orderLayers(now, ids))}
                onSelectionChange={setSelectedIds}
                onReset={tool === "frame" ? clearFramePreset : resetText}
                onUndo={handleUndo}
                onRedo={handleRedo}
                canUndo={historyIndex > 0}
                canRedo={historyIndex >= 0 && historyIndex < history.length - 1}
                onDeleteLayer={handleDeleteLayer}
                hasSceneDepth={!!depthField}
                depthGenerating={depthGenerating}
                depthError={depthError}
                onComputeDepth={rendition ? handleComputeDepth : null}
                onClearDepth={handleClearDepth}
                depthFeather={depthFeather}
                onDepthFeatherChange={setDepthFeather}
                onDepthFeatherCommit={flushLayerCommit}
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
                bgPalette={bgPalette}
                bgPaletteNow={plain.palette}
                onCanvasPad={(patch) => {
                  // Live (no history) while dragging the slider — keeps it smooth.
                  const s = editorStateRef.current;
                  applyCanvasPad({ ...s.canvas.pad, ...patch });
                }}
                onCanvasPadCommit={() => recordState(editorStateRef.current)}
                onCanvasBg={(nextBg, { live = false } = {}) => {
                  // A slider mid-drag: show it, record on release.
                  if (live) {
                    const s = editorStateRef.current;
                    bgLiveRef.current = true;
                    applyState({ ...s, canvas: { ...s.canvas, bg: nextBg } });
                    return;
                  }
                  recordCanvasReadable((canvas) => {
                    const patch = { bg: nextBg };
                    // A background made from the photo needs room to show: with
                    // no margin of the user's own yet, give it one, and the photo
                    // soft corners and a shadow so it sits on it. A canvas ratio
                    // doesn't count: it only widens one axis, and picking it
                    // before or after the background ends the same.
                    if (bgUsesPhoto(nextBg) && !bgUsesPhoto(canvas?.bg)) {
                      if (!hasPad(canvas?.pad)) patch.pad = { top: 0.08, right: 0.08, bottom: 0.08, left: 0.08 };
                      if (!canvas?.photo) patch.photo = { radius: 15, shadow: 45 };
                    }
                    return patch;
                  });
                }}
                onCanvasAspect={(aspect) => relayoutCanvas(() => ({ aspect }))}
                onCanvasPhoto={applyCanvasPhoto}
                onCanvasPhotoCommit={() => recordState(editorStateRef.current)}
                canvasMockup={mockupAsset ? editorState.canvas.mockup : null}
                mockupRotation={mockupAsset && contentDims
                  ? mockupRotation(mockupAsset, editorState.canvas.mockup, contentDims.width, contentDims.height)
                  : 0}
                onCanvasMockup={changeMockup}
                mockupMissing={frameTool.mockupMissing}
                styleBasis={styleBasisOf(edit.transition.sizeBasis(edit.doc), transformedPreview, normalizedCrop, layoutPad)}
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
                    renderInput={stickerTool.renderInput}
                    cropped={stickerTool.cropped}
                    ready={stickerTool.ready}
                  />
                </Suspense>
              </div>
            ) : null}
            {/* Always mounted so data loads when editor opens, hidden when not active */}
            <div className={tool === "ai" ? "flex max-h-[calc(100vh-10rem)] flex-col" : "hidden"}>
              <AiRepaintPanel
                sourcePath={sourcePath}
                inputPath={pixelPath}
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
          beforePath={pixelPath}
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
