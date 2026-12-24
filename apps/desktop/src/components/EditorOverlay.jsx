import api from "../api";
import { Suspense, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { fileName } from "../utils/format";
import { Panel as AiRepaintPanel } from "../../features/repaint/renderer/index.js";
import BeforeAfterCompare from "./editor/BeforeAfterCompare";
import TextPanel from "./editor/TextPanel";
import ArtboardInspector from "./editor/inspect/ArtboardInspector";
import InspectPanel from "./editor/inspect/InspectPanel";
import { versionNameOf } from "./editor/inspect/versionNames";
import { inspectedOf } from "./editor/inspect/inspected";
import { panelOf } from "./editor/inspect/panelOf";
import { usePanelFollow } from "./editor/inspect/usePanelFollow";
import { writeHiddenNode } from "./editor/doc/hiddenLayers";
import TextCanvas from "./editor/TextCanvas";
import { useFrameTool } from "./editor/state/useFrameTool";
import { useFramePlacement } from "./editor/state/useFramePlacement";
import { keyOfElement, useInstanceEdits } from "./editor/state/useInstanceEdits";
import { testHooks } from "../testHooks";
import { getSourceDimensions } from "./editor/render/canvasHelpers";
import { savedEdit, savedGroups } from "./editor/render/saveArgs";
import { layerDrawer } from "./editor/render/drawLayers";
import { bgUsesPhoto, photoRadiusPx } from "./editor/render/frameBackdrop";
import { depthPlacement } from "./editor/render/depthProjection";
import { createLayerCompositor } from "./editor/render/layerCompositor";
import PlanCanvas, { LayerCanvas, PlanDepthMap } from "./editor/components/PlanCanvas";
import { mockupHidesPhoto, mockupRotation } from "./editor/render/mockupLayout";
import { isUserTemplate } from "./editor/frameUserTemplates";
import { templateName } from "./editor/layers/layerLabels";
import { orientationOf, rotateArtboard, setExportScale } from "./editor/doc/artboardCommands";
import { pinnedShift } from "./editor/doc/boxes";
import { holdBlobs } from "./editor/doc/blobStore";
import { addAttached, boardOf, photoOf, setOcclusion } from "./editor/doc/commands";
import { componentFromBuiltin, componentFromUserTemplate } from "./editor/doc/components";
import { applyTemplate as withTemplate, componentOf, frameOf, photoBgPatch, setMockup as withMockup, whyFrameStays } from "./editor/doc/frameCommands";
import {
  deletable, deleteNodes, kindOf, renameNode, setLocked, setShown, stepSiblings, toggleLocked, toggleShown,
} from "./editor/doc/layerCommands";
import { cameraOf, isNativeScale } from "./editor/doc/layout";
import { FRAME_ID } from "./editor/doc/legacy";
import { groupsAround, leavesOn, placeIn } from "./editor/doc/nodeTree";
import { ORIGINAL, isOnOriginal, sourceIdOf } from "./editor/doc/photoSources";
import { whyNoVersion } from "./editor/doc/flattened";
import { shownBasisOf } from "./editor/doc/shownBasis";
import { addLayers, patchLayers } from "./editor/layerEdits";
import { exportLimitOf, exportSizeOf } from "./editor/layers/exportSize";
import { plainCutOf } from "./editor/render/plainLayer";
import { exportPixelsOf, imageOf, savedScaleOf } from "./editor/render/renderPlan";
import { layerDensityOf, stageBoxOf } from "./editor/render/stageLattice";
import { placeOnTarget } from "./editor/render/planOnTarget";
import LayersPanel from "./editor/layers/LayersPanel";
import { lockedIds as lockedIdsOf } from "./editor/layers/layerTree";
import { entered, escaped, press } from "./editor/layers/picking";
import { hoveredOf, movedOf, stageSelectionOf } from "./editor/layers/stageSelection";
import EditorHeader from "./editor/components/EditorHeader";
import EditorLoading from "./editor/components/EditorLoading";
import HeldStage from "./editor/components/HeldStage";
import ToolRail from "./editor/components/ToolRail";
import { editsLayers, locksLayers } from "./editor/editorTools";
import PanelChrome from "./editor/components/PanelChrome";
import CropPanel from "./editor/components/CropPanel";
import CropOverlay from "./editor/components/CropOverlay";
import AngleRuler from "./editor/components/AngleRuler";
import SplitPanel from "./editor/components/SplitPanel";
import SplitOverlay from "./editor/components/SplitOverlay";
import SplitPicture, { SplitSoft } from "./editor/components/SplitPicture";
// The LUT tool is a feature module (features/lut): its hooks are called here
// like the core tools' (rules of hooks), its panel is a lazy chunk.
import { Panel as LutPanel, useTool as useLutTool } from "../../features/lut/renderer/index.js";
// The Sticker tool is a feature module too (features/sticker): its hook is
// called here, its panel is a lazy chunk, and its canvas overlay is found
// through the tool table (manifest `editorTool.overlay`).
import { Panel as StickerPanel, cutoutNode, useTool as useStickerTool } from "../../features/sticker/renderer/index.js";
import { editorToolFeatures } from "../../features/index.js";
import { BASE_STATE, withGeometryOf } from "./editor/state/editorStateModel";
import { useEditDocument } from "./editor/state/useEditDocument";
import { useLayerGestures } from "./editor/state/useLayerGestures";
import { useEditorView } from "./editor/state/useEditorView";
import { useOriginalPicture } from "./editor/state/useOriginalPicture";
import { usePhotoPictures, useShownPicture } from "./editor/state/usePhotoPictures";
import { usePhotoSources, sourcePathOf } from "./editor/state/usePhotoSources";
import { useRepaintResults } from "./editor/state/useRepaintResults";
import { usePointerHeld } from "./editor/state/usePointerHeld";
import { lookOf, prepareLook } from "./editor/state/photoLook";
import { turnedPreview } from "./editor/state/photoPictures";
import { useRoiRaster } from "./editor/state/useRoiRaster";
import { usePlainLayer } from "./editor/state/usePlainLayer";
import { usePlacedLayers } from "./editor/state/usePlacedLayers";
import { usePlanView } from "./editor/state/usePlanView";
import { useDevicePixelRatio } from "./editor/state/useDevicePixelRatio";
import { useStageWidth } from "./editor/state/useStageWidth";
import { useStageDraft } from "./editor/state/useStageDraft";
import { useSettledPalette } from "./editor/state/useSettledPalette";
import { useTurns } from "./editor/state/useTurns";
import { useEditorViewport } from "./editor/state/useEditorViewport";
import { useExportPresets } from "../exports/presets";
import { useEditorSave } from "./editor/state/useEditorSave";
import { useHeldOriginal } from "./editor/state/useHeldOriginal";
import { until } from "./editor/state/until";
import { filesOf, openingOf, useOpening } from "./editor/state/useOpening";
import { useReopenedEdit } from "./editor/state/useReopenedEdit";
import { openRecipe, toastOf, withCameraMissing } from "./editor/openRecipe";
import { mockupById } from "./editor/mockups";
import { skipIdsOf } from "./editor/textState";
import { useCropTool } from "./editor/state/useCropTool";
import { rememberedSlices, useSplitTool } from "./editor/state/useSplitTool";
import { useSplitPicture } from "./editor/state/useSplitPicture";
import { panelSizeLabel } from "./editor/splitMath";
import { canExportSplit, useSplitExport, resolveSplitOutputDir } from "./editor/state/useSplitExport";
import { useTextTool } from "./editor/state/useTextTool";
import { useLayerSelection } from "./editor/state/useLayerSelection";
import { useSelectionEdits } from "./editor/state/useSelectionEdits";
import { useTreeEdits } from "./editor/state/useTreeEdits";
import { useLastTool } from "./editor/state/useLastTool";
import {
  baseViewFor, fitTransformFor, isWindowView, maxScaleFor, movesView, panViewBy, screenViewFor, shownTransformFor,
  showsFrame, splitBoxOf, splitPhotoRectOf, viewKind, viewOnPicture, zoomViewBy,
} from "./editor/state/editorView";
import { editOf, minZoomOf } from "./editor/state/cropGestures";
import { useArtboardFit } from "./editor/state/useArtboardFit";
import { useCarriedCrop } from "./editor/state/useCarriedCrop";
import { useStickerImageCache } from "./editor/state/useStickerImageCache";
import { loadSticker } from "./editor/render/stickerPictures";
import { canDecodeBlocks, decodeBlock } from "./editor/render/blockDecode";
import { useLayoutEnv } from "./editor/state/useLayoutEnv";
import { useDepthModel } from "./editor/state/useDepthModel";
import { depthAvailable, useSceneDepth } from "./editor/state/useSceneDepth";
import { useAddToFolder } from "../hooks/useAddToFolder";
import { usePref } from "../hooks/usePref";
import { LOCKED_HINT_KEY } from "./DesktopOnly";
import { Z } from "../ui";
import { POINTER_FOCUS_ATTR } from "../ui/buttonLike";
import { LayerScope, keyPressesControl, keyboardFocused, ownsKeys, useLayer } from "../ui/layers";
import { bool, oneOf, readPref, text, writePref } from "../utils/prefs";
import { matchShortcut } from "../shortcuts/store";
import { geometryFromLegacy, mirrorGeometry, turnGeometry } from "../../shared/editGeometry.mjs";
import { PHOTO_ID } from "../../shared/editRecipe.mjs";
import { enterAction, shouldIgnoreKey } from "./editor/keys";
import {
  PANEL_WIDTH,
  canvasMockupAsset,
  canvasShapeEquals,
  layersInsetFor,
  IDENTITY_VIEW_TRANSFORM,
  padEquals,
  stageCenterX,
} from "./editor/imageMath";

const SPLIT_DIR_PREF = "split.outputDir";
const SPLIT_SUBFOLDER_PREF = "split.subfolder";
// The layers panel as the user left it: "open" (the default) or "collapsed".
const LAYERS_PANEL_PREF = "editor.layersPanel";
const readLayersPanel = () => readPref(LAYERS_PANEL_PREF, "open", oneOf(["open", "collapsed"]));
// The layers panel's keys (shared/shortcuts.mjs), as the items of its menu they are.
const LAYER_SHORTCUTS = {
  "editor.bringForward": "bringForward",
  "editor.sendBackward": "sendBackward",
  "editor.toggleVisible": "toggleVisible",
  "editor.toggleLock": "toggleLock",
  "editor.group": "group",
  "editor.ungroup": "ungroup",
};
// Those a key held down does once: a group in a group for each repeat is not what it is held for.
const ONCE_A_PRESS = new Set(["group", "ungroup"]);
// Which way each arrow nudges what is selected (fixed.nudge), in screen pixels.
const NUDGES = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
// A slider has the arrows of its own.
const SLIDER = 'input[type="range"], [role="slider"]';

// Whether a remembered folder is still there (an unplugged drive, a deleted
// folder: back to the original's folder).
async function dirExists(dir) {
  if (!api.has?.("statDirs")) return false;
  const found = await api.statDirs([dir]).catch(() => []);
  return !!found?.includes(dir);
}

// The canvas as it is laid out (doc/layout.js): the margins with the camera's body and
// the ratio's in them, and the camera as settled. What says whether there is an artboard.
const outputCanvasOf = (canvas, layout) => ({ ...canvas, pad: layout.pad, mockup: cameraOf(layout) });

// Where `plan` (a view plan of the whole output) puts the photo on `rect`, the output's
// box, on screen or on the output view: its place by the plan's size. Null without a plan
// that places it.
function planPhotoOn(rect, plan) {
  const place = rect && plan?.size && imageOf(plan)?.place;
  return place ? placeOnTarget(place, plan.size, rect) : null;
}

// The platforms (the bridge's, not the browser's user agent) where the split tool's sharp
// picture of a tight crop is decoded from the file off the main thread (blockDecode.js):
// only where that is no slower than drawing the photo whole (R4 plan 9, 17). None yet. On
// macOS the photo is decoded already when the editor opens it, and in the app the worker
// came later and higher: a 100 MP photo cropped to 30 % ready in about 430 ms against 330,
// the renderer's peak about 920 MB against 600 to 820 (C5's S1, without the main thread's
// 300 ms task). The web build and Windows have never had it. A spec turns it on
// (setSplitBlockDecode), and holds that way to the file where it can run.
const BLOCK_DECODE_PLATFORMS = new Set();
function splitBlockDecoder() {
  const wanted = BLOCK_DECODE_PLATFORMS.has(api.platform) || testHooks()?.splitBlockDecode();
  return wanted && canDecodeBlocks() ? decodeBlock : null;
}

// A picture's own pixels, { w, h }, or null before there is one.
function sizeOfSource(source) {
  const { width, height } = getSourceDimensions(source);
  return width > 0 && height > 0 ? { w: width, h: height } : null;
}

// What a photo is opened with: all of it, and nothing on it. An edit that differs from
// it is Edited. The crop panel's Reset goes back to its geometry, and so does that of an
// edit opened again.
const createInitialSnapshot = () => ({ ...BASE_STATE });

// The item the editor is opened on is the output: the file that is named, overwritten and
// shown until there is a picture. The source is the photo that is edited, whose pixels, EXIF,
// asset and depth are read: the same file, unless an output is edited again from its original.
// Then `recipe` is what api.getEditRecipe answered of the output, which openRecipe.js says to
// open so, and source the row of the answer's source.
// `followedRepaint`: a ref, for the AI Repaint panel's `followed`; `onRepaintStarted({ jobId })`;
// `repaintingAssetId`: the photo a repaint is being made of, whoever asked for it, or null.
export default function EditorOverlay({
  open, item: output, source = output, recipe: stored = null, catalogKey = null, collections, sourceCollectionId, onAddToCollection, onClose, onSaveComplete, pushToast,
  followedRepaint, onRepaintStarted, repaintingAssetId,
}) {
  const { t } = useTranslation("editor");
  // Opened from a folder, what the editor makes (a saved copy, split panels,
  // a repaint) can join it. Saves and split panels are web downloads, not
  // catalog assets, so on the web only the repaint box shows.
  const folderJoin = useAddToFolder({ open, collections, sourceCollectionId, onAddToCollection });
  const presets = useExportPresets();
  const preset = api.can("fileSystem") ? presets.preset : null;
  const fileSaveFolder = api.can("fileSystem") ? folderJoin.folder : null;
  // Told of each draw of the photo's picture on the stage, and how long it took (the test
  // api's getPlanCanvas, which the benchmarks read); none in the product.
  const countPlanDraw = testHooks()?.planDrawn;
  // The stage's picture of the photo (PlanCanvas), whichever is mounted, for the test api.
  const planCanvasRef = useRef(null);
  const editorRootRef = useRef(null);
  const panelRef = useRef(null);
  // The edit (cropGestures.editOf) the image scale slider began on, once it has moved
  // the photo in this gesture: its release records a step only then. The slider reports
  // a release on every key up and click, Cmd and Shift included, and recording the live
  // state there could cut off the redo steps.
  const zoomSliderFromRef = useRef(null);
  const bgLiveRef = useRef(false); // a slider or the colour picker shows a background that is no step yet
  // How the edit is looked at, which is no part of it.
  const editorView = useEditorView();
  const { cropView, cropViewRef, setCropView, artboardView, setArtboardView, stepWithView } = editorView;
  // What the edit's artboard is laid out with: useLayoutEnv's, below, as it is made of
  // the edit.
  const layoutEnvRef = useRef(null);
  // A text's width, also while nothing is laid out (useLayoutEnv's measure), and how many
  // times fonts have loaded (its `fonts`), set further down.
  const layoutMeasureRef = useRef(null);
  const layoutFontsRef = useRef(0);
  const layoutSettleRef = useRef(null); // its settle(), for the saves
  // Unified undo/redo: ONE timeline over the transform state, the layer stack and the
  // depth's softness, so Cmd+Z and every panel Undo button reverse the same last action.
  const {
    edit, editRef, geometryRef, edited: editIsEdited, onItsWay,
    editorState, editorStateRef,
    layers, layersRef,
    layout: editLayout, layoutRef, offBoard,
    depthFeather, setDepthFeather,
    history, historyIndex, historyRef, historyIndexRef, baseSnapshotRef, untouchedRef, partsNow,
    end: endEdit, seed: seedEdit, reopen: reopenEdit, setPhoto: setEditedPhoto,
    changeSource, newSid, knowSource, knownSources, sourceFiles, getProblems: getDocumentProblems, blobs,
    copyNodes, canCopy, getCopiedLayers, getCopiedOnBoard, getCopiedTrees,
    mapHistory, apply: applyState, applyDoc: applyDocEdit, applyLayers, record: recordState, recordGeometry, commitCurrent,
    commitLayers, commitLayersCoalesced, resetPhotoLayers, flushLayerCommit, nudge: nudgeDocument, endNudge, contextOf, crossings,
    applyTemplate, removeFrame, setMockup, command: documentCommand, commandCoalesced,
    undo: rawHandleUndo, redo: rawHandleRedo,
  } = useEditDocument(editorView, { envRef: layoutEnvRef, measureRef: layoutMeasureRef, fontsRef: layoutFontsRef });
  const layerGestures = useLayerGestures({ editRef, contextOf, crossings, applyDoc: applyDocEdit, commitCurrent, flushLayerCommit, nudge: nudgeDocument, endNudge });
  const [spacePressed, setSpacePressed] = useState(false);
  const [viewPanning, setViewPanning] = useState(false); // for the cursor, and what waits for its end
  // The edit that is opened again, and how: once for each opening. Its tool shows it as it
  // was saved, with the photo selected; a photo is opened to be cropped.
  const recipe = useMemo(() => stored && withCameraMissing(stored, (id) => mockupById(id) !== null), [stored]);
  const opened = useMemo(() => openRecipe(recipe, { capabilities: api.capabilities, from: "original" }), [recipe]);
  const firstTool = !recipe ? "crop" : opened.inSplit ? "split" : "inspect";
  const firstSelected = () => new Set(firstTool === "inspect" ? [PHOTO_ID] : []);
  const [tool, setTool] = useState("crop");
  // The tools that edit layers on the composed canvas, and the one they are locked in
  // (editorTools.js): what is mounted on the stage, and what the keys, the layers panel and
  // a file dropped in do.
  const layerTool = editsLayers(tool);
  const layersLocked = locksLayers(tool);
  // Properties and Frame have what a frame is made with at hand (the EXIF, the logos, the
  // user's templates): loaded once for the photo, not again each time something else is
  // selected.
  const frameAtHand = tool === "frame" || tool === "inspect";
  // Split export destination: target folder (null = the original's folder)
  // and whether to create a <stem>_split subfolder inside it. Not part of the
  // undo history — a destination, not an edit. Both are remembered for the
  // next photo (utils/prefs.js); a remembered folder is used only once it has
  // been seen on disk for this photo, so one that is gone is dropped.
  const [splitDirPref, setSplitDirPref, forgetSplitDir] = usePref(SPLIT_DIR_PREF, null, text(4096));
  const [splitSubfolder, setSplitSubfolder] = usePref(SPLIT_SUBFOLDER_PREF, true, bool);
  const [splitDirSeen, setSplitDirSeen] = useState(null);
  const splitOutputDir = splitDirPref && splitDirSeen === splitDirPref ? splitDirPref : null;
  const [compareState, setCompareState] = useState(null); // { afterPath, layout: "side"|"stack", name? }
  // Stored layers ⇄ the output on screen, for the Text tool's hook: set below,
  // once this render has derived the output.
  const displayBasisRef = useRef(null);
  // What is selected, of the whole document, whichever tool or panel picks it.
  const { selectedIds, setSelectedIds, selectLayers } = useLayerSelection({ doc: edit.doc, layout: editLayout });
  // What a group and several of them have in the right card, whichever tool it is of.
  const selectionEdits = useSelectionEdits({
    doc: edit.doc, layout: editLayout, ids: selectedIds, editRef, contextOf, crossings, command: documentCommand, commandCoalesced, flushLayerCommit,
  });
  // The panel the right card shows (its data-editor-panel, the backdoor's getState().panel):
  // in Properties the one of what is selected (inspect/panelOf.js), else each tool's own.
  const panel = tool === "inspect" ? panelOf(edit.doc, selectedIds) : tool;
  // Text tool — new texts, the clipboard and the order of the layers (commits into the
  // shared history via commitLayers).
  const {
    moveLayer: handleMoveLayer, addText, addTextLayer, copySelection, pasteClipboard,
  } = useTextTool({
    layersRef, commit: commitLayers, copyNodes, getCopiedLayers, getCopiedOnBoard, getCopiedTrees, displayBasisRef, selectedIds, setSelectedIds,
  });
  // What belongs to the photo for as long as it is open goes by this, not by the picture
  // there is of it: a RAW can have another by and by, and any photo one that was made of it.
  const openingKey = openingOf({ output, source });
  const lutAvailable = api.can("lut");
  // A tool belongs to the photo it was picked on. The editor stays mounted
  // when closed, and the reset below waits for the next photo's picture, so
  // until then the last tool would still be current: a RAW opened after a
  // session that ended in the LUT tool asked for Apple's render at once, and
  // opened on it when that came back before its HD. Reopened, or on the next
  // photo, the editor is on Crop (or on an edit's first tool) from the first render.
  const toolOwner = open ? openingKey : null;
  const [toolFor, setToolFor] = useState(toolOwner);
  // Keep the prompt and job poller through tool switches, but never touch
  // AI credentials for a photo that only uses the other tools.
  const [usedRepaint, setUsedRepaint] = useState(false);
  if (toolFor !== toolOwner) {
    setUsedRepaint(false);
    setToolFor(toolOwner);
    setTool(firstTool);
    setSelectedIds(firstSelected());
  } else if (tool === "ai" && !usedRepaint) {
    setUsedRepaint(true);
  }
  const lastToolRef = useLastTool(tool, toolOwner);
  // The layers panel, open or collapsed as it was left, read as the editor opens on a
  // photo: it stays mounted, so not once (usePref). Where the window is too narrow for
  // it (a large UI scale) it shows collapsed, and its button opens it for this photo only
  // (`forced`); neither is remembered.
  const [layersFor, setLayersFor] = useState(toolOwner);
  const [layersPanel, setLayersPanel] = useState(readLayersPanel);
  const [layersForced, setLayersForced] = useState(false);
  if (layersFor !== toolOwner) {
    setLayersFor(toolOwner);
    setLayersPanel(readLayersPanel());
    setLayersForced(false);
  }
  const layersInsetOf = useCallback(
    (size) => layersInsetFor(size, { open: layersPanel === "open", forced: layersForced }),
    [layersPanel, layersForced],
  );
  // What the pointer is over, a layer on the canvas (`onStage`) or a row: outlined on the canvas.
  const [hover, setHover] = useState(null);
  const hoverRow = useCallback((id, isOver) => setHover((now) => (isOver ? { id, onStage: false } : now?.id === id ? null : now)), []);
  const hoverOnStage = useCallback((id, isOver) => setHover((now) => (isOver ? { id, onStage: true } : now?.id === id ? null : now)), []);
  // Changes of the frame wait for different things (logos, fonts, a LUT's grade): they
  // are made in the order they were asked for, so a later choice is what stays. One
  // still waiting is not made any more after an undo, a Clear or another tool, on
  // another photo, or once the editor is closed.
  const frameTurns = useTurns(toolOwner);
  // Once the photo is overwritten its pixels are read from the copy held of it as it was
  // (pixelPathOf). Which picture is open goes on being said by the file's own name: that one is
  // in memory, and another name would load it again.
  const original = useHeldOriginal(toolOwner, { reopens: !!recipe });

  // Which of the photo's pictures the edit is on: the photo itself, or one that was made of it
  // (doc/photoSources.js). Its document says so; until this opening's is in the history, which
  // has the last photo's till then, the document that is opened again does.
  const [inHistoryOf, setInHistoryOf] = useState(null);
  const isInHistory = inHistoryOf === original.stay;
  const openDoc = isInHistory ? edit.doc : recipe?.doc ?? null;
  const sid = openDoc ? sourceIdOf(openDoc) : ORIGINAL;
  const onOriginal = sid === ORIGINAL;
  // Those of them that are decoded. What is made of one goes with it.
  const photoPictures = usePhotoPictures({
    stay: original.stay, describes: depthAvailable(), onLetGo: (preview) => lutTool.forget(preview),
  });
  // All the edit there is needs made of one, before it is put in the place of another.
  const dress = (picture) => prepareLook(lookFor(edit.doc, picture), lookTools);
  const originalPicture = useOriginalPicture({
    open, stay: original.stay, opening: openingKey, source, catalogKey, onOriginal,
    neutral: !!recipe && isOnOriginal(recipe.doc) && recipe.doc.sources[ORIGINAL].rendition === "raw-neutral",
    lut: { active: tool === "lut", available: lutAvailable },
    pictures: photoPictures,
    dress,
    onPreviewOnly: (notice) => pushToast?.({
      title: t("overlay.rawPreviewOnlyTitle"),
      message: t(notice.key, notice.values),
      ttl: 9000,
    }),
  });
  const { isRaw, lutSource } = originalPicture;
  const awaitingSource = onOriginal && originalPicture.waiting;
  const sourcePath = sourcePathOf(openDoc, sid, { recipe, original: originalPicture.path });
  // Those of all of them, a step back too: where the edit has each, and where the library has it.
  const versionFiles = () => [...sourceFiles(), ...Object.values(recipe?.sources ?? {}).map(({ path }) => path)].filter(Boolean);
  // The files of the photo itself, whichever picture of it is in use.
  const { originPath, outputPath, pixelPath } = filesOf({ output, source, sourcePath: originalPicture.path, copyPath: original.copyPath });
  // The file the pixels of one of its pictures are read from, which is held or shown as `path`.
  const pixelPathOf = (of, path) => (
    of === ORIGINAL ? filesOf({ output, source, sourcePath: path, copyPath: original.copyPath }).pixelPath : path
  );
  const { sourceImage, previewSource, loadState, loadError, rendition, sourceImageRef } = useShownPicture({
    pictures: photoPictures, open, path: sourcePath,
    waiting: awaitingSource,
    // One of those that were made of it: the photo's own is held for as long as it is open.
    doc: edit.doc, dress: isInHistory && !onOriginal ? dress : null,
    needed: originalPicture.files,
    known: versionFiles,
    decodeErrorLabel: t("overlay.decodeError"),
    missingFileLabel: t("overlay.missingFile"),
    missingSourceLabel: t("overlay.noSource"),
  });
  // One that was let go of is read again for an undo or a redo to it, and the stage is held as it
  // was (HeldStage) until all of it is there. How large it is is known all the while.
  const isReadAgain = isInHistory && !onOriginal && loadState === "loading";
  const known = knownSources();
  const sizeReadAgain = isReadAgain ? known[sid] : null;
  const s1 = useMemo(() => sizeOfSource(sourceImage) ?? sizeReadAgain, [sourceImage, sizeReadAgain]);
  // Scene depth: how near each part of the photo is, for layers that go behind
  // something. One field per picture, worked out by a model (Depth Anything V2).
  const depth = useSceneDepth({
    open, itemKey: openingKey, sid, sourcePath: pixelPathOf(sid, sourcePath), rendition, photoChangedLabel: t("text.depth.photoChanged"),
  });
  const {
    field: depthField,
    generating: depthGenerating,
    error: depthError,
    setError: setDepthError,
    mapVisible: depthMapVisible,
    setMapVisible: setDepthMapVisible,
    compute: handleComputeDepth,
    clear: handleClearDepth,
    adopting: depthAdopting,
  } = depth;

  // Decoded sticker images for the layer renderer — the editor core's: layers
  // carry stickers whether or not the sticker feature is present.
  const stickerImageCache = useStickerImageCache(layers);
  // A sticker's picture as the save draws it, for the stage's outline and shape: loading
  // where it was not asked for yet.
  const stickerPicture = useCallback((path) => {
    if (!path) return null;
    if (!stickerImageCache.has(path)) stickerImageCache.set(path, loadSticker(path));
    return stickerImageCache.get(path);
  }, [stickerImageCache]);

  // The pictures the stage's layers are drawn from (R5's plan 4.1, 4.2): the editor's,
  // kept from one tool to the next (G17) as LayerCanvas comes and goes, the stickers' from
  // the same cache as the hit boxes' (丙16). Let go of once the editor is closed, or
  // unmounted: in the next task, so that StrictMode's mounting it again keeps them. And
  // once another opening has begun (below).
  // A node past its cap is a piece of the view over its stand-in (R5's C6): sharp at any
  // zoom.
  const layerCompositorRef = useRef(null);
  layerCompositorRef.current ??= createLayerCompositor({ pictures: stickerImageCache, pieces: true, counts: testHooks()?.layerCounts() });
  const layerCompositor = layerCompositorRef.current;
  useEffect(() => {
    if (!open) layerCompositor.release();
  }, [open, layerCompositor]);
  useLayoutEffect(() => () => layerCompositor.release(), [layerCompositor]);
  // The text typed in on the stage (TextCanvas's editor): the layer canvas draws its words as
  // they are typed (its draft, R5's C5) and moves the editor (typedBoxRef's element) to where
  // it draws them; once the text is no longer typed in, from the document again.
  const [typedLayerId, setTypedLayerId] = useState(null);
  const typedBoxRef = useRef(null);
  // The layers resized by a handle on the stage (TextCanvas), their ids: a text with effects is
  // held while it is, and each of several.
  const [resizedLayers, setResizedLayers] = useState(null);
  const layerCanvasRef = useRef(null);
  // The words typed drawn where the layout will put the text with them: one pinned to its
  // left or right across the artboard (a frame's) keeps that edge, moved as the layout moves
  // it, by its measure (pinnedShift), so that nothing moves as they go in.
  const draftTyped = useCallback((id, text) => {
    const doc = editRef.current.doc;
    const layout = layoutRef.current;
    const frame = frameOf(doc);
    const node = (frame && layout?.resolved?.[frame.id]?.find((part) => part.id === id)) ?? placeIn(doc, id)?.node;
    const shift = node && layout?.size?.w > 0 ? pinnedShift(node, text, { measure: layoutMeasureRef.current }) : 0;
    layerCanvasRef.current?.draft(id, text, shift ? { dx: shift / layout.size.w } : null);
  }, [editRef, layoutRef]);

  const { depthModel, pickDepthModel: handlePickDepthModel, resetDepthModel: handleResetDepthModel } =
    useDepthModel({
      onComputeDepth: handleComputeDepth,
      onError: setDepthError,
      onExternalChange: () => { if (open && (depthField || depthGenerating)) void handleComputeDepth({ force: true }); },
    });

  // The title names the output, a sticker cut out of the photo the source: by the file
  // itself, not by the picture a RAW is edited from (its HD preview, a render in a cache).
  const labelOf = (item) => fileName(item?.image_path) || fileName(sourcePath) || item?.stem || "Selected asset";
  const {
    aspectKey,
    freeAngle,
    quarterTurns,
    flipX,
    flipY,
    crop,
    overflow,
  } = editorState;
  const discreteRotationDeg = quarterTurns * 90;
  const showCropUi = tool === "crop";
  // What the tool shows of the edit (editorView.js). Text, Frame and LUT show what
  // is saved, the cropped content in its margins (LUT without the layers); every
  // other view is the plain crop-space photo.
  const view = viewKind(tool);

  // The text panel's Reset: what is on the photo goes, the frame and the depth stay. So
  // does the softness, as long as there is a slider for it. Without a depth there is none,
  // and Edited would be lit by something the panel has no control for.
  function resetText() {
    dropFrameChanges();
    resetPhotoLayers({ keepFeather: !!depthField });
    setSelectedIds(new Set());
  }

  // The view that fits the edit there is now, in the margins its document is laid out with,
  // as the stage shows it: after a change, that is, not for one to come. Null without a
  // picture to fit: useArtboardFit makes the view right once there is one.
  function fitTransform() {
    if (!transformedPreview) return null;
    const edited = { ...editorStateRef.current, pad: layoutRef.current.pad };
    return fitTransformFor(view, edited, { transformedPreview, viewportSize, placement });
  }

  function resetViewToFit() {
    const fitted = fitTransform();
    if (fitted) setArtboardView(fitted);
  }

  function applyCanvasPad(nextPad, { record = false } = {}) {
    const s = editorStateRef.current;
    const oldPad = s.canvas?.pad || BASE_STATE.canvas.pad;
    if (padEquals(oldPad, nextPad)) return;
    const nextState = { ...s, canvas: { ...s.canvas, pad: nextPad } };
    // Layers are stored in full-photo coords, so a margin change doesn't move
    // them — the display derivation reflows automatically. Just record + fit.
    if (record) recordState(nextState);
    else applyState(nextState);
    resetViewToFit();
  }

  // A canvas setting that isn't a margin (ratio, background, the photo's
  // corners and shadow) as one history step; a new shape refits the view.
  function recordCanvas(patch) {
    const s = editorStateRef.current;
    const nextState = { ...s, canvas: { ...s.canvas, ...patch } };
    recordState(nextState);
    if (!canvasShapeEquals(s.canvas, nextState.canvas)) resetViewToFit();
  }

  // A canvas setting (the background, the ratio) in turn with the frame's changes that
  // wait: one asked for before it does not land on it. `patchOf` gives the change of the
  // canvas there is when it is made. The frame is laid out again on it, in colours that
  // read on it, and that is no part of the step. On a background made from the photo,
  // once the photo as it is seen is read: those colours are there from the first frame.
  function recordCanvasInTurn(patchOf) {
    return frameTurns.take(async (dropped) => {
      const { canvas } = editorStateRef.current;
      if (bgUsesPhoto({ ...canvas, ...patchOf(canvas) }.bg)) {
        await layoutEnv.readPhoto({ isWanted: () => !dropped() });
        if (dropped()) return;
      }
      bgLiveRef.current = false;
      recordCanvas(patchOf(editorStateRef.current.canvas));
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

  // The changes of the frame still waiting are not made any more. A background a slider or
  // the colour picker has put on screen stays there, so it becomes a step of its own.
  function dropFrameChanges() {
    frameTurns.drop();
    if (!bgLiveRef.current) return;
    bgLiveRef.current = false;
    commitCurrent();
  }

  // The artboard view isn't in the history: an undo or redo that crossed a
  // border or crop change fits it again so the output stays centered (review F5).
  // One to another picture of the photo leaves that to useArtboardFit, which has the picture.
  // One that crossed a template's change lets go of its elements, as the change did.
  function stepHistory(step) {
    photoSources.drop();
    dropFrameChanges();
    flushWheelCommit?.(); // land a pending wheel pan as its own step first (F8)
    flushZoomSlider();
    const template = frameOf(editRef.current.doc)?.component;
    const was = sourceIdOf(editRef.current.doc);
    stepWithView(step, editorStateRef, () => (sourceIdOf(editRef.current.doc) === was ? fitTransform() : null));
    if (frameOf(editRef.current.doc)?.component !== template) letGoOfFrameElements();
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
      if (!sourceImageRef.current) return; // the stage is held: an undo in the middle of a drag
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
    const maxScale = maxScaleFor(view, fitTransform().scale, cropView.zoom);
    setArtboardView((current) => zoomViewBy(current, factor, { rect: baseView?.rect, placement, maxScale }));
  }

  // What the editor begins each opening with, once it has a picture (the image load itself
  // lives in usePhotoPictures; its depth, the new photo's own or none, in useSceneDepth).
  // Another picture of the same photo (the LUT tool's render of a RAW, an HD preview that
  // came late, a repaint) keeps the tool, the edits and the history.
  const editBegun = useOpening({
    open, opening: openingKey, sourcePath,
    begin() {
      setTool(firstTool);
      setCompareState(null);
      zoomSliderFromRef.current = null; // a slider drag cut off by closing does not carry over
      bgLiveRef.current = false;
      carriedCrop.end();
      endEdit();
      setArtboardView(IDENTITY_VIEW_TRANSFORM); // review F7: don't carry a stale fit across photos
      setSelectedIds(firstSelected());
    },
  });
  // Two documents can have layers of the same ids, and until its own picture is made a layer
  // is drawn from the one its id had. Not as the opening changes: the stage still draws the
  // last document then.
  useLayoutEffect(() => {
    if (editBegun) layerCompositor.dispose();
  }, [editBegun, toolOwner, layerCompositor]);
  // Whether the remembered split folder is there, asked once for each opening.
  useEffect(() => {
    setSplitDirSeen(null);
    const splitDir = splitDirPref;
    if (!toolOwner || !splitDir) return undefined;
    let active = true;
    void dirExists(splitDir).then((found) => { if (active && found) setSplitDirSeen(splitDir); });
    return () => {
      active = false;
    };
  }, [toolOwner]); // eslint-disable-line react-hooks/exhaustive-deps

  // Photo + rotation/flip — bridges the loaded image and the transform state;
  // feeds the viewport geometry, save, and the frame tool. The same canvas for a picture that
  // comes back in the same turn: what is made of it is kept with it.
  const transformedPreview = previewSource && turnedPreview(previewSource, { quarterTurns, flipX, flipY });

  // The margins as the document is laid out: the user's, out from the camera's body when
  // the photo plays back on one, widened to the canvas ratio. The file is saved with the
  // same ones (saveArgs.js). The same object while they are the same.
  const { top: padTop, right: padRight, bottom: padBottom, left: padLeft } = editLayout.pad;
  const layoutPad = useMemo(
    () => ({ top: padTop, right: padRight, bottom: padBottom, left: padLeft }),
    [padTop, padRight, padBottom, padLeft],
  );
  // The camera the photo plays back on, when the frame has one, as the layout settled it.
  const camera = cameraOf(editLayout);
  const mockupAsset = canvasMockupAsset({ mockup: camera });

  // Viewport geometry (ref, measured size, placement, crop and image rect,
  // normalized crop, composed output view, coord mapping).
  const { viewportRef, viewportSize, placement, cropRect, imageRect, normalizedCrop, outputView, pointFromClient } =
    useEditorViewport({ open, transformedPreview, editorState, kind: view, cropZoom: cropView.zoom, pad: layoutPad, inset: layersInsetOf });
  // The panel shows open where the stage gives up its left to it.
  const layersShown = viewportSize.left > 0;
  function rememberLayersPanel(value) {
    setLayersPanel(value);
    writePref(LAYERS_PANEL_PREF, value);
  }
  // In a window too narrow for it, opened for this photo only: what was chosen stays.
  function openLayersPanel() {
    if (layersInsetFor(viewportSize, { open: true }) === 0) setLayersForced(true);
    else if (layersPanel !== "open") rememberLayersPanel("open");
  }
  function collapseLayersPanel() {
    setHover(null);
    setLayersForced(false);
    // Opened only for this photo in a narrow window: back to how that shows it.
    if (layersForced && layersInsetFor(viewportSize, { open: true }) === 0) return;
    rememberLayersPanel("collapsed");
  }

  const carriedCrop = useCarriedCrop({ previewSource: onOriginal ? previewSource : null, editRef, apply: applyState, mapHistory });

  // What the document is of: the photo itself, whatever file its pixels are read from or
  // the edit is written to, and the full size of the rendition that is edited. An edit opened
  // again on a picture made of the photo has all that was saved of the photo, its shape too,
  // until it is gone back to: a save says it again.
  function editedPhoto(size = onOriginal ? s1 : null) {
    const saved = size ? null : recipe.doc.sources[ORIGINAL];
    return { s1: size ?? { w: saved.s1Aspect, h: 1 }, source: { ...saved, assetId: source?.asset_id ?? null, path: originPath } };
  }

  // Once there is a photo and a stage to put it on, what it opens with is recorded,
  // the first step of the history and what Edited and Reset go by. Until the opening has
  // begun, the picture there is can be the last one's.
  useEffect(() => {
    if (!editBegun || !transformedPreview || !placement || baseSnapshotRef.current) return;
    // The slices it opens with: the panels' ratio last picked (useSplitTool).
    const photo = { ...editedPhoto(), slices: rememberedSlices() };
    if (recipe) reopen(photo);
    else seedEdit(createInitialSnapshot(), photo);
    carriedCrop.begin(onOriginal ? previewSource : null);
    setInHistoryOf(original.stay);
  }, [editBegun, placement, transformedPreview]); // eslint-disable-line react-hooks/exhaustive-deps

  // The edit that was saved, on the photo as it is by now, and the picture of it it is on.
  function reopen(photo) {
    const { says, resetsCrop } = openRecipe(recipe, { capabilities: api.capabilities, from: "original", size: s1 });
    skipIdsOf(recipe.doc);
    reopenEdit(recipe.doc, photo, { resetsCrop, size: s1 });
    resetViewToFit(); // the view was fitted to the photo with nothing done to it
    const isOnItsPicture = !onOriginal || recipe.doc.sources[ORIGINAL].rendition === originalPicture.rendition;
    reopened.begin({ isAsSaved: !resetsCrop && recipe.lut?.state !== "changed" && isOnItsPicture });
    const toast = toastOf(says, t);
    if (toast) pushToast?.(toast);
  }

  // Another rendition of it (useOpening), in the commit that shows it, as useCarriedCrop does.
  // A picture that was made of it is none: it comes by a step (usePhotoSources).
  useLayoutEffect(() => {
    if (baseSnapshotRef.current && sourceImage && onOriginal) setEditedPhoto(editedPhoto());
  }, [sourceImage]); // eslint-disable-line react-hooks/exhaustive-deps

  // Layers are STORED on the whole photo; the panels and the canvas show them on the
  // output, the crop with its margins. The way between is read of the document (its
  // photo's geometry, the pixels the history reads the layers with, the artboard's layout:
  // doc/shownBasis.js), not of the preview, and what is edited is written back field by
  // field (layerEdits), so a field that was not edited keeps its stored value. Its
  // `contentCentre` is the middle of what the crop keeps, as a layer's place is stored: an
  // angle turns the photo about it.
  const shownBasis = shownBasisOf({ geometry: photoOf(edit.doc).geometry, s1: edit.transition.s1, layout: editLayout });
  const displayLayers = useMemo(() => shownBasis.toDisplay(layers), [layers, shownBasis]);
  displayBasisRef.current = shownBasis;
  // What the sizes the panels show depend on, to tell one that was changed from the same
  // one in other numbers: what the stored ones go by (transition.sizeBasis), and the scale.
  const styleBasis = [edit.transition.sizeBasis(edit.doc), shownBasis.k].join();
  // The words typed on the canvas, by id, in the numbers the panels show: those of the latest
  // render by the time they are written, as what the inspector changes. (What the canvas, the
  // arrow keys and the align bar move is the document's: useLayerGestures, useSelectionEdits.)
  const patchLayersLive = (patches) => applyLayers((now, head) => patchLayers(now, patches, displayBasisRef.current, head));
  // The inspector's writes, a step with what follows of the same signature. Of a layer the
  // user hid, which today's tools do not read, as it would be written shown, and hidden
  // still (doc/hiddenLayers.js; 8.11): what is no node by then is left alone.
  const coalescePatch = (patches, signature) => {
    const ids = Object.keys(patches);
    if (ids.every((id) => layersRef.current.some((layer) => layer.id === id))) {
      commitLayersCoalesced((now, head) => patchLayers(now, patches, displayBasisRef.current, head), signature);
      return;
    }
    const { transition } = editRef.current;
    commandCoalesced(signature, (doc, head) => ids.reduce((out, id) => (
      inspectedOf(out, id, transition) ? writeHiddenNode(out, id, patches[id], { view: displayBasisRef.current, head, transition }) : out
    ), doc));
  };
  const addShownLayers = (shown) => commitLayers((now) => addLayers(now, shown, displayBasisRef.current));

  // The layer the inspector is of, by its id: read of the document, hidden or not
  // (inspect/inspected.js), in the numbers the panels show. Null for what is no layer. Read
  // anew when what the edit is laid out with comes (EXIF, a font, a logo: another layout of
  // the same document, and other layers of it), as the layers drawn are.
  const shownLayerOf = useMemo(() => {
    const read = new Map();
    return (id) => {
      if (!read.has(id)) {
        const layer = inspectedOf(edit.doc, id, edit.transition);
        read.set(id, layer && shownBasis.toDisplay([layer])[0]);
      }
      return read.get(id);
    };
    // The layout and the layers are of edit.doc, and are other objects where it reads otherwise.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edit, editLayout, layers, shownBasis]);

  const baseView = baseViewFor(view, outputView);

  // What of the layers is attached to the photo, by id: the rest is on the artboard
  // around it, where no depth goes over it.
  const attachedIds = useMemo(() => new Set(leavesOn(edit.doc, "photo").map(({ id }) => id)), [edit.doc]);
  // What the canvas lets the pointer through: what is locked, and a locked template's elements.
  const lockedLayerIds = useMemo(() => lockedIdsOf(edit.doc, editLayout), [edit.doc, editLayout]);
  // The layers that have a box on the canvas: a wash has none.
  const boxedIds = useMemo(() => new Set(displayLayers.filter(({ type }) => type !== "overlay").map(({ id }) => id)), [displayLayers]);
  const stageSelection = useMemo(() => stageSelectionOf(edit.doc, selectedIds, boxedIds), [edit.doc, selectedIds, boxedIds]);
  // A layer pressed on the canvas, and double-clicked: what is chosen then (TextCanvas).
  function pressOnStage(id, how) {
    const { next, drags, released } = press(edit.doc, selectedIds, id, how);
    setSelectedIds(next);
    return { drags, released, moved: movedOf(edit.doc, next, boxedIds) };
  }
  function openOnStage(id) {
    const { select, edit: isTyped } = entered(edit.doc, selectedIds, id);
    if (select) setSelectedIds(select);
    return isTyped;
  }
  // The edge a layer on the artboard is pinned to across, as laid out: what its box grows
  // from as it is edited (TextCanvas). Null for one on the photo.
  function pinnedSide(id) {
    const frame = frameOf(edit.doc);
    const node = (frame && editLayout.resolved?.[frame.id]?.find((part) => part.id === id))
      ?? placeIn(edit.doc, id)?.node;
    return node?.place?.h?.edge ?? null;
  }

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
    apply: applyState, record: recordState, recordGeometry, commitCurrent, geometryRef, editRef,
    view: { kind: view, pan: panView, zoom: zoomView },
  });

  // Seamless split tool — the artboard's slices (doc/slices.js), written into the
  // document as the rest of the edit (docs/split-carousel-plan.md). The whole artboard,
  // still, on the stage: its box, and the panels in whole pixels at the photo's own
  // size, which the files are cut on (D5).
  const splitBoard = useMemo(
    () => (editLayout?.size ? exportPixelsOf(edit.doc, editLayout, s1, { native: true }) : null),
    [edit.doc, editLayout, s1],
  );
  const splitBox = useMemo(
    () => (editLayout?.size ? splitBoxOf(editLayout.size, viewportSize, placement) : null),
    [editLayout, viewportSize, placement],
  );
  const splitTool = useSplitTool({
    active: tool === "split", doc: edit.doc, layout: editLayout, board: splitBoard, box: splitBox,
    history: {
      command: documentCommand, applyDoc: applyDocEdit, commitCurrent, live: () => editRef.current, index: () => historyIndexRef.current,
    },
    pointFromClient,
  });
  const splitToolRef = useRef(splitTool);
  splitToolRef.current = splitTool;
  // The viewport routes pointer events to whichever tool owns the drag.
  const viewportPointerMove = tool === "split" ? splitTool.handlePointerMove : handlePointerMove;
  const viewportPointerEnd = tool === "split" ? splitTool.handlePointerEnd : handlePointerEnd;

  // A drag on the picture, or anywhere with Space held: in the crop tool the photo
  // moves under the box, elsewhere the view, and nothing of what is saved (Split
  // has neither). A double click fits that view again. Neither where the stage is held.
  const beginPan = isReadAgain ? undefined : view === "workspace" ? beginImagePan : movesView(view) ? beginOutputViewPan : undefined;
  const panning = viewPanning || activeInteraction === "image-pan";
  const photoCursor = !beginPan ? "default" : panning && !spacePressed ? "grabbing" : "grab";
  const onPhotoDoubleClick = movesView(view) ? resetViewToFit : undefined;
  // What the photo is taken hold of by where it is the stage itself (the crop, sticker and
  // AI tools, browsing): in the window views the window over it is.
  const photoHit = { onPointerDown: beginPan, onDoubleClick: onPhotoDoubleClick, cursor: photoCursor };
  // The depth map's: the preview's size, and the photo's turn and mirror.
  const previewSize = useMemo(() => previewSource && { w: previewSource.width, h: previewSource.height }, [previewSource]);
  const photoTurn = useMemo(() => ({ quarterTurns, flipX, flipY }), [quarterTurns, flipX, flipY]);

  useArtboardFit({
    stay: original.stay, kind: view, picture: { sid, preview: previewSource }, rect: baseView?.rect ?? null, viewportSize, turned: quarterTurns % 2 === 1,
    fit: resetViewToFit,
    onPicture: (before, after) => setArtboardView((current) => viewOnPicture(current, before, after, fitTransform())),
  });
  const shownTransform = shownTransformFor(view, artboardView, baseView, viewportSize);
  const screenOutputView = screenViewFor(view, baseView, shownTransform);
  const screenOutputRect = screenOutputView?.rect ?? null;
  const screenImageRect = screenOutputView?.photoRect || imageRect;
  // What the photo turns about, the middle of the crop, where that is on screen.
  const screenCropRect = cropRect ? screenOutputView?.contentRect : null;
  const cropCenter = screenCropRect
    ? { x: screenCropRect.x + screenCropRect.width / 2, y: screenCropRect.y + screenCropRect.height / 2 }
    : null;
  const windowView = isWindowView(view) ? screenOutputView : null;
  // In a frame the photo is drawn with it, by the artboard.
  const framed = showsFrame(view, outputCanvasOf(editorState.canvas, editLayout));

  // The part of the photo the crop keeps, sharp, in place of the preview's: the
  // preview is all of the photo at 2200 px, so a tight crop of it is soft.
  const roiBusy = viewPanning || !!activeInteraction;
  const { roi, frames, kept: keptRoi } = useRoiRaster({
    open, active: open && isWindowView(view), busy: roiBusy,
    source: sourceImage, previewSource, viewTransform: artboardView, quarterTurns, flipX, flipY, freeAngle, normalizedCrop,
  });

  // LUT tool (docs/lut-plan.md): the graded preview is drawn over the photo
  // at the chosen strength, and the save gets the LUT as a full-size step.
  const lutTool = useLutTool({
    open, active: tool === "lut", previewSource, editorStateRef, lut: editorState.lut,
    // No thumbnails of the camera's JPEG only to throw them away.
    base: lutSource.base, baseReady: !lutSource.rendering,
    discreteRotationDeg, flipX, flipY, freeAngle, normalizedCrop, roi, roiBusy, viewTransform: artboardView,
    apply: applyState, record: recordState, pushToast,
  });

  // What the stage's picture of the photo is drawn of (PlanCanvas): in a frame the document's
  // view plan around the draft (useStageDraft), without one the whole photo turned, from the
  // picture there is (pickPicture).
  const pictures = {
    preview: previewSource, gradedPreview: lutTool.gradedPreview, gradedId: lutTool.gradedId,
    transformedPreview, gradedTransformed: lutTool.gradedTransformed,
    roi, gradedRoi: lutTool.gradedRoi, lutShown: lutTool.shown, frames, s1,
  };
  const turns = useMemo(
    () => ({ quarterTurns, flipX, flipY, freeAngle, crop, overflow }),
    [quarterTurns, flipX, flipY, freeAngle, crop, overflow],
  );
  const grading = {
    strength: lutTool.strength, gradedRevision: lutTool.gradedRevision, gradeCurrent: lutTool.gradeCurrent,
  };
  const stageDraft = useStageDraft({ open, pictures, edit: turns, ...grading });
  // The photo as it is seen, cropped, straightened and graded, of the preview (the photo's
  // plain layer): what the photo's row, the layout's samples and the Frame tool's thumbnails
  // are made of. Its colours, for the Frame panel's swatch of them and a palette background
  // (on the stage, in Split): of the preview, whatever the sharp raster does (乙 1), so they
  // do not change when it comes; given to what draws them, not read off the picture drawn
  // (丙 9). Read once the Frame tool is open, or the background is of them.
  const plain = usePlainLayer({
    open, pictures, edit: turns, ...grading,
    paletteWanted: frameAtHand || editorState.canvas?.bg?.mode === "palette",
  });
  const bgPalette = useSettledPalette(frameAtHand, plain.palette);
  // The photo's row's picture in the layers panel (layers/PhotoThumb.jsx), made from it as
  // the Frame tool's thumbnails are, again for another key; a test counts those drawn.
  const photoThumb = {
    key: plain.key,
    ready: plain.ready,
    make: plain.draw,
    onDrawn: testHooks()?.layerThumbMade,
  };
  // The size of the photo as it is seen, the plain layer's.
  const contentDims = useMemo(
    () => (transformedPreview ? plainCutOf(turns, { s1, base: transformedPreview }) : null),
    [transformedPreview, turns, s1],
  );

  // The stage's plan is made once (usePlanView): in a frame it is drawn; without one the
  // layers, their hit zones, the depth map and the window are placed by it, and only then is
  // it made. The stage's photo without a frame is drawn without it, also before its preview.
  const inWindow = !!windowView;
  const pictureKey = `${openingKey}|${sid}`;
  const planViewOf = (mode, active, planned = true) => ({
    mode, active: open && active && (mode === "photo" || !!transformedPreview), planned, item: pictureKey,
    doc: edit.doc, layout: editLayout, s1, draft: stageDraft, contentDims, pictures, strength: lutTool.strength,
  });
  // In a frame the stage is the export's lattice at the artboard's width on screen (R5's C5b,
  // the owner's decision of 2026-12-16): the plan a save at that width makes, drawn one to one
  // on the screen's px by both canvases. Not in the split tool, nor where the layer canvas is
  // drawn at less than the screen's density (a stage past its budget). The width is applied
  // once a zoom, the window or the layers panel has been still (useStageWidth); meanwhile
  // the canvases are stretched over the layout's box, as before.
  const dpr = useDevicePixelRatio();
  const latticeOn = framed && !!windowView && !!(s1?.w && s1?.h) && tool !== "split"
    && !!viewportSize?.width && layerDensityOf(viewportSize, dpr) === dpr;
  const { width: stageW, settled: stageSettled } = useStageWidth({
    on: latticeOn, rect: screenOutputRect, dpr, scene: [openingKey, editLayout, dpr],
  });
  const stageView = usePlanView({ ...planViewOf(framed ? "artboard" : "photo", true, layerTool || inWindow), width: stageW });
  // The split tool's stand-in, until its picture is drawn: the artboard, framed or not.
  const splitView = usePlanView(planViewOf("artboard", tool === "split"));
  // Where the output is drawn on the stage: on the lattice, the plan's px on the screen's
  // (exact), past the canvas's caps too (windowed, R5's C6b-2); else, and during a zoom, the
  // layout's box on screen (screenOutputRect itself).
  // What is drawn or placed on the output goes by it; the keyboard's nudge, the layout's
  // own fractions, by screenOutputRect.
  const stageRect = stageBoxOf(screenOutputRect, stageView.plan, dpr, { on: latticeOn && !stageView.alone });

  // Sticker tool: the part of the photo that is selected, and the picture of it
  // that detection looks at, held as on screen. No geometry until there is a photo and
  // a measured stage.
  const geometry = useMemo(
    () => (normalizedCrop ? geometryFromLegacy({ quarterTurns, flipX, flipY, freeAngle, normalizedCrop }) : null),
    [quarterTurns, flipX, flipY, freeAngle, normalizedCrop],
  );
  const stickerTool = useStickerTool({ itemKey: openingKey, source: sourceImage, previewSource, geometry });

  // The feature modules' tool hooks by rail key, for the table-driven overlay
  // (each hook is called above by name — rules of hooks).
  const featureTools = { lut: lutTool, sticker: stickerTool };
  const ActiveOverlay = editorToolFeatures.find((row) => row.key === tool)?.Overlay || null;

  // The plan the layers, the photo's hit zone and outline, the depth map, what covers the
  // photo and the loading picture are placed by (R5 plan 4.1), as the stage and the file
  // draw them: the document's view plan at the photo's own size, the stage's (usePlanView:
  // where it throws, the last good one of this photo). None where the stage's is of the
  // photo alone (丙 18): then they go by the layout, as the stage's picture does.
  const layerPlan = stageView.alone ? null : stageView.plan;
  // Where each layer is drawn, by id (丙4, drawablesOf): TextCanvas puts its box there.
  const { placed, within: placedWithin, failed: placingFailed } = usePlacedLayers({ plan: layerPlan, blobs, on: layerTool, item: pictureKey });
  // Where that plan puts the photo on screen: the output's box on screen, by the plan's
  // place in it (planPhotoOn). Where there is no plan, where the layout has the photo.
  const planPhotoRect = useMemo(
    () => planPhotoOn(stageRect, layerPlan) ?? screenOutputView?.contentRect ?? null,
    [stageRect, layerPlan, screenOutputView?.contentRect],
  );
  // What the stage's layer canvas draws (R5's plan 4.1, 丙3): the plan's nodes (`placed`), in
  // its order; and what is shown and is no node of it (a node dragged wholly off the
  // artboard) at its place in the document, as displayLayers has it. Without a plan,
  // displayLayers, a wash over the photo as the layout has it. Each says which groups it is
  // in that are seen through (`within`), where it is in any.
  const photoBoxRect = planPhotoRect || screenImageRect;
  const outputBoxRect = stageRect || screenImageRect;
  // The wash's box, in millionths of the output: the nodes are the same for a box that
  // moved by less (a pan moves both), and the wash is drawn where the key says.
  const washKey = !placed && outputBoxRect && photoBoxRect ? [
    (photoBoxRect.x - outputBoxRect.x) / outputBoxRect.width, (photoBoxRect.y - outputBoxRect.y) / outputBoxRect.height,
    photoBoxRect.width / outputBoxRect.width, photoBoxRect.height / outputBoxRect.height,
  ].map((v) => Math.round(v * 1e6)).join() : "";
  // Of what is no node of the plan, those groups by id: as a string, which is the same where
  // the document is another for something else.
  const outsideWithinKey = JSON.stringify(Object.fromEntries(displayLayers.filter(({ id }) => !placed?.has(id))
    .map(({ id }) => [id, groupsAround(edit.doc, id)]).filter(([, within]) => within.length)));
  const layerNodes = useMemo(() => {
    if (!layerTool) return null;
    const [x, y, width, height] = washKey ? washKey.split(",").map((v) => Number(v) / 1e6) : [];
    const washRect = washKey ? { x, y, width, height } : null;
    const inGroups = (node, within) => (within ? { ...node, within } : node);
    const nodes = placed ? [...placed].map(([id, layer]) => inGroups({ id, layer }, placedWithin.get(id))) : [];
    const outsideWithin = JSON.parse(outsideWithinKey);
    let at = 0;
    for (const layer of displayLayers) {
      const i = placed ? nodes.findIndex((n) => n.id === layer.id) : -1;
      if (i >= 0) {
        at = i + 1;
        continue;
      }
      if (placed && layer.type === "overlay") continue;
      const node = { id: layer.id, layer: layer.type === "overlay" && washRect ? { ...layer, overlayRect: washRect } : layer };
      nodes.splice(at, 0, inGroups(node, outsideWithin[layer.id]));
      at += 1;
    }
    return nodes;
  }, [layerTool, placed, placedWithin, displayLayers, washKey, outsideWithinKey]);

  // What hides the layers behind the subject on the stage's layer canvas (R5's plan 4.5): the
  // depth where the layers' plan has it, as a save hides them (canvas2d's paintLayers): its
  // matrix and clip in the plan's px, which LayerCanvas puts on the output's box on the
  // stage. None without a plan (a photo the plan cannot place is one the save refuses),
  // nor without a depth: the layers are drawn in front, as the file draws them.
  const layerDepth = useMemo(() => {
    if (!depthField || !layerTool || !layerPlan) return null;
    const image = imageOf(layerPlan);
    const behind = image?.masks?.depth;
    if (!behind?.matrix) return null;
    return {
      field: depthField, feather: behind.feather, placement: depthPlacement(depthField, behind.s1 ?? image.s1),
      matrix: behind.matrix, clip: behind.clip ?? null, planSize: layerPlan.size,
    };
  }, [depthField, layerTool, layerPlan]);

  // Layers are stored on the whole photo and shown on the output as each render reads
  // them (displayLayers, above): a change of the margins or the crop moves nothing that is
  // stored, and an undo or a redo has nothing to drift.

  // The crop panel's Reset, of what is set there. The margins, the split and the LUT are
  // other tools' to clear.
  function handleReset() {
    if (!untouchedRef.current) return;
    // A wheel pan or the zoom slider still going is its own step first, or the undo of the
    // reset would not bring it back.
    flushWheelCommit?.();
    flushZoomSlider();
    const now = editorStateRef.current;
    const next = withGeometryOf(now, untouchedRef.current);
    // With nothing to reset only the zoom goes back. recordState would compare with the
    // current step, which can differ in what Reset leaves alone.
    if (next === now) setCropView({ zoom: 1 });
    else recordState(next, { zoom: 1 });
  }

  // Save / export pipeline (render/saveDocument.js). buildSave gives the document as it
  // is when a save asks for it, of the refs, laid out as the preview has it, and the
  // photo, its depth and the pictures it is drawn with as they are rendered, its pixels
  // held for as long as the save has them; savedEdit
  // what of the same edit goes into the file, which Overwrite tells a change by. The
  // hook reads both through refs, for the latter of the latest render. What the result
  // is a version of is originPath: for a RAW that is the RAW, not the preview the
  // pixels came from, or the export comes out unlinked.
  // The picture of the photo is the document's, of those that are held: for a turn after a step
  // to another the one that is rendered is the one before.
  const buildSave = () => {
    const { doc } = editRef.current;
    const inUse = sourceIdOf(doc);
    const path = photoSources.pathOf(inUse, doc);
    const held = photoPictures.heldOf(path);
    return {
      doc,
      env: {
        layout: layoutRef.current,
        depth: { [sid]: reopened.depthForSave },
        blobs: holdBlobs(blobs, boardOf(doc).children),
        pictures: layerDrawer(stickerImageCache),
        grade: lutTool.grader,
        measure: layoutMeasureRef.current,
        // A sticker's picture's shape, which the stage draws it in (handwriting by its ink,
        // layout.pictureShapeOf): what is off the artboard by it.
        pictureSize: layoutEnvRef.current?.pictureSize,
      },
      photo: {
        sid: inUse, picture: held?.image ?? null, pixelPath: pixelPathOf(inUse, path),
        ...(inUse === ORIGINAL
          ? { rendition: originalPicture.rendition, version: originalPicture.version }
          : { rendition: "original", version: held?.version ?? null }),
      },
    };
  };
  // The size it is saved at as it is saved (renderPlan.savedScaleOf), of the picture of the
  // photo the save draws: one asked as large as the photo's own size, or larger, is that size.
  const savedScale = savedScaleOf(edit.doc, editLayout, s1);
  // Which picture of the photo a file is of, for savedOutput: of the photo itself, in an edit
  // that is made again from it, which rendition.
  const savedPictureOf = (doc) => (isOnOriginal(doc) ? recipe && originalPicture.rendition : sourceIdOf(doc));
  // Of the parts of an edit (useEditDocument's partsNow), the one there is or as it was opened.
  const savedOf = ({ doc, ...parts }) => ({
    ...savedEdit({
      ...parts, groups: savedGroups(doc, { offBoard: parts.offBoard, isAgain: !!recipe }),
      exportScale: savedScaleOf(doc, parts.layout, sizeOfSource(sourceImageRef.current)), lutRevision: lutTool.versionOf(parts.state.lut?.id),
    }),
    depthField, rendition: savedPictureOf(doc),
  });
  const reopened = useReopenedEdit({
    recipe, original, doc: edit.doc, partsNow, depth, rendition, luts: lutTool, envRef: layoutEnvRef,
    settle: (options) => layoutSettleRef.current(options), // what the edit is drawn with (useLayoutEnv, below)
    savedOf, pushToast, t,
  });
  const {
    saving, choosing, executeSaveRef, offersOverwrite, canOverwrite, overwriteReason, hasChanges, handleSaveAs, handleOverwrite, handleSave,
    handleNewVersion, isMakingVersion, isBusy: isSaving, whyNotTo, ready: saveReady, takeEdit, usingPicture, writeSlices,
  } = useEditorSave({
    preset,
    output, outputPath,
    outputVersion: recipe ? recipe.output.version : originalPicture.version, // the photo was opened from that file
    copyOf: opened.inSplit ? originPath : outputPath, // a panel's copy is one of the photo
    again: recipe && {
      versions: Object.fromEntries(Object.entries(recipe.sources).map(([of, { version }]) => [of, version])),
      quality: recipe.recipe.file.quality, overwriteReason: reopened.overwriteReason,
    },
    keptBack: reopened.keptBack,
    source, originPath, original,
    shownEdit: {
      ...savedEdit({
        state: editorState, layers, groups: savedGroups(edit.doc, { offBoard, isAgain: !!recipe }), depthFeather, layout: editLayout, offBoard,
        exportScale: savedScale, lutRevision: lutTool.versionOf(editorState.lut?.id),
      }),
      depthField, rendition: savedPictureOf(edit.doc),
    },
    exportNative: isNativeScale(savedScale),
    buildSave,
    savedEdit: () => savedOf(partsNow()),
    canSave: () => loadState === "ready" && !!normalizedCrop,
    onSaveComplete,
    pushToast,
    t,
    joinFolder: folderJoin.joinFolder,
    // What the edit is drawn with comes first, and the picture of the photo, on the stage with all
    // of its look: a step back can be to one that is read again.
    settle: async ({ limit, isWanted }) => {
      const end = performance.now() + limit;
      const isShown = () => {
        const held = photoPictures.heldOf(photoSources.pathOf(sourceIdOf(editRef.current.doc)));
        return !!held && held.image === sourceImageRef.current;
      };
      if (!(await reopened.settle({ limit, isWanted }))) return false;
      await until(() => isShown() || !isWanted() || performance.now() > end);
      return isShown();
    },
    // The pictures the photo can be drawn from (usePhotoSources, below).
    shownSid: sid,
    pathOf: (...of) => photoSources.pathOf(...of),
    using: photoPictures.using,
    knownSources, sourceFiles: versionFiles, contextOf,
    take: (made) => photoSources.take(made),
  });

  const splitExport = useSplitExport({
    preset, keepsBoth: opened.inSplit, originPath, original, ready: saveReady, whyNotTo, usingPicture, writeSlices, isMakingVersion, buildSave: takeEdit,
    getWindows: () => splitToolRef.current.windows,
    pushToast, t,
    // No path: App refreshes the gallery; the split hook raises its own toast.
    onSaveComplete: () => onSaveComplete?.(),
    joinFolder: folderJoin.joinFolder,
  });
  // The panel's button and Enter go by the same value.
  const splitCanExport = canExportSplit({ windows: splitTool.windows, exporting: splitExport.exporting, isMakingVersion });
  // The artboard drawn for the split tool's stage and its panels' thumbnails, by the plan
  // the panels are cut by (useSplitPicture). What it is drawn with is buildSave's; the copy of
  // the stickers' pictures is of one opening, and is let go of with it.
  const splitPictures = useMemo(() => layerDrawer(stickerImageCache), [stickerImageCache, openingKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const splitPicture = useSplitPicture({
    open, active: tool === "split", doc: edit.doc, layout: editLayout, box: splitBox,
    dpr: typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, preview: previewSource, source: sourceImage,
    env: {
      depth: depthField, grade: lutTool.grader, lutVersion: lutTool.versionOf, pictures: splitPictures, blobs,
      measure: layoutMeasureRef.current, pictureSize: layoutEnvRef.current?.pictureSize,
      palette: plain.palette, roi: keptRoi, decodeBlock: splitBlockDecoder(),
    },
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
    const dir = await api.pickDirectory({ defaultPath: resolveSplitOutputDir(originPath, splitOutputDir, false) || undefined });
    if (!dir) return;
    setSplitDirPref(dir);
    setSplitDirSeen(dir);
  }

  // What a frame is made with (the EXIF, the profile, the logos …). The history lays the
  // edit out with it (layoutEnvRef, set as soon as it is known), once: that layout is the
  // one waited for and read pixels for. It knows of every picture the photo can be drawn from,
  // before it is: a step to one is laid out in its own turn.
  const layoutEnv = useLayoutEnv({
    open, item: source, itemKey: openingKey, active: frameAtHand, doc: edit.doc, sourceImage, blobs, pictures: stickerImageCache,
    sids: [...new Set([...Object.keys(edit.doc.sources), ...Object.keys(known)])],
    sizes: { ...known, ...(s1 && { [sid]: s1 }) },
    plain, whenGraded: lutTool.whenGraded,
    envRef: layoutEnvRef, layoutOf: edit.transition.layoutOf,
  });

  // What a picture of the photo is seen with, made for one before it is shown.
  const lookTools = { lutTool, depth, plain };
  const lookFor = (doc, picture) => lookOf(doc, { picture, pixelPath: pixelPathOf(sourceIdOf(doc), picture.path), wantsColors: frameAtHand });
  const pointerHeld = usePointerHeld(editorRootRef);
  // The pictures the photo can be drawn from, and the ways to another.
  const photoSources = usePhotoSources({
    stay: original.stay, isOpen: original.isOpen, begun: isInHistory, doc: edit.doc, path: sourcePath, loadState,
    recipe, original: originalPicture, pictures: photoPictures,
    edits: { editRef, historyRef, historyIndexRef, changeSource, newSid, knowSource, knownSources },
    setOriginalSize: (size) => setEditedPhoto(editedPhoto(size)),
    lookFor, tools: lookTools,
    wantsRender: () => tool === "lut" || editorStateRef.current.lut?.strength > 0 || recipe?.doc.sources[ORIGINAL].rendition === "raw-neutral",
    isLaidOut: (of) => !layoutEnvRef.current || !!layoutEnvRef.current.renditions?.[of],
    // Nothing in hand: no slider or number, no drag, no text typed in on the stage, no save, and
    // nothing open over the editor (the question before an overwrite, a menu, Settings).
    isIdle: () => !onItsWay && !zoomSliderFromRef.current && !pointerHeld() && !layerGestures.isActive() && !activeInteraction
      && !typedLayerId && !isSaving() && !splitExportingRef.current && !splitExport.choosing && ownsKeys(editorLayer),
    settle() {
      flushWheelCommit();
      flushZoomSlider();
      bgLiveRef.current = false;
      commitCurrent();
    },
    whenFramed: () => frameTurns.take(() => {}),
    onUnreadable: () => pushToast?.({ title: t("overlay.version.unreadable"), ttl: 20_000 }),
    onChanged: (via) => pushToast?.({ title: t("overlay.reedit.sourceChanged", { context: via }), ttl: 20_000 }),
  });
  const versionRows = photoSources.rows;
  // The photo saved with what is on it as one more of them, for its panel and for the menu of its
  // row, which say the same. There is no file to write on the web.
  const newVersionReason = isInHistory ? whyNoVersion(edit.doc, photoPictures.heldOf(sourcePath)) : null;
  const newVersion = api.can("fileSystem") ? {
    onSave: handleNewVersion,
    disabled: !!saving || choosing || !isInHistory || loadState !== "ready" || !!newVersionReason,
    reason: newVersionReason && t(`newVersion.${newVersionReason}`),
    busy: isMakingVersion, // until the edit is on the new file: that is after the save
  } : null;

  const { pickVersion, repaintStarted, takeRepaint } = useRepaintResults({
    photoSources, editRef, original, onStarted: onRepaintStarted, onSaved: onSaveComplete, pushToast, t,
  });

  layoutSettleRef.current = layoutEnv.settle;
  layoutMeasureRef.current = layoutEnv.measure;
  layoutFontsRef.current = layoutEnv.fonts;

  // The Frame tool's templates, their thumbnails on this photo and the camera's logos. The
  // thumbnails are made while there are templates to show: in Frame, and in Properties'
  // panels of the artboard and the instance.
  const frameTool = useFrameTool({
    active: tool === "frame" || (tool === "inspect" && (panel === "artboard" || panel === "instance")),
    transformedPreview,
    plain,
    resources: layoutEnv.resources,
    doc: edit.doc,
    blobs,
    stickerImageCache,
    depth: depthField,
  });
  // Fresh handle to the frame tool for the e2e backdoor (frameTool is a new
  // object each render; the backdoor effect's deps don't track it).
  const frameToolRef = useRef(null);
  frameToolRef.current = frameTool;

  // A template's elements have the same ids in every template, so one still selected
  // once another template is there would be that one's (a Delete would take its line away).
  function letGoOfFrameElements() {
    setSelectedIds((ids) => {
      const kept = [...ids].filter((id) => !id.startsWith(`${FRAME_ID}/`));
      return kept.length === ids.size ? ids : new Set(kept);
    });
  }

  // A template put on or taken away turns the Frame tool on, from Text say, and leaves
  // Properties as it is: it was put on there (丙 10). The pointer's outline goes with the
  // panel it was over.
  function toFrameTool() {
    setTool((now) => (now === "inspect" ? now : "frame"));
    setHover(null);
  }

  // A command of the frame's, as one step: the view fitted again where the output has
  // another shape. `put`: a template put on or taken away, which fits the view whatever
  // its shape, lets go of the elements that were selected and turns the Frame tool on
  // (toFrameTool).
  function changeFrame(command, { put = false } = {}) {
    const before = editorStateRef.current;
    command();
    const after = editorStateRef.current;
    if (put || !canvasShapeEquals(before.canvas, after.canvas)) resetViewToFit();
    if (!put) return;
    letGoOfFrameElements();
    toFrameTool();
  }

  // The artboard turned the other way round (artboardCommands.rotateArtboard), one step: in
  // turn with the frame's changes that wait, which would otherwise land on it, and the view
  // fitted to its new shape.
  function rotateBoard() {
    return frameTurns.take(() => changeFrame(() => documentCommand((doc) => rotateArtboard(doc, editRef.current.transition.layoutOf(doc)))));
  }

  // The size the artboard is exported at, as asked (artboardCommands.setExportScale): one step.
  function chooseExportScale(scale) {
    documentCommand((doc) => setExportScale(doc, scale));
  }

  // What of the template's elements is changed and deleted, put back one by one or all at
  // once, and one made a node of the user's own: each one step.
  const instanceEdits = useInstanceEdits({
    doc: edit.doc, layout: editLayout, editRef, envRef: layoutEnvRef, blobs,
    command: documentCommand, changeFrame, setSelectedIds, t,
  });
  const elementEdits = {
    elementOf: instanceEdits.elementOf,
    onRestoreElement: (id) => instanceEdits.restore(keyOfElement(id)),
    onDetachElement: (id) => instanceEdits.detach(keyOfElement(id)),
  };
  // Where a layer on the photo is in its depth, from its inspector (doc/commands.setOcclusion):
  // a drag of the slider is one step, which its release ends.
  const depthPosition = {
    onDepthPosition: (id, z) => commandCoalesced(`${id}|zPosition`, (doc) => (
      placeIn(doc, id)?.side === "photo" ? setOcclusion(doc, id, z) : doc
    )),
    onDepthCommit: flushLayerCommit,
  };

  // Whether these rows have the template's instance among them.
  const namesFrame = (ids) => ids.some((id) => kindOf(editRef.current.doc, id) === "instance");

  // A command of the layers panel's, as one step; none where it changes nothing.
  // `frame`: it hides, shows, locks or takes away the template's instance. Then the
  // changes of the frame still waiting are dropped first, as Clear does (one would land
  // after it), and the view is fitted again where the artboard has another size (a
  // camera hidden or shown). → whether it was a step.
  function layersCommand(make, { frame = false } = {}) {
    const doc = editRef.current.doc;
    if (make(doc) === doc) return false;
    if (!frame) {
      documentCommand(make);
      return true;
    }
    dropFrameChanges();
    const before = layoutRef.current.size;
    documentCommand(make);
    const after = layoutRef.current.size;
    if (before.w !== after.w || before.h !== after.h) resetViewToFit();
    return true;
  }

  // These deleted, as one step (doc/layerCommands.deleteNodes). The template's instance
  // goes the way Clear takes it, whatever the tool: the view fitted to what is left, its
  // elements let go of.
  function deleteNodesStep(ids) {
    const frame = namesFrame(ids);
    if (!layersCommand((doc) => deleteNodes(doc, ids), { frame }) || !frame) return;
    resetViewToFit();
    letGoOfFrameElements();
  }

  // These deleted, and let go of: what is not deleted (the photo, the artboard) stays
  // selected.
  function deleteRows(ids) {
    const doc = editRef.current.doc;
    const gone = new Set(ids.filter((id) => deletable(doc, id)));
    if (!gone.size) return;
    deleteNodesStep(ids);
    setSelectedIds((prev) => {
      const kept = [...prev].filter((id) => !gone.has(id));
      return kept.length === prev.size ? prev : new Set(kept);
    });
  }
  const deleteSelection = () => deleteRows([...selectedIds]);

  // A row's fields: shown, locked, its name. The photo and the artboard are neither
  // hidden nor locked (layerCommands).
  function setLayerFields(ids, { visible, locked, name } = {}) {
    layersCommand((doc) => {
      let out = doc;
      if (visible !== undefined) out = setShown(out, ids, visible);
      if (locked !== undefined) out = setLocked(out, ids, locked);
      if (name !== undefined) for (const id of ids) out = renameNode(out, id, name);
      return out;
    }, { frame: namesFrame(ids) && (visible !== undefined || locked !== undefined) });
  }

  // The layers panel's toggles: hidden or shown, locked or not, all of these at once
  // (layerCommands.toggleShown, toggleLocked).
  const toggleRows = (toggle, ids) => layersCommand((doc) => toggle(doc, ids), { frame: namesFrame(ids) });

  // ⌘] ⌘[: one step up or down among their siblings. A row the keyboard was on keeps the
  // focus (LayersPanel).
  const stepRows = (ids, by) => layersCommand((doc) => stepSiblings(doc, ids, by));

  // Groups, what is on the photo and what is not, and a template's elements as layers.
  const treeEdits = useTreeEdits({
    editRef, contextOf, crossings, layersCommand, frameCommand, detachAll: instanceEdits.detachAll, setSelectedIds,
  });

  // An item of the layers panel's menu, on these rows (LayerMenu).
  function layerMenuAction(key, ids) {
    if (key === "toggleVisible") toggleRows(toggleShown, ids);
    else if (key === "toggleLock") toggleRows(toggleLocked, ids);
    else if (key === "bringForward") stepRows(ids, 1);
    else if (key === "sendBackward") stepRows(ids, -1);
    else if (key === "group") treeEdits.group(ids);
    else if (key === "ungroup") treeEdits.ungroup(ids);
    else if (key === "attach") treeEdits.attach(ids);
    else if (key === "detach") treeEdits.detach(ids);
    else if (key === "detachFrame") treeEdits.detachFrame();
    else if (key === "newVersion") void handleNewVersion();
    else if (key === "copy") copyNodes(ids);
    else if (key === "paste") pasteClipboard();
    else if (key === "delete") deleteRows(ids);
  }

  // A command of the frame's once what it makes of the edit there is then can be drawn
  // whole (useLayoutEnv.prepare), with the photo's EXIF as a frame has it. The logos'
  // pictures go where a save draws them from, those it asks for as it is made too. In turn
  // with the frame's other changes, and nothing once it is dropped.
  // `made(doc, exif)`: the document; `command(exif, env)`: the step that makes it, `env` what
  // that is laid out with.
  function frameCommand(made, command, options) {
    return frameTurns.take(async (dropped) => {
      const ready = await layoutEnv.prepare((exif) => made(editRef.current.doc, exif), { isWanted: () => !dropped() });
      if (!ready || dropped()) return;
      changeFrame(() => command(ready.exif, ready.env), options);
      for (const [src, picture] of ready.pictures) stickerImageCache.set(src, picture);
    });
  }

  // A template on, in place of the one there is: what the user put on the artboard stays.
  function applyFramePreset(tpl) {
    const component = isUserTemplate(tpl) ? componentFromUserTemplate(tpl) : componentFromBuiltin(tpl);
    return frameCommand(
      (doc, exif) => withTemplate(doc, component, { exif }),
      (exif) => applyTemplate(component, { exif }),
      { put: true },
    );
  }

  // The template taken away, with its margins and background, at once: what still waits
  // to change the frame is not wanted any more. What the user put on the artboard stays.
  function clearFramePreset() {
    dropFrameChanges();
    changeFrame(() => removeFrame(), { put: true });
  }

  // The camera. Its display's corners, its exposure and its reflection move nothing: a
  // slider shows them on its way (`live`), and is a step once it is let go of. Another
  // camera, or another way of holding it, is laid out again, as a template is.
  function changeMockup(patch, { live = false } = {}) {
    if (!frameOf(editRef.current.doc)?.params.mockup) return;
    if (Object.keys(patch).every((key) => key === "exposure" || key === "reflection" || key === "radius")) {
      setMockup(patch, { live });
      return;
    }
    frameCommand((doc, exif) => withMockup(doc, patch, { exif }), (exif) => setMockup(patch, { exif }));
  }

  const {
    placePersonalLogo, placeCameraLogo, chooseCameraLogo, addFrameText, saveFrameTemplate,
    logoDropActive, handleLogoDrop, handleLogoDragOver, handleLogoDragLeave,
  } = useFramePlacement({
    transformedPreview, normalizedCrop, photoLight: layoutEnv.photoLight, palette: plain.palette, whenGraded: lutTool.whenGraded,
    editorStateRef, editRef, layersRef, layoutRef, measure: layoutEnv.measure, pictureSize: layoutEnv.pictureSize, blobs, stickerImageCache, frameToolRef,
    command: documentCommand, setSelectedIds, setTool, pushToast, t, inTurn: frameTurns.take, locked: layersLocked || isReadAgain,
  });

  // What the test api's methods read (editorTestApi.js), this render's: none in the product.
  const testBagRef = useRef(null);
  testBagRef.current = testHooks() && {
    executeSaveRef, previewSource, editBegun, itemKey: openingKey, baseSnapshotRef, sourceImageRef,
    addTextLayer, commitLayers, depthAdopting, layers, tool, setTool, panel, t, layersLocked,
    // As the rail switches tools (declared further down, called later).
    selectTool: (key) => selectTool(key),
    edit, editRef, layoutRef, getDocumentProblems, knownSources, command: documentCommand,
    editorState, editorStateRef, layersRef, cropView, cropViewRef, setCropView, artboardView,
    cropRect, displayLayers, selectedIds, historyIndexRef, historyRef,
    imageRect, screenOutputRect, screenOutputView, viewTransform: shownTransform, placement, viewportSize,
    stageRect, stageLattice: latticeOn ? { W: stageView.plan?.size?.w ?? null, H: stageView.plan?.size?.h ?? null, density: layerDensityOf(viewportSize, dpr), exact: !!stageRect?.exact, windowed: !!stageRect?.windowed, settled: stageSettled, width: stageW } : null,
    commitAspect, applyCanvasPad, clearFramePreset, applyFramePreset, frameToolRef, layoutEnv, blobs, transformedPreview, normalizedCrop,
    deleteLayer: (id) => deleteRows([id]), deleteLayers: deleteRows,
    moveLayer: handleMoveLayer, selectLayers, undo: handleUndo, redo: handleRedo, setLayerFields,
    stepLayers: stepRows, groupLayers: treeEdits.group, attachLayers: treeEdits.attach, detachFrame: treeEdits.detachFrame,
    lutTool, stickerTool, sourcePath, roi, frames, planCanvasRef, planView: stageView,
    // What renderPreviewAt draws from, as the stage does; with `layers`, the stickers'
    // pictures and the depth field a save draws them with.
    stageDraft, palette: plain.palette, contentDims, planCamera: mockupAsset ? camera : null,
    stickerImageCache, depthField,
    // getLayerCanvas and getLayerMask (R5's C4): the stage's layer canvas, and its compositor,
    // which says what hid a layer behind the subject.
    layerCanvasRef, layerCompositor, layerNodes, layersFailed: placingFailed,
    docFramed: showsFrame("artboard", outputCanvasOf(editorState.canvas, editLayout)),
    splitToolRef, splitDestRef, splitExportingRef, splitExportRef,
    splitBox, splitPicture, originPath,
    splitDecodesBlocks: () => !!splitBlockDecoder(),
    layersPanel: { open: layersPanel === "open", shown: layersShown },
    setLayersPanel: (value) => {
      setLayersForced(false);
      rememberLayersPanel(value ? "open" : "collapsed");
    },
  };
  useEffect(() => (open ? testHooks()?.installEditor(() => testBagRef.current) : undefined), [open]);

  // Another tool drops the frame's changes still waiting, but for one between Properties and
  // Frame, which both put templates on (丙 10). The depth map's overlay goes for every tool
  // but Properties, which has its toggle (in the photo's panel; another panel there keeps
  // it). What is selected stays: each tool edits any layer, on the photo or on the artboard.
  const selectTool = (next) => {
    const framesBoth = (tool === "inspect" || tool === "frame") && (next === "inspect" || next === "frame");
    if (next !== tool && !framesBoth) dropFrameChanges();
    // Into Split, a run of layer edits still waiting (LAYER_COMMIT_MS) is a step first: the
    // stage's picture is of the document as it is then, and Undo counts from that step.
    if (locksLayers(next) && !locksLayers(tool)) flushLayerCommit();
    setTool(next);
    setHover(null);
    if (next !== "inspect") setDepthMapVisible(false);
  };

  // What the user picks in the layers panel, which the right card follows: Properties where
  // the tool open can't edit it (inspect/usePanelFollow.js, U2's question 1). What a panel
  // still has waiting is a step before (review N35). Not another tool picked on the rail:
  // the frame's changes still waiting land, as they do between Frame and Properties (丙 10);
  // the pointer's outline goes (N42). A control of the right card the keyboard was on goes
  // with its panel, and the focus on to Properties' button; one in the tree stays.
  const pickLayers = usePanelFollow({
    doc: edit.doc, selectedIds, setSelectedIds, tool, flush: flushLayerCommit,
    switchTool: (next) => {
      const focused = document.activeElement;
      if (panelRef.current?.contains(focused) && !focused.hasAttribute(POINTER_FOCUS_ATTR)) focusToolRef.current = next;
      setTool(next);
      setHover(null);
      if (next !== "inspect") setDepthMapVisible(false);
    },
  });

  // The Text tool's row to the scene depth: the photo selected, and Properties, its panel.
  function openDepthFrom(button) {
    setSelectedIds(new Set([photoOf(editRef.current.doc).id]));
    openToolFrom("inspect", button);
  }

  // A tool opened from a row of a panel (Properties' Crop, LUT, Cut Out Subject and AI Repaint,
  // the artboard's Split), or left for another by a button of its own (the cut-out's): from
  // the keys, the focus goes on to that tool's button on the rail, as it does from the crop's
  // Done, not to the page.
  function openToolFrom(key, button) {
    if (keyboardFocused(button)) focusToolRef.current = key;
    selectTool(key);
  }

  // A subject cut out of the photo, over itself: a layer on the photo like any other, on top
  // of those it has, in a step of its own; selected, in Properties. All in one turn: the
  // document's pixels are let go of with the next change if no layer is of them.
  function placeCutout(cut, button) {
    const { doc, transition } = editRef.current;
    const photo = photoOf(doc);
    // Turned, or another picture of it in use, and not rendered yet: it was cut of the one on
    // screen. The panel says it could not.
    const shown = photoOf(edit.doc);
    if (photo.source !== shown.source || photo.geometry !== shown.geometry) throw new Error("The photo is another by now");
    const node = cutoutNode(cut, { blobs, geometry: photo.geometry, s1: transition.s1, view: displayBasisRef.current });
    documentCommand((now) => addAttached(now, { layerId: photo.id, node }));
    setSelectedIds(new Set([node.id]));
    openToolFrom("inspect", button);
  }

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
  // The keys' focus in the right card, on a control that went with what it did (Clear,
  // Reset, Change template) or with the panel another selection put there (Undo, Escape): on
  // to the panel there is now, to the template that is on if there is one, else to its first
  // template, else to its first control; not to the page (docs/focus-design.md, rule 1).
  // After the panels' own hand-offs (TemplateSection, TemplateHeader, LayerInspector), which
  // run first, and before the tool's (below), which comes after. A focus the pointer gave, or
  // one taken out of the card, is the user's where they put it; and so is one a control still
  // there gave up on purpose (a field's Enter: rule 3), which is the page's.
  const keysInCardRef = useRef(false);
  const cardFocusRef = useRef(null);
  useEffect(() => {
    const card = panelRef.current;
    if (!open || !card) return undefined;
    const into = (event) => {
      keysInCardRef.current = !event.target.hasAttribute(POINTER_FOCUS_ATTR);
      cardFocusRef.current = event.target;
    };
    const out = (event) => {
      if (event.relatedTarget) {
        if (!card.contains(event.relatedTarget)) keysInCardRef.current = false;
        return;
      }
      // Chromium blurs a control it removes while it is still connected: whether it went is
      // known once what removed it is done. One still there gave the focus up, and the page
      // has it, though nothing is drawn again before a later key takes a panel away.
      const { target } = event;
      queueMicrotask(() => {
        if (target.isConnected && cardFocusRef.current === target) keysInCardRef.current = false;
      });
    };
    const pressed = () => { keysInCardRef.current = false; };
    card.addEventListener("focusin", into);
    card.addEventListener("focusout", out);
    document.addEventListener("pointerdown", pressed, true);
    return () => {
      // Nor is it where the user is once the editor is closed, or opened again.
      keysInCardRef.current = false;
      cardFocusRef.current = null;
      card.removeEventListener("focusin", into);
      card.removeEventListener("focusout", out);
      document.removeEventListener("pointerdown", pressed, true);
    };
  }, [open]);
  useLayoutEffect(() => {
    if (!keysInCardRef.current) return;
    const focused = document.activeElement;
    if (focused && focused !== document.body) return;
    keysInCardRef.current = false;
    // Only where the control the keys were on has gone: one still there gave the focus up, and
    // a render can come before the focusout's check says so.
    if (cardFocusRef.current?.isConnected) return;
    const shown = panelRef.current?.querySelector("[data-editor-panel]");
    (shown?.querySelector('[data-frame-template] > button[aria-current="true"]')
      ?? shown?.querySelector("[data-frame-template] > button")
      ?? shown?.querySelector("button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)"))?.focus();
  });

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
  // With something selected it is let go of first, one level at a time where that is in a
  // group (docs/edit-document.md 8.11).
  const editorLayer = useLayer(open, {
    kind: "surface",
    z: Z.editor,
    escapeFromFields: false,
    onEscape: () => {
      const next = escaped(edit.doc, selectedIds);
      if (next) setSelectedIds(next);
      else onClose?.();
    },
  });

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
    // Export follows the tool. Save and Save As always act on the full edit.
    const shortcut = matchShortcut(event, ["editor", "global"])?.id;
    if (shortcut === "app.export") {
      event.preventDefault();
      if (event.repeat) return;
      if (tool === "split") {
        if (splitCanExport) void splitExportRef.current?.();
      } else {
        void handleSaveAs();
      }
      return;
    }
    if (shortcut === "editor.save" || (shortcut === "editor.saveAs" && offersOverwrite)) {
      event.preventDefault();
      void (shortcut === "editor.save" ? handleSave : handleSaveAs)();
      return;
    }
    // What is selected, in the layers panel or on the canvas, in every tool the layers are
    // not locked in (editorTools.js, docs/edit-document.md 8.11).
    const onLayers = !layersLocked;
    if (LAYER_SHORTCUTS[shortcut]) {
      // Not the page's either (⌘[ is Back in a browser).
      event.preventDefault();
      const key = LAYER_SHORTCUTS[shortcut];
      if (event.repeat && ONCE_A_PRESS.has(key)) return;
      if (onLayers && selectedIds.size > 0) layerMenuAction(key, [...selectedIds]);
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "c" && onLayers && selectedIds.size > 0) {
      event.preventDefault();
      copySelection();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "v" && onLayers) {
      event.preventDefault();
      pasteClipboard();
      return;
    }
    if ((event.key === "Delete" || event.key === "Backspace") && onLayers && selectedIds.size > 0) {
      event.preventDefault();
      deleteSelection();
      return;
    }
    // What is selected moves a screen pixel, ten with Shift, as a drag of it would: in
    // Text and Frame, where the canvas drags it (8.11). A row the keyboard walks has had
    // its arrows already (layers/treeKeys.js).
    const nudge = NUDGES[event.key];
    if (nudge && layerTool && !event.metaKey && !event.ctrlKey && !event.altKey && !event.target?.closest?.(SLIDER)) {
      const { ids, leaves } = stageSelection.moved;
      const rect = screenOutputRect || screenImageRect;
      if (!leaves.length || !rect) return;
      event.preventDefault();
      const by = event.shiftKey ? 10 : 1;
      const move = { dx: (nudge[0] * by) / rect.width, dy: (nudge[1] * by) / rect.height };
      layerGestures.nudge(ids, move);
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
    // An arrow let go of: what it nudged is a step, wherever the focus went meanwhile.
    if (NUDGES[event.key]) layerGestures.endNudge();
    if (shouldIgnoreKey(event)) return;
    if (event.key === " ") {
      setSpacePressed(false);
    }
  });
  const onReleaseArrows = useEffectEvent(() => layerGestures.endNudge());
  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event) => onEditorKeyDown(event);
    const handleKeyUp = (event) => onEditorKeyUp(event);
    // Let go of in another window, or after the editor closed, Space says nothing:
    // it would go on moving the view, and keep the pointer from the sticker's box.
    const releaseSpace = () => setSpacePressed(false);
    // An arrow let go of in another window: the nudge it did is a step.
    const releaseKeys = () => {
      releaseSpace();
      onReleaseArrows();
    };
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", releaseKeys);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", releaseKeys);
      releaseSpace();
    };
  }, [open]);

  if (!open) return null;

  // Until this photo's edit begins (a RAW waits seconds for its picture) it is still the
  // one of the photo before.
  const edited = editIsEdited && editBegun;
  const exportSize = exportSizeOf(edit.doc, editLayout, s1);
  const exportPixels = exportPixelsOf(edit.doc, editLayout, s1);
  const exportLimit = exportLimitOf(edit.doc, editLayout, s1);
  // The photo as the crop tool turns it.
  const turnedSize = s1 && (quarterTurns % 2 ? { width: s1.h, height: s1.w } : { width: s1.w, height: s1.h });
  // Which ratio cell the artboard is, the other way round or not; none where it does not
  // hug the photo, and has no ratio to turn.
  const orientation = boardOf(edit.doc).size.mode === "hug" && editLayout?.photo ? orientationOf(edit.doc, editLayout) : null;
  // The photo's window, where the plan puts the photo (planPhotoRect), and where what is in
  // it goes there: the whole photo as it is turned, and its depth map, by the one map from
  // where the layout has the photo to where the plan has it.
  const photoWindow = windowView ? planPhotoRect ?? windowView.contentRect : null;
  const waitedOver = (windowView && planPhotoRect) || screenImageRect; // where a wait is said
  const inPhotoWindow = (rect) => {
    const from = windowView.contentRect;
    const sx = from.width > 0 ? photoWindow.width / from.width : 1;
    const sy = from.height > 0 ? photoWindow.height / from.height : 1;
    return { x: (rect.x - from.x) * sx, y: (rect.y - from.y) * sy, width: rect.width * sx, height: rect.height * sy };
  };
  // The photo and the artboard have no box of their own on the canvas: selected, or with
  // the pointer on their row, they are outlined there (8.4), in Text and Frame.
  const stageOutlines = [
    { id: photoOf(edit.doc).id, kind: "photo", rect: planPhotoRect },
    { id: boardOf(edit.doc).id, kind: "artboard", rect: stageRect },
  ].flatMap(({ id, kind, rect }) => {
    const how = selectedIds.has(id) ? "selected" : hover?.id === id ? "hovered" : null;
    return how && rect ? [{ kind, how, rect }] : [];
  });
  const dimsLabel = (() => {
    if (!s1 || !(imageRect || isReadAgain)) return null;
    const dims = `${s1.w} × ${s1.h}`;
    // Split: the artboard at the photo's own size, which the panels are cut at whatever
    // the export's size (D5), and each panel in its whole pixels.
    if (tool === "split") {
      if (!splitBoard) return `· ${dims}`;
      const board = `${isNativeScale(savedScale) ? "" : `${t("artboard.exportNative")} `}${splitBoard.w} × ${splitBoard.h}`;
      const panels = panelSizeLabel(splitTool.windows);
      return panels ? `· ${board} · ${t("overlay.tools.split")} ${splitTool.count} × ${panels}` : `· ${board}`;
    }
    // Crop and Split are of the photo; the other tools of what is saved: the artboard's
    // row says the same (8.1).
    if (!showCropUi) return `· ${exportSize ?? dims}`;
    // The free angle is a rotation about the crop's centre and does not change the scale.
    const scale = imageRect && turnedSize.width / imageRect.width;
    const box = scale ? [cropRect.width * scale, cropRect.height * scale] : [crop.w * turnedSize.width, crop.h * turnedSize.height];
    return `· ${dims} · ${t("overlay.tools.crop")} ${box.map(Math.round).join(" × ")}`;
  })();

  // What a version is compared with: the photo itself, also where the edit is on another picture
  // of it. And which of the versions that is; a repaint only the library has is none, and is
  // called as the panel that lists it does.
  const comparedWith = pixelPath ?? originalPicture.comparePath;
  const compared = versionRows.find(({ via, path }) => via && path === compareState?.afterPath);

  // The artboard's panel, the Frame tool's and Properties' with nothing selected.
  const artboardProps = {
    layers: displayLayers,
    selectedIds,
    layerOf: shownLayerOf,
    onPatchCoalesced: coalescePatch,
    isAttached: (id) => attachedIds.has(id),
    hasSceneDepth: !!depthField,
    styleBasis,
    ...selectionEdits,
    onReset: clearFramePreset,
    onUndo: handleUndo,
    onRedo: handleRedo,
    canUndo: historyIndex > 0,
    canRedo: historyIndex >= 0 && historyIndex < history.length - 1,
    framePresets: frameTool.templates,
    frameThumbs: frameTool.thumbs,
    frameCellAspect: frameTool.cellAspect,
    currentTemplate: componentOf(edit.doc)?.id ?? null,
    onApplyPreset: applyFramePreset,
    onClearPreset: clearFramePreset,
    onSaveTemplate: saveFrameTemplate,
    onRenameTemplate: (id, name) => frameTool.renameTemplate(id, name),
    onDuplicateTemplate: (id, name) => frameTool.duplicateTemplate(id, name),
    onDeleteTemplate: (id) => frameTool.deleteTemplate(id),
    changedElements: instanceEdits.changed,
    removedElements: instanceEdits.removed,
    onRestoreAll: instanceEdits.restoreAll,
    onRestoreRemoved: instanceEdits.restore,
    detachFrame: { onDetach: treeEdits.detachFrame, reason: whyFrameStays(edit.doc, editLayout) },
    ...elementEdits,
    ...depthPosition,
    onAddFrameInfo: (key, tokenSource) => addFrameText({
      text: frameTool.resolveSource(tokenSource), tokenSource, secondary: key === "lens_model" || key === "exif",
    }),
    onAddFrameText: () => addFrameText({ text: t("frame.newText") }),
    onPlaceLogo: (logo) => placePersonalLogo(logo),
    cameraLogo: frameTool.cameraLogo,
    onPlaceCameraLogo: (mark) => placeCameraLogo(mark),
    onChooseCameraLogo: (logo, scope) => chooseCameraLogo(logo, scope),
    canAdd: loadState === "ready",
    canvasPad: editorState.canvas?.pad,
    canvasBg: editorState.canvas?.bg,
    canvasAspect: editorState.canvas?.aspect ?? null,
    canvasPhoto: editorState.canvas?.photo ?? null,
    bgPalette,
    bgPaletteNow: plain.palette.get,
    onCanvasPad: (patch) => {
      // Live (no history) while dragging the slider — keeps it smooth.
      const s = editorStateRef.current;
      applyCanvasPad({ ...s.canvas.pad, ...patch });
    },
    onCanvasPadCommit: () => recordState(editorStateRef.current),
    onCanvasBg: (nextBg, { live = false } = {}) => {
      // A slider, or the colour picker, mid-drag: show it, record on release.
      if (live) {
        const s = editorStateRef.current;
        bgLiveRef.current = true;
        applyState({ ...s, canvas: { ...s.canvas, bg: nextBg } });
        return;
      }
      // A margin, corners and a shadow come with a background made
      // from the photo, as apply_frame gives them (photoBgPatch).
      recordCanvasInTurn((canvas) => photoBgPatch(canvas, nextBg));
    },
    // The colour picker let go of: the background it has put on screen, as it is now. None
    // (a press that chose nothing, the picker closed after a drag): no step.
    onCanvasBgCommit: () => {
      if (!bgLiveRef.current) return;
      const { bg } = editorStateRef.current.canvas;
      recordCanvasInTurn((canvas) => photoBgPatch(canvas, bg));
    },
    onCanvasAspect: (aspect) => recordCanvasInTurn(() => ({ aspect })),
    canvasOrientation: orientation,
    canvasLandscape: editLayout.size.w > editLayout.size.h,
    onCanvasRotate: orientation ? rotateBoard : undefined,
    // A camera's picture is turned by how it is held (MockupControls).
    canvasRotateLocked: !!camera,
    exportScale: boardOf(edit.doc).export?.scale ?? null,
    exportSize,
    exportEdge: exportPixels ? Math.max(exportPixels.w, exportPixels.h) : null,
    exportLimit,
    onExportScale: chooseExportScale,
    onSplit: (button) => openToolFrom("split", button),
    onCanvasPhoto: applyCanvasPhoto,
    onCanvasPhotoCommit: () => recordState(editorStateRef.current),
    canvasMockup: mockupAsset ? camera : null,
    mockupRotation: mockupAsset && contentDims
      ? mockupRotation(mockupAsset, camera, contentDims.width, contentDims.height)
      : 0,
    onCanvasMockup: changeMockup,
    mockupMissing: frameTool.mockupMissing,
  };
  // The layer of Properties' layer panel: the one selected, hidden or not, in the numbers the
  // panel shows.
  const inspectedLayer = panel === "layer" ? [...selectedIds].map(shownLayerOf).find(Boolean) ?? null : null;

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
        sourceLabel={labelOf(output)}
        edited={edited}
        dimsLabel={dimsLabel}
        saving={saving}
        choosing={choosing}
        showPresets={api.can("fileSystem")}
        split={tool === "split"}
        ready={loadState === "ready"}
        offersOverwrite={offersOverwrite}
        canOverwrite={canOverwrite}
        overwriteReason={overwriteReason}
        hasChanges={hasChanges}
        onSaveAs={handleSaveAs}
        onOverwrite={handleOverwrite}
        folder={fileSaveFolder}
        addToFolder={folderJoin.addToFolder}
        onAddToFolderChange={folderJoin.setAddToFolder}
        onClose={onClose}
        t={t}
      />

      {/* clip, not hidden: the view must never scroll (as body, index.css). hidden still lets
          the page scroll it: a caret taken past its edge (End, or typing, zoomed in) was
          brought into view so, the floating panel and the rail went off the screen, and the
          layer canvas, drawn for the view where it is, went with them: the layers were gone
          until the editor was closed. Where the view is, is the pan's alone. */}
      <div
        ref={viewportRef}
        data-editor-viewport="true"
        className="relative min-h-0 flex-1 overflow-clip bg-app"
        style={{ cursor: spacePressed && beginPan ? "grab" : panning ? "grabbing" : "default" }}
        onPointerDown={spacePressed ? beginPan : undefined}
        onPointerMove={viewportPointerMove}
        onPointerUp={viewportPointerEnd}
        onPointerCancel={viewportPointerEnd}
      >
        {/* Nothing drawn yet: the catalog's preview stands in, dimmed. */}
        {(loadState === "loading" && !isReadAgain) || lutSource.rendering ? (
          <EditorLoading
            previewPath={imageRect ? null : output?.preview_hd_path || output?.image_preview_hd_path || output?.image_preview_path || output?.preview_path || null}
            viewportSize={viewportSize}
            over={waitedOver}
            label={isRaw && awaitingSource ? t("overlay.renderingRaw")
              : lutSource.rendering || lutSource.sourceOverride ? t("lut:base.rendering")
              : t("overlay.loading")}
            hint={isRaw && awaitingSource ? t("overlay.renderingRawHint") : null}
          />
        ) : null}
        {loadState === "error" ? <div className="absolute inset-0 grid place-items-center text-[13px] text-muted">{loadError || t("overlay.decodeError")}</div> : null}

        <HeldStage held={isReadAgain} over={waitedOver} label={t("image.versions.state.preparing")}>
          {imageRect ? (
            <>
              {windowView ? (
                <>
                  {/* The output (Text, Frame, LUT). In a frame the artboard, drawn as
                      saveImage renders it, and over it a window as large as the
                      photo, to take hold of it by; without one, the CROPPED photo
                      in that window, which clips it. */}
                  {framed && (
                    <PlanCanvas
                      mode="artboard"
                      ref={planCanvasRef}
                      rect={stageRect}
                      contentRect={windowView.contentRect}
                      view={stageView}
                      palette={plain.palette}
                      stage
                      size={viewportSize}
                      settled={latticeOn ? stageSettled : undefined}
                      onItsWay={onItsWay}
                      onDraw={countPlanDraw}
                    />
                  )}
                  <div
                    className="absolute overflow-hidden"
                    data-frame-photo={framed ? "true" : undefined}
                    style={{
                      left: `${photoWindow.x}px`, top: `${photoWindow.y}px`,
                      width: `${photoWindow.width}px`, height: `${photoWindow.height}px`,
                      // What the depth map is clipped to.
                      borderRadius: framed
                        ? `${photoRadiusPx(editorState.canvas?.photo, Math.min(photoWindow.width, photoWindow.height))}px`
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
                      {/* The whole photo, turned, in this window: the preview, or the sharp
                          raster of the crop where it serves, each in its own part of it. */}
                      {!framed && (
                        <PlanCanvas
                          mode="photo"
                          ref={planCanvasRef}
                          rect={inPhotoWindow(windowView.photoRect)}
                          view={stageView}
                          stage
                          onDraw={countPlanDraw}
                        />
                      )}
                      {depthMapVisible && depthField && (
                        <PlanDepthMap
                          field={depthField}
                          preview={previewSize}
                          turn={photoTurn}
                          style={{
                            left: `${inPhotoWindow(windowView.photoRect).x}px`,
                            top: `${inPhotoWindow(windowView.photoRect).y}px`,
                            width: `${inPhotoWindow(windowView.photoRect).width}px`,
                            height: `${inPhotoWindow(windowView.photoRect).height}px`,
                            opacity: 0.7,
                            // On a camera's "screen" the photo is not there to lie over.
                            visibility: mockupAsset && mockupHidesPhoto(camera) ? "hidden" : undefined,
                          }}
                        />
                      )}
                    </div>
                  </div>
                </>
              ) : (
                /* Rotating image layer — only the image rotates. Kept, hidden, in Split, which
                   shows the artboard drawn (SplitPicture), and drawn there too: a canvas
                   mounted anew is drawn before it is seen all the same (PlanCanvas). */
                <div
                  className="absolute inset-0"
                  style={{
                    ...(cropCenter ? { transform: `rotate(${freeAngle}deg)`, transformOrigin: `${cropCenter.x}px ${cropCenter.y}px` } : null),
                    ...(tool === "split" ? { visibility: "hidden" } : null),
                  }}
                >
                  {/* The whole photo, turned: what the crop, sticker and AI tools take hold of. */}
                  <PlanCanvas
                    mode="photo"
                    ref={planCanvasRef}
                    rect={screenImageRect}
                    view={stageView}
                    hit={tool === "split" ? null : photoHit}
                    stage={tool !== "split"}
                    onDraw={countPlanDraw}
                  />

                  {/* Show depth map (debug overlay), in the photo's box, under the same
                      turn: pixel-aligned with it at any zoom. */}
                  {depthMapVisible && depthField && tool !== "split" && (
                    <PlanDepthMap
                      field={depthField}
                      preview={previewSize}
                      turn={photoTurn}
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
                  {/* The layers, drawn (R5's 丙1): over the photo and its depth map, under
                      the hit boxes and handles and the outlines. */}
                  <LayerCanvas
                    ref={layerCanvasRef}
                    compositor={layerCompositor}
                    nodes={layerNodes}
                    rect={stageRect || screenImageRect}
                    size={viewportSize}
                    depth={layerDepth}
                    wholePx={framed}
                    settled={latticeOn ? stageSettled : undefined}
                    typed={typedLayerId}
                    typedBox={typedBoxRef}
                    resizing={resizedLayers}
                    pictures={stickerImageCache}
                  />
                  {/* Of one opening: the same id is another text in the next one's document. */}
                  <TextCanvas
                    key={openingKey}
                    layers={displayLayers}
                    selection={stageSelection}
                    imageRect={stageRect || screenImageRect}
                    placed={placed}
                    onPick={pressOnStage}
                    onSelect={setSelectedIds}
                    onOpen={openOnStage}
                    onPatch={patchLayersLive}
                    onLayersCommit={commitCurrent}
                    onGestureStart={layerGestures.start}
                    onGesture={layerGestures.move}
                    onGestureEnd={layerGestures.end}
                    onEditingChange={setTypedLayerId}
                    onDraft={draftTyped}
                    editBoxRef={typedBoxRef}
                    onResizingChange={setResizedLayers}
                    pinnedSide={pinnedSide}
                    tool={tool}
                    backgroundPanRect={planPhotoRect || screenImageRect}
                    onBackgroundPointerDown={beginOutputViewPan}
                    onBackgroundDoubleClick={onPhotoDoubleClick}
                    lockedIds={lockedLayerIds}
                    hovered={hoveredOf(edit.doc, selectedIds, hover, boxedIds)}
                    onHover={hoverOnStage}
                    stickerPicture={stickerPicture}
                  />
                  {stageOutlines.map(({ kind, how, rect }) => (
                    <div
                      key={kind}
                      data-stage-outline={kind}
                      className="pointer-events-none absolute"
                      style={{
                        left: rect.x, top: rect.y, width: rect.width, height: rect.height, zIndex: 16,
                        outline: `1px solid rgba(210, 160, 90, ${how === "selected" ? 1 : 0.5})`,
                      }}
                    />
                  ))}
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

              {/* Until the picture of the artboard is drawn (a font on its way, a picture of
                  another shape): the photo where the layout puts it, on the artboard's
                  background and camera, as Properties draws them. The picture covers it. */}
              {tool === "split" && splitBox && !splitPicture.canvas && contentDims && (
                <div data-split-placeholder="true">
                  {splitPicture.soft ? (
                    <SplitSoft soft={splitPicture.soft} box={splitBox} />
                  ) : (
                    <PlanCanvas
                      mode="artboard"
                      rect={splitBox}
                      contentRect={splitPhotoRectOf(editLayout, splitBox)}
                      view={splitView}
                      palette={plain.palette}
                      size={viewportSize}
                    />
                  )}
                </div>
              )}
              {tool === "split" && splitBox && <SplitPicture picture={splitPicture} box={splitBox} />}
              {tool === "split" && splitTool.rectPx && (
                <SplitOverlay
                  rect={splitTool.rectPx}
                  count={splitTool.count}
                  windows={splitTool.windows}
                  board={splitTool.board}
                  box={splitBox}
                  viewportSize={viewportSize}
                  onBeginResize={splitTool.beginResize}
                  onBeginMove={splitTool.beginMove}
                />
              )}
            </>
          ) : null}
        </HeldStage>

        <LayersPanel
          shown={layersShown}
          doc={editBegun ? edit.doc : null}
          layout={editLayout}
          selectedIds={selectedIds}
          onSelectionChange={setSelectedIds}
          onPick={pickLayers}
          t={t}
          depth={!!depthField}
          size={exportSize}
          photoThumb={photoThumb}
          frozen={layersLocked}
          onHover={hoverRow}
          onShow={(id) => toggleRows(toggleShown, [id])}
          onLock={(id) => toggleRows(toggleLocked, [id])}
          onRename={(id, name) => layersCommand((doc) => renameNode(doc, id, name))}
          onMove={treeEdits.move}
          allows={treeEdits.allows}
          actionsOf={treeEdits.actionsOf}
          newVersion={newVersion}
          onAction={layerMenuAction}
          canPaste={() => getCopiedLayers().length > 0}
          canCopy={canCopy}
          onOpen={openLayersPanel}
          onCollapse={collapseLayersPanel}
        />

        <div className="pointer-events-none absolute right-3 top-1/2 z-20 flex -translate-y-1/2 items-center gap-3">
          <PanelChrome ref={panelRef} width={PANEL_WIDTH}>
            {/* Each panel's root says which it is (data-editor-panel): a plain block,
                no part of the panel's layout. */}
            {tool === "crop" ? (
              <div data-editor-panel={panel}>
                <CropPanel
                  t={t}
                  aspectKey={aspectKey}
                  onCommitAspect={commitAspect}
                  onTurn={(dir) => turnPhoto((geometry) => turnGeometry(geometry, dir))}
                  onMirror={(axis) => turnPhoto((geometry) => mirrorGeometry(geometry, axis))}
                  imageZoom={cropView.zoom}
                  minZoom={turnedSize ? minZoomOf(editOf(editorState, cropView), transformedPreview ?? turnedSize) : 0}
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
                  onUndo={handleUndo}
                  canUndo={historyIndex > 0}
                  onRedo={handleRedo}
                  canRedo={historyIndex >= 0 && historyIndex < history.length - 1}
                  onDone={finishCrop}
                  ready={loadState === "ready"}
                />
              </div>
            ) : tool === "frame" ? (
              <div data-editor-panel={panel}>
                <ArtboardInspector {...artboardProps} />
              </div>
            ) : tool === "inspect" ? (
              <div data-editor-panel={panel}>
                <InspectPanel
                  panel={panel}
                  artboard={artboardProps}
                  image={{
                    lut: editBegun ? editorState.lut : null,
                    hasLut: lutAvailable,
                    onCrop: (button) => openToolFrom("crop", button),
                    onLut: (button) => openToolFrom("lut", button),
                    cutout: {
                      onOpen: (button) => openToolFrom("sticker", button),
                      locked: !api.can("stickerExtract"),
                      hint: t(LOCKED_HINT_KEY, { ns: "common" }),
                    },
                    repaint: {
                      onOpen: (button) => openToolFrom("ai", button),
                      busy: !!repaintingAssetId && repaintingAssetId === source?.asset_id,
                    },
                    versions: newVersion || versionRows.length > 1 ? {
                      rows: versionRows,
                      onUse: photoSources.use,
                      onCompare: (of) => setCompareState({ afterPath: versionRows.find((row) => row.sid === of).path }),
                      newVersion,
                    } : null,
                    depth: {
                      hasSceneDepth: !!depthField,
                      depthDue: reopened.lacksDepth,
                      depthGenerating,
                      depthError,
                      onComputeDepth: rendition ? handleComputeDepth : null,
                      onClearDepth: handleClearDepth,
                      depthFeather,
                      onDepthFeatherChange: setDepthFeather,
                      onDepthFeatherCommit: flushLayerCommit,
                      depthMapVisible,
                      onToggleDepthMap: setDepthMapVisible,
                      depthModel,
                      onPickDepthModel: handlePickDepthModel,
                      onResetDepthModel: handleResetDepthModel,
                    },
                  }}
                  layer={inspectedLayer}
                  inspector={{
                    onPatchCoalesced: coalescePatch,
                    hasSceneDepth: !!depthField && !!inspectedLayer && attachedIds.has(inspectedLayer.id),
                    ...depthPosition,
                    ...elementEdits,
                  }}
                  template={inspectedLayer && elementEdits.elementOf(inspectedLayer.id) ? {
                    name: templateName(componentOf(edit.doc), t),
                    changed: instanceEdits.changed > 0 || instanceEdits.removed.length > 0,
                    onSwitch: () => setSelectedIds(new Set([frameOf(edit.doc).id])),
                    onRestoreAll: instanceEdits.restoreAll,
                  } : null}
                  isAttached={(id) => attachedIds.has(id)}
                  styleBasis={artboardProps.styleBasis}
                  {...selectionEdits}
                  onReset={clearFramePreset}
                  onUndo={handleUndo}
                  onRedo={handleRedo}
                  canUndo={historyIndex > 0}
                  canRedo={historyIndex >= 0 && historyIndex < history.length - 1}
                />
              </div>
            ) : tool === "text" ? (
              <div data-editor-panel={panel}>
                <TextPanel
                  layers={displayLayers}
                  selectedIds={selectedIds}
                  layerOf={shownLayerOf}
                  onPatchCoalesced={coalescePatch}
                  onAddText={addText}
                  onAdd={addShownLayers}
                  onSelectionChange={setSelectedIds}
                  onReset={resetText}
                  onUndo={handleUndo}
                  onRedo={handleRedo}
                  canUndo={historyIndex > 0}
                  canRedo={historyIndex >= 0 && historyIndex < history.length - 1}
                  hasSceneDepth={!!depthField}
                  depthGenerating={depthGenerating}
                  depthError={depthError}
                  onDepthSignpost={openDepthFrom}
                  isAttached={(id) => attachedIds.has(id)}
                  {...depthPosition}
                  styleBasis={styleBasis}
                  {...elementEdits}
                  {...selectionEdits}
                />
              </div>
            ) : tool === "split" ? (
              <div data-editor-panel={panel}>
                <SplitPanel
                  t={t}
                  aspectKey={splitTool.aspectKey}
                  customAspect={splitTool.custom}
                  onCommitAspect={splitTool.commitAspect}
                  count={splitTool.count}
                  isAutoCount={splitTool.isAutoCount}
                  onCommitCount={splitTool.commitCount}
                  board={splitTool.board}
                  windows={splitTool.windows}
                  region={splitTool.region}
                  picture={splitPicture}
                  onResetRegion={splitTool.resetRegion}
                  preset={preset}
                  choosing={splitExport.choosing}
                  outputDir={resolveSplitOutputDir(originPath, splitOutputDir, splitSubfolder)}
                  subfolder={splitSubfolder}
                  onSubfolderChange={setSplitSubfolder}
                  onChooseFolder={chooseSplitFolder}
                  onUseOriginalFolder={splitOutputDir ? forgetSplitDir : null}
                  folder={fileSaveFolder}
                  addToFolder={folderJoin.addToFolder}
                  onAddToFolderChange={folderJoin.setAddToFolder}
                  canExport={splitCanExport}
                  exporting={splitExport.exporting}
                  progress={splitExport.progress}
                  onExport={() => splitExportRef.current?.()}
                  onUndo={handleUndo}
                  canUndo={historyIndex > 0}
                  onRedo={handleRedo}
                  canRedo={historyIndex >= 0 && historyIndex < history.length - 1}
                />
              </div>
            ) : tool === "lut" ? (
              <Suspense fallback={null}>
                {/* Inside the Suspense: there once the panel's chunk is. */}
                <div data-editor-panel={panel}>
                  <LutPanel
                    tool={lutTool}
                    lut={editorState.lut}
                    base={lutTool.base}
                    onUndo={handleUndo}
                    canUndo={historyIndex > 0}
                    onRedo={handleRedo}
                    canRedo={historyIndex >= 0 && historyIndex < history.length - 1}
                  />
                </div>
              </Suspense>
            ) : tool === "sticker" ? (
              <div className="flex max-h-[calc(100vh-10rem)] flex-col overflow-hidden" data-editor-panel={panel}>
                <Suspense fallback={null}>
                  <StickerPanel
                    sourcePath={sourcePath}
                    sourceLabel={labelOf(source)}
                    pushToast={pushToast}
                    region={stickerTool.region}
                    onClearRegion={stickerTool.clear}
                    renderInput={stickerTool.renderInput}
                    cropped={stickerTool.cropped}
                    ready={stickerTool.ready}
                    picture={stickerTool.picture}
                    lut={editorState.lut}
                    grader={lutTool.grader}
                    onPlace={placeCutout}
                  />
                </Suspense>
              </div>
            ) : null}
            {usedRepaint && (
              <Suspense fallback={null}>
                <div className={tool === "ai" ? "flex max-h-[calc(100vh-10rem)] flex-col" : "hidden"} data-editor-panel={tool === "ai" ? panel : undefined}>
                  <AiRepaintPanel
                    key={openingKey}
                    inputPath={pixelPathOf(sid, sourcePath)}
                    outputBasePath={originPath}
                    originAssetId={source?.asset_id}
                    repaintingAssetId={repaintingAssetId}
                    versions={versionRows.map((row) => ({
                      ...row,
                      ...(!row.via && { previewPath: source?.preview_path ?? source?.image_preview_path }),
                    }))}
                    unreadable={photoSources.unreadable}
                    onUse={pickVersion}
                    onStarted={repaintStarted}
                    onResult={takeRepaint}
                    followed={tool === "ai" ? followedRepaint : null}
                    onCompareChange={setCompareState}
                    compareState={compareState}
                    folder={folderJoin.folder}
                    addToFolder={folderJoin.addToFolder}
                    onAddToFolderChange={folderJoin.setAddToFolder}
                    targetCollectionId={folderJoin.targetCollectionId}
                  />
                </div>
              </Suspense>
            )}
          </PanelChrome>

          <ToolRail tool={tool} onSelect={selectTool} t={t} />
        </div>

        {showCropUi ? (
          <AngleRuler
            value={freeAngle}
            viewportWidth={viewportSize.width}
            viewportHeight={viewportSize.height}
            centerX={placement?.centerX ?? stageCenterX(viewportSize)}
            disabled={loadState !== "ready"}
            onChangeStart={beginAngleDrag}
            onChange={updateAngle}
            onChangeEnd={endAngleDrag}
          />
        ) : null}

        {/* Compare overlay rendered outside viewport */}
      </div>

      {compareState?.afterPath && comparedWith ? (
        <BeforeAfterCompare
          beforePath={comparedWith}
          afterPath={compareState.afterPath}
          layout={compareState.layout}
          labels={[versionNameOf({ via: null }, t), compared ? versionNameOf(compared, t) : compareState.name]}
          onClose={() => setCompareState(null)}
          onLayoutChange={(layout) => setCompareState((s) => s ? { ...s, layout } : s)}
        />
      ) : null}
    </div>
    </LayerScope>
  );
}
