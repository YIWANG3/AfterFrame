import api from "../api";
import { Suspense, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useGraphicsBack } from "../graphicsLoss";
import { useTranslation } from "react-i18next";
import { DEFAULT_GEOMETRY, isWash } from "../../shared/editDocument.mjs";
import { FRAME_ID } from "../../shared/editRecipe.mjs";
import { fileName } from "../utils/format";
import { WHEEL_ZOOM_STEP } from "../utils/wheelZoom";
import { Panel as AiRepaintPanel } from "../../features/repaint/renderer/index.js";
import BeforeAfterCompare from "./editor/BeforeAfterCompare";
import HandwritingModal from "./editor/handwriting/HandwritingModal";
import InspectPanel from "./editor/inspect/InspectPanel";
import { titleOf } from "./editor/inspect/panelTitle";
import { versionNameOf } from "./editor/inspect/versionNames";
import { panelOf } from "./editor/inspect/panelOf";
import { ownLookOf } from "./editor/text/textStyleMemory";
import TextCanvas from "./editor/TextCanvas";
import { useFrameTool } from "./editor/state/useFrameTool";
import { useFramePlacement } from "./editor/state/useFramePlacement";
import { keyOfElement, useInstanceEdits } from "./editor/state/useInstanceEdits";
import { testHooks } from "../testHooks";
import { getSourceDimensions } from "./editor/render/canvasHelpers";
import { savedEdit, savedGroups } from "./editor/render/saveArgs";
import { layerDrawer } from "./editor/render/drawLayers";
import { outputNodes } from "./editor/render/drawables";
import { photoRadiusPx } from "./editor/render/frameBackdrop";
import { depthPlacement } from "./editor/render/depthProjection";
import { createLayerCompositor } from "./editor/render/layerCompositor";
import PlanCanvas, { LayerCanvas, PlanDepthMap } from "./editor/components/PlanCanvas";
import { mockupHidesPhoto, mockupRotation } from "./editor/render/mockupLayout";
import { isUserTemplate } from "./editor/frameUserTemplates";
import { orientationOf, setExportScale } from "./editor/doc/artboardCommands";
import { pinnedShift } from "./editor/doc/boxes";
import { holdBlobs } from "./editor/doc/blobStore";
import {
  backgroundMode, isOfPhoto, lutOf, sameGeometryAs, sameOutputShape, setBackground, setCrop, setFill, setMargins, setPhotoStyle, setRatio,
} from "./editor/doc/canvasCommands";
import { geometryOfPicture, lutOfPicture, pictureOfSelection } from "./editor/doc/pictureEdits";
import { boardOf, photoOf, setOcclusion } from "./editor/doc/commands";
import { frameInfoOf, withKinds } from "./editor/doc/frameInfo";
import { componentFromBuiltin, componentFromUserTemplate } from "./editor/doc/components";
import { applyTemplate as withTemplate, componentOf, frameOf, setMockup as withMockup, whyFrameStays } from "./editor/doc/frameCommands";
import {
  deletable, deleteNodes, kindOf, renameNode, setLocked, setShown, stepSiblings, toggleLocked, toggleShown,
} from "./editor/doc/layerCommands";
import { cameraOf, isNativeScale } from "./editor/doc/layout";
import { attachNode } from "./editor/doc/newNodes";
import { groupsAround, leavesOn, placeIn } from "./editor/doc/nodeTree";
import { ORIGINAL, isOnOriginal, sourceIdOf } from "./editor/doc/photoSources";
import { whyNoVersion } from "./editor/doc/flattened";
import { exportLimitOf, exportSizeOf } from "./editor/layers/exportSize";
import { clampedGeometry, freedGeometry } from "./editor/render/editOf";
import { plainCutOf } from "./editor/render/plainLayer";
import { exportPixelsOf, imageOf, savedScaleOf } from "./editor/render/renderPlan";
import { layerDensityOf, parentCornerOf, stageBoxOf } from "./editor/render/stageLattice";
import { onScreenPx, photoOnStage } from "./editor/render/photoOnStage";
import LayersPanel from "./editor/layers/LayersPanel";
import { lockedIds as lockedIdsOf } from "./editor/layers/layerTree";
import { entered, escaped, press } from "./editor/layers/picking";
import { hoveredOf, movedOf, stageSelectionOf } from "./editor/layers/stageSelection";
import EditorHeader from "./editor/components/EditorHeader";
import EditorLoading from "./editor/components/EditorLoading";
import HeldStage from "./editor/components/HeldStage";
import InsertBar from "./editor/components/InsertBar";
import PanelChrome from "./editor/components/PanelChrome";
import PanelHeader from "./editor/components/PanelHeader";
import PanelFooter from "./editor/components/PanelFooter";
import PhotoRail from "./editor/components/PhotoRail";
import CropPanel from "./editor/components/CropPanel";
import CropOverlay from "./editor/components/CropOverlay";
import CropPicture from "./editor/components/CropPicture";
import AngleRuler from "./editor/components/AngleRuler";
import SplitPanel from "./editor/components/SplitPanel";
import SplitOverlay from "./editor/components/SplitOverlay";
import SplitPicture, { SplitSoft } from "./editor/components/SplitPicture";
// The photo's pages are feature modules (features/): their hooks are called here like the
// editor's own (rules of hooks), their panels are lazy chunks, and what one draws over the
// canvas is found by the page (manifest `editorTool.overlay`).
import { Panel as LutPanel, PanelActions as LutActions, useTool as useLutTool } from "../../features/lut/renderer/index.js";
import { Panel as StickerPanel, cutoutNode, useTool as useStickerTool } from "../../features/sticker/renderer/index.js";
import { editorToolFeatures, layerSources } from "../../features/index.js";
import { useEditDocument } from "./editor/state/useEditDocument";
import { useLayerFields } from "./editor/state/useLayerFields";
import { useLayerGestures } from "./editor/state/useLayerGestures";
import { useEditorView } from "./editor/state/useEditorView";
import { useOriginalPicture } from "./editor/state/useOriginalPicture";
import { usePhotoPictures, useShownPicture } from "./editor/state/usePhotoPictures";
import { usePhotoSources, sourcePathOf } from "./editor/state/usePhotoSources";
import { useRepaintResults } from "./editor/state/useRepaintResults";
import { usePointerHeld } from "./editor/state/usePointerHeld";
import { colorsOfLook, lookOf, prepareLook } from "./editor/state/photoLook";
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
import { newPictureId, skipIdsOf } from "./editor/textState";
import { useCropSubject, useUneditedPicture } from "./editor/state/useCropSubject";
import { useCropTool } from "./editor/state/useCropTool";
import { rememberedSlices, useSplitTool } from "./editor/state/useSplitTool";
import { useSplitPicture } from "./editor/state/useSplitPicture";
import { panelSizeLabel } from "./editor/splitMath";
import { canExportSplit, useSplitExport } from "./editor/state/useSplitExport";
import { useSplitDestination } from "./editor/state/useSplitDestination";
import { useTextTool } from "./editor/state/useTextTool";
import { useImageInsert } from "./editor/state/useImageInsert";
import { useInsert } from "./editor/state/useInsert";
import { usePanelFocus } from "./editor/state/usePanelFocus";
import { PHOTO_PAGES, locksLayers, panelShown, railKeyOf, useRightCard } from "./editor/state/useRightCard";
import { useLayerSelection } from "./editor/state/useLayerSelection";
import { useLayersPanel } from "./editor/state/useLayersPanel";
import { useSelectionEdits } from "./editor/state/useSelectionEdits";
import { useTreeEdits } from "./editor/state/useTreeEdits";
import {
  baseViewFor, fitTransformFor, isWindowView, maxScaleFor, movesView, panViewBy, screenViewFor, shownTransformFor,
  showsFrame, splitBoxOf, splitPhotoRectOf, viewKind, viewOnPicture, zoomViewBy,
} from "./editor/state/editorView";
import { editOf, minZoomOf, turnedSize, wheelZoom } from "./editor/state/cropGestures";
import { useArtboardFit } from "./editor/state/useArtboardFit";
import { useCarriedCrop } from "./editor/state/useCarriedCrop";
import { useStickerImageCache } from "./editor/state/useStickerImageCache";
import { ungradedSrc } from "./editor/render/editedPicture";
import { loadSticker } from "./editor/render/stickerPictures";
import { canDecodeBlocks, decodeBlock } from "./editor/render/blockDecode";
import { useLayoutEnv } from "./editor/state/useLayoutEnv";
import { useLogoColor } from "./editor/state/useLogoColor";
import { useDepthModel } from "./editor/state/useDepthModel";
import { depthAvailable, useSceneDepth } from "./editor/state/useSceneDepth";
import { useAddToFolder } from "../hooks/useAddToFolder";
import { useEditorCorner } from "./CornerCards";
import { LOCKED_HINT_KEY } from "./DesktopOnly";
import { Z } from "../ui";
import { LayerScope, goesOn, keyPressesControl, ownsKeys, useLayer } from "../ui/layers";
import { matchShortcut } from "../shortcuts/store";
import { d4SwapsAxes, mirrorGeometry, turnGeometry } from "../../shared/editGeometry.mjs";
import { PHOTO_ID } from "../../shared/editRecipe.mjs";
import { enterAction, shouldIgnoreKey } from "./editor/keys";
import {
  canvasMockupAsset,
  hasPad,
  IDENTITY_VIEW_TRANSFORM,
  LAYERS_PANEL_EDGE,
  padEquals,
  RIGHT_CARDS_WIDTH,
  stageCenterX,
} from "./editor/imageMath";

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
// The names of the pages, Crop and Split, in the row over each.
const TITLES = {
  crop: "overlay.tools.crop", lut: "image.lut", cutout: "image.cutOut", repaint: "repaint:tool", stickers: "insert.sticker", split: "overlay.tools.split",
};
// How near the crop's box a press is still its handles', and how far one may go and be a click.
const CROP_SLACK = 16;
const CLICK_SLACK = 3;
const isInRect = ({ x, y }, rect, slack = 0) => (
  !!rect && x >= rect.x - slack && x <= rect.x + rect.width + slack && y >= rect.y - slack && y <= rect.y + rect.height + slack
);
// Where layers come from beside the editor's own: the stickers' library and its page.
const [stickerSource] = layerSources;

// What a page of the photo draws over the canvas, if anything.
function overlayOf(page) {
  if (!PHOTO_PAGES.has(page)) return null;
  const row = editorToolFeatures.find(({ key }) => key === page);
  if (!row) throw new Error(`No feature has the page "${page}"`);
  return row.Overlay;
}

// The pages of the photo this version lacks, by key, as their manifests say they are then
// (PhotoRail's `lacking`).
const lackingPages = () => Object.fromEntries(editorToolFeatures.filter(({ cap }) => !api.can(cap)).map(({ key, unavailable }) => [key, unavailable]));

// The canvas as it is laid out (doc/layout.js): the margins with the camera's body and
// the ratio's in them, and the camera as settled. What says whether there is an artboard.
const outputCanvasOf = ({ aspect }, layout) => ({ aspect, pad: layout.pad, mockup: cameraOf(layout) });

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
  // The stage's canvases by it: they are put up anew once all were lost.
  const graphics = useGraphicsBack();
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
    layout: editLayout, layoutRef, offBoard,
    depthFeather, setDepthFeather,
    history, historyIndex, historyRef, historyIndexRef, hasBegunRef, untouchedGeometryRef, partsNow,
    end: endEdit, seed: seedEdit, reopen: reopenEdit, setPhoto: setEditedPhoto,
    changeSource, newSid, knowSource, knownSources, sourceFiles, getProblems: getDocumentProblems, blobs,
    copyNodes, canCopy, hasCopied, paste,
    mapHistory, apply: applyState, applyDoc: applyDocEdit, record: recordState, recordGeometry, commitCurrent,
    browse, endBrowse, flushLayerCommit, nudge: nudgeDocument, endNudge, layoutOf, contextOf, crossings,
    applyTemplate, removeFrame, setMockup, command: documentCommand, commandCoalesced,
    undo: rawHandleUndo, redo: rawHandleRedo,
  } = useEditDocument(editorView, { envRef: layoutEnvRef, measureRef: layoutMeasureRef, fontsRef: layoutFontsRef });
  // All that is shown over the photo, as it is drawn on the output (render/drawables.js): where
  // the document has it, the plan or none, and what is wholly off the artboard too.
  const shownNodes = useMemo(() => outputNodes(edit.doc, { ...contextOf(edit.doc), layout: editLayout }), [edit, editLayout, contextOf]);
  const layerGestures = useLayerGestures({ editRef, contextOf, crossings, applyDoc: applyDocEdit, commitCurrent, flushLayerCommit, nudge: nudgeDocument, endNudge });
  const [spacePressed, setSpacePressed] = useState(false);
  const [viewPanning, setViewPanning] = useState(false); // for the cursor, and what waits for its end
  // The edit that is opened again, and how: once for each opening. It shows as it was saved,
  // with the photo selected; a photo is opened to be cropped.
  const recipe = useMemo(() => stored && withCameraMissing(stored, (id) => mockupById(id) !== null), [stored]);
  const opened = useMemo(() => openRecipe(recipe, { capabilities: api.capabilities, from: "original" }), [recipe]);
  const opensIn = {
    mode: !recipe ? "crop" : opened.inSplit ? "split" : "properties",
    selected: new Set(recipe && !opened.inSplit ? [PHOTO_ID] : []),
  };
  // What belongs to the photo for as long as it is open goes by this, not by the picture
  // there is of it: a RAW can have another by and by, and any photo one that was made of it.
  const openingKey = openingOf({ output, source });
  const owner = open ? openingKey : null;
  const [compareState, setCompareState] = useState(null); // { afterPath, afterPreview?, layout: "side"|"stack", name? }
  // What is selected, of the whole document, whatever picks it.
  const { selectedIds, setSelectedIds, selectLayers } = useLayerSelection({ doc: edit.doc, layout: editLayout });
  // What a group and several of them have in the right card.
  const selectionEdits = useSelectionEdits({
    doc: edit.doc, layout: editLayout, ids: selectedIds, editRef, contextOf, crossings, command: documentCommand, commandCoalesced, flushLayerCommit,
  });
  // What the right card shows: Properties, with the panel of what is selected or a page over
  // it, or Crop or Split. How it switches is said below, once this render knows what waits.
  const { hand } = usePanelFocus({ open, owner, cardRef: panelRef, rootRef: editorRootRef });
  const switchRef = useRef(null);
  const card = useRightCard({
    owner, opensIn, photoId: PHOTO_ID, selectedIds, setSelectedIds, switchRef, hand,
    keeps: (key, ids) => key === "lut" && !!pictureOfSelection(editRef.current.doc, ids),
  });
  const { mode, page } = card;
  const layersLocked = locksLayers(mode);
  // The camera the photo plays back on, when the frame has one, as the layout settled it. In its
  // display the photo has no panel: its corners, shadow and border are the display's.
  const camera = cameraOf(editLayout);
  const mockupAsset = canvasMockupAsset({ mockup: camera });
  const isInDisplay = !!mockupAsset && mockupHidesPhoto(camera);
  const ofSelection = panelOf(edit.doc, selectedIds);
  const panel = panelShown(card, ofSelection === "photo" && isInDisplay ? null : ofSelection);
  const panelNameRef = useRef(panel); // as of the last render, for what lands later
  panelNameRef.current = panel;
  useEditorCorner({ isOpen: open && !compareState, mode }); // a comparison covers the card
  // What a frame is made with (the logos, the user's templates) is read once its panel is
  // there, and is at hand from then until Crop or Split, not read again each time something
  // else is selected.
  const framesShown = panel === "frame";
  const colorsShown = framesShown || panel === "artboard"; // the photo's, for a background
  const [framesKept, setFramesKept] = useState(null);
  const framesFor = framesShown || (mode === "properties" && framesKept === owner) ? owner : null;
  if (framesFor !== framesKept) setFramesKept(framesFor);
  const { copySelection, pasteClipboard } = useTextTool({ copyNodes, paste, selectedIds, setSelectedIds });
  const lutAvailable = api.can("lut");
  const layersPanel = useLayersPanel(owner);
  // What the pointer is over, a layer on the canvas (`onStage`) or a row: outlined on the canvas.
  const [hover, setHover] = useState(null);
  const hoverRow = useCallback((id, isOver) => setHover((now) => (isOver ? { id, onStage: false } : now?.id === id ? null : now)), []);
  const hoverOnStage = useCallback((id, isOver) => setHover((now) => (isOver ? { id, onStage: true } : now?.id === id ? null : now)), []);
  // Changes of the frame wait for different things (logos, fonts, a LUT's grade): they
  // are made in the order they were asked for, so a later choice is what stays. One
  // still waiting is not made any more after an undo, a Clear, a mode or a page of the
  // photo's opened, on another photo, or once the editor is closed.
  const frameTurns = useTurns(owner);
  // Once the photo is overwritten its pixels are read from the copy held of it as it was
  // (pixelPathOf). Which picture is open goes on being said by the file's own name: that one is
  // in memory, and another name would load it again.
  const original = useHeldOriginal(owner, { reopens: !!recipe });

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
    lut: { active: page === "lut", available: lutAvailable },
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
  const splitTo = useSplitDestination({ owner, originPath });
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
    mapVisible: depthMapVisible,
    setMapVisible: setDepthMapVisible,
    compute: handleComputeDepth,
    clear: handleClearDepth,
    adopting: depthAdopting,
  } = depth;

  // Decoded sticker images for the layer renderer — the editor core's: layers
  // carry stickers whether or not the sticker feature is present.
  const stickerImageCache = useStickerImageCache(shownNodes);
  // A sticker's picture as the save draws it, for the stage's outline and shape: loading
  // where it was not asked for yet.
  const stickerPicture = useCallback((path) => {
    if (!path) return null;
    if (!stickerImageCache.has(path)) stickerImageCache.set(path, loadSticker(path));
    return stickerImageCache.get(path);
  }, [stickerImageCache]);

  // The pictures the stage's layers are drawn from (R5's plan 4.1, 4.2): the editor's,
  // kept from one view to the next (G17) as LayerCanvas comes and goes, the stickers' from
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

  // The model is chosen in Settings, which opens over the editor: the photo's depth is made again by it.
  const { depthModel } = useDepthModel({
    onExternalChange: () => { if (open && (depthField || depthGenerating)) void handleComputeDepth({ force: true }); },
  });

  // The title names the output, a sticker cut out of the photo the source: by the file
  // itself, not by the picture a RAW is edited from (its HD preview, a render in a cache).
  const labelOf = (item) => fileName(item?.image_path) || fileName(sourcePath) || item?.stem || "Selected asset";
  // How the photo is turned, straightened and cropped.
  const { geometry } = photoOf(edit.doc);
  const { orient, angle, crop } = geometry;
  // By what its pixels are cut and turned by, the same object while that is the same: nothing
  // of the photo is made anew for another ratio the same crop is held to. And that held inside
  // the photo, which the sharp raster, the LUTs' thumbnails and the cut-out go by.
  const cutGeometry = useMemo(
    () => freedGeometry(geometry),
    [orient.q, orient.flop, angle, crop.cx, crop.cy, crop.w, crop.h, geometry.overflow], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const heldGeometry = clampedGeometry(cutGeometry);
  // What the stage shows of the edit (editorView.js): what is saved, the cropped content in
  // its margins, through a window with the layers over it, or the plain crop-space photo.
  const view = viewKind(card);
  const inWindow = isWindowView(view);

  // The view that fits the edit there is now, in the margins its document is laid out with,
  // as the stage shows it: after a change, that is, not for one to come. Null without a
  // picture to fit: useArtboardFit makes the view right once there is one.
  function fitTransform() {
    if (!transformedPreview) return null;
    const edited = { ...geometryRef.current, pad: layoutRef.current.pad };
    return fitTransformFor(view, edited, { transformedPreview, viewportSize, placement });
  }

  function resetViewToFit() {
    const fitted = fitTransform();
    if (fitted) setArtboardView(fitted);
  }

  function applyCanvasPad(nextPad, { record = false } = {}) {
    if (padEquals(boardOf(editRef.current.doc).size.pad, nextPad)) return;
    // Layers are stored in full-photo coords, so a margin change doesn't move
    // them — the display derivation reflows automatically. Just record + fit.
    const make = (doc, { head }) => setMargins(doc, nextPad, head);
    if (record) recordState(make);
    else applyState(make);
    resetViewToFit();
  }

  // What `make` makes of the document, a ratio or a background, as one history
  // step; a new shape refits the view.
  function recordCanvas(make) {
    const { doc } = editRef.current;
    recordState(make);
    if (!sameOutputShape(doc, editRef.current.doc)) resetViewToFit();
  }

  // A canvas setting (the background, the ratio) in turn with the frame's changes that
  // wait: one asked for before it does not land on it. `make` makes it of the
  // document there is then. The frame is laid out again on it, in colours that
  // read on it, and that is no part of the step. On a background made from the photo,
  // once the photo as it is seen is read: those colours are there from the first frame.
  function recordCanvasInTurn(make) {
    return frameTurns.take(async (dropped) => {
      if (isOfPhoto(boardOf(make(editRef.current.doc, { head: null })).fill)) {
        await layoutEnv.readPhoto({ isWanted: () => !dropped() });
        if (dropped()) return;
      }
      bgLiveRef.current = false;
      recordCanvas(make);
    });
  }

  // The photo's corners / shadow while a slider drags (no history), then
  // committed as one step by onStyleCommit.
  function applyPhotoStyle(style) {
    applyState((doc, { head }) => setPhotoStyle(doc, style, head));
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

  // What is on screen and no step yet becomes one: a run of edits that waits, a wheel pan, a
  // slider still held, a number still typed. Its release adds none then. A drag on the stage or
  // of the crop goes on, and is a step at its own end.
  function commitWhatIsLive() {
    flushLayerCommit();
    flushWheelCommit?.();
    flushZoomSlider();
    if (historyIndexRef.current < 0 || activeInteraction || layerGestures.isActive()) return;
    bgLiveRef.current = false;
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
    stepWithView(step, editRef, () => (sourceIdOf(editRef.current.doc) === was ? fitTransform() : null));
    cropSubject?.setView({ zoom: 1 }); // the history has the photo's zoom, not the picture's
    if (frameOf(editRef.current.doc)?.component !== template) letGoOfFrameElements();
  }
  const handleUndo = () => stepHistory(rawHandleUndo);
  const handleRedo = () => stepHistory(rawHandleRedo);

  // A drag on the picture out of Crop: the view goes with it, the edit stays as it is.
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
  // Another picture of the same photo (the render of a RAW a LUT asks for, an HD preview that
  // came late, a repaint) keeps the panel, the edits and the history.
  const editBegun = useOpening({
    open, opening: openingKey, sourcePath,
    begin() {
      card.begin();
      setHover(null);
      setCompareState(null);
      zoomSliderFromRef.current = null; // a slider drag cut off by closing does not carry over
      bgLiveRef.current = false;
      carriedCrop.end();
      endEdit();
      setArtboardView(IDENTITY_VIEW_TRANSFORM); // review F7: don't carry a stale fit across photos
    },
  });
  // Two documents can have layers of the same ids, and until its own picture is made a layer
  // is drawn from the one its id had. Not as the opening changes: the stage still draws the
  // last document then.
  useLayoutEffect(() => {
    if (editBegun) layerCompositor.dispose();
  }, [editBegun, owner, layerCompositor]);

  // Photo + rotation/flip — bridges the loaded image and the transform state;
  // feeds the viewport geometry, save, and the templates' thumbnails. The same canvas for a
  // picture that comes back in the same turn: what is made of it is kept with it.
  const transformedPreview = previewSource && turnedPreview(previewSource, orient);

  // Crop and the LUT's page are of the added picture that is selected, if one is: else of the
  // photo.
  const chosenPicture = mode === "crop" || page === "lut" ? pictureOfSelection(edit.doc, selectedIds) : null;
  const chosenOriginal = useUneditedPicture(chosenPicture, blobs);
  const cropSubject = useCropSubject({
    picture: mode === "crop" ? chosenPicture : null, original: chosenOriginal, blobs, editRef, contextOf, apply: applyState, record: recordState,
  });
  // What Crop is of, as its tool goes by it.
  const cropped = cropSubject ?? {
    source: previewSource, turned: transformedPreview, geometry, geometryRef, view: cropView, viewRef: cropViewRef, setView: setCropView,
    apply: applyState, record: recordState,
  };
  // An undo took away the picture that was being cropped: that was not to crop the photo.
  const wasCroppingRef = useRef(null);
  useEffect(() => {
    const was = wasCroppingRef.current;
    wasCroppingRef.current = mode === "crop" ? cropSubject?.id ?? null : null;
    if (mode === "crop" && was && !cropSubject) card.back();
  }, [mode, cropSubject?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // The margins as the document is laid out: the user's, out from the camera's body when
  // the photo plays back on one, widened to the canvas ratio. The file is saved with the
  // same ones (saveArgs.js). The same object while they are the same.
  const { top: padTop, right: padRight, bottom: padBottom, left: padLeft } = editLayout.pad;
  const layoutPad = useMemo(
    () => ({ top: padTop, right: padRight, bottom: padBottom, left: padLeft }),
    [padTop, padRight, padBottom, padLeft],
  );
  // Viewport geometry (ref, measured size, placement, crop and image rect,
  // composed output view, coord mapping).
  const { viewportRef, viewportSize, viewportCorner, placement, cropRect, imageRect, outputView, pointFromClient } =
    useEditorViewport({
      open, transformedPreview: cropped.turned, geometry: cropped.geometry, kind: view, cropZoom: cropped.view.zoom, pad: layoutPad, inset: layersPanel.insetOf,
    });
  // The panel shows open where the stage gives up its left to it.
  const layersShown = viewportSize.left > 0;
  function collapseLayersPanel() {
    setHover(null);
    layersPanel.collapse(viewportSize);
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

  // Once there is a photo and a stage to put it on, what it opens with is recorded: all of
  // it and nothing on it, or the edit that was saved. That is the first step of the history
  // and what Edited goes by; Reset goes back to the geometry of all of it. Until the opening
  // has begun, the picture there is can be the last one's.
  useEffect(() => {
    if (!editBegun || !transformedPreview || !placement || hasBegunRef.current) return;
    // The slices it opens with: the panels' ratio last picked (useSplitTool).
    const photo = { ...editedPhoto(), slices: rememberedSlices() };
    if (recipe) reopen(photo);
    else seedEdit(photo);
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
    if (hasBegunRef.current && sourceImage && onOriginal) setEditedPhoto(editedPhoto());
  }, [sourceImage]); // eslint-disable-line react-hooks/exhaustive-deps

  // What the inspector shows of a layer and writes of it, and the words typed on the canvas:
  // the document's own nodes and the template's elements. (So is what the canvas, the arrow
  // keys and the align bar move: useLayerGestures, useSelectionEdits.)
  const layerFields = useLayerFields({ doc: edit.doc, layout: editLayout, editRef, contextOf, applyDoc: applyDocEdit, commandCoalesced, commitCurrent });

  const baseView = baseViewFor(view, outputView);

  // What of the layers is attached to the photo, by id: the rest is on the artboard
  // around it, where no depth goes over it.
  const attachedIds = useMemo(() => new Set(leavesOn(edit.doc, "photo").map(({ id }) => id)), [edit.doc]);
  // What the canvas lets the pointer through: what is locked, and a locked template's elements.
  const lockedLayerIds = useMemo(() => lockedIdsOf(edit.doc, editLayout), [edit.doc, editLayout]);
  // The layers that have a box on the canvas: a wash has none.
  const boxedIds = useMemo(() => new Set(shownNodes.filter((node) => !isWash(node)).map(({ id }) => id)), [shownNodes]);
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

  // Crop — pointer interactions + commit ops. Owns activeInteraction (cursor) and the
  // in-flight pointer/angle drag state. The wheel works everywhere but in Split. A
  // sideways one in Crop pans the photo under the box, which is an edit; the rest is the
  // view's alone.
  const {
    activeInteraction,
    commitAspect, commitTurn,
    beginCropResize, beginImagePan,
    handlePointerMove, handlePointerEnd,
    beginAngleDrag, updateAngle, endAngleDrag,
    updateZoom,
    flushWheelCommit,
  } = useCropTool({
    crops: cropped.crops,
    open: open && mode !== "split", previewSource: cropped.source, transformedPreview: cropped.turned, viewportSize, placement,
    viewportRef, cropViewRef: cropped.viewRef, setCropView: cropped.setView, pointFromClient,
    apply: cropped.apply, record: cropped.record, recordGeometry, commitCurrent, geometryRef: cropped.geometryRef, editRef,
    view: { kind: view, pan: panView, zoom: zoomView },
  });

  // Seamless split — the artboard's slices (doc/slices.js), written into the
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
    active: mode === "split", doc: edit.doc, layout: editLayout, board: splitBoard, box: splitBox,
    history: {
      command: documentCommand, applyDoc: applyDocEdit, commitCurrent, layoutOf, live: () => editRef.current, index: () => historyIndexRef.current,
    },
    pointFromClient,
  });
  const splitToolRef = useRef(splitTool);
  splitToolRef.current = splitTool;
  // The viewport routes pointer events to whichever of the two owns the drag.
  const viewportPointerMove = mode === "split" ? splitTool.handlePointerMove : handlePointerMove;
  const viewportPointerEnd = mode === "split" ? splitTool.handlePointerEnd : handlePointerEnd;

  // A drag on the picture, or anywhere with Space held: in Crop the photo moves under
  // the box, elsewhere the view, and nothing of what is saved (Split
  // has neither). A double click fits that view again. Neither where the stage is held.
  const beginPan = isReadAgain ? undefined : view === "workspace" ? beginImagePan : movesView(view) ? beginOutputViewPan : undefined;
  const panning = viewPanning || activeInteraction === "image-pan";
  const photoCursor = !beginPan ? "default" : panning && !spacePressed ? "grabbing" : "grab";
  const onPhotoDoubleClick = movesView(view) ? resetViewToFit : undefined;
  // What the photo is taken hold of by where it is the stage itself (Crop, the cut-out and
  // repaint pages): in the window view the window over it is.
  const photoHit = { onPointerDown: beginPan, onDoubleClick: onPhotoDoubleClick, cursor: photoCursor };
  // The depth map's: the preview's size.
  const previewSize = useMemo(() => previewSource && { w: previewSource.width, h: previewSource.height }, [previewSource]);

  useArtboardFit({
    stay: original.stay, kind: view, picture: { sid, preview: previewSource }, rect: baseView?.rect ?? null, viewportSize, turned: d4SwapsAxes(orient),
    fit: resetViewToFit,
    onPicture: (before, after) => setArtboardView((current) => viewOnPicture(current, before, after, fitTransform())),
  });
  const shownTransform = shownTransformFor(view, artboardView, baseView, viewportSize);
  const screenOutputView = screenViewFor(view, baseView, shownTransform);
  const screenOutputRect = screenOutputView?.rect ?? null;
  // In a frame the photo is drawn with it, by the artboard.
  const docFramed = showsFrame("artboard", outputCanvasOf(boardOf(edit.doc).size, editLayout), photoOf(edit.doc).style);
  const framed = inWindow && docFramed;

  // The part of the photo the crop keeps, sharp, in place of the preview's: the
  // preview is all of the photo at 2200 px, so a tight crop of it is soft.
  const roiBusy = viewPanning || !!activeInteraction;
  const { roi, frames, kept: keptRoi } = useRoiRaster({
    open, active: open && inWindow && !!placement, busy: roiBusy,
    source: sourceImage, previewSource, viewTransform: artboardView, geometry: heldGeometry,
  });

  const lut = lutOf(photoOf(edit.doc).adjustments);
  // The LUT (docs/lut-plan.md): the graded preview is drawn over the photo
  // at the chosen strength, and the save gets the LUT as a full-size step.
  const lutTool = useLutTool({
    open, opening: openingKey, active: page === "lut", previewSource, editRef, lut,
    picture: page === "lut" && chosenPicture ? {
      id: chosenPicture.id, lut: lutOfPicture(chosenPicture), geometry: geometryOfPicture(chosenPicture), source: chosenOriginal,
    } : null,
    // No thumbnails of the camera's JPEG only to throw them away.
    base: lutSource.base, baseReady: !lutSource.rendering,
    geometry: heldGeometry, roi, roiBusy, viewTransform: artboardView,
    apply: applyState, record: recordState, browse, endBrowse, prepareSource: lutSource.prepare, pushToast,
  });

  // Every way to another mode or page goes by this (useRightCard): none before the edit has
  // begun, which puts the opening's mode a second time, nor in the middle of a drag. What
  // waits is a step of its own first, each before what the switch adds. Neither the depth map
  // nor what of the frame is still on its way goes with one into what has no place for it.
  const canSwitch = editBegun && !activeInteraction && !splitTool.activeInteraction;
  switchRef.current = {
    canSwitch,
    land({ to }) {
      commitWhatIsLive();
      endAngleDrag();
      lutTool.flushBrowse();
      lutTool.stopComparing();
      setHover((now) => (now?.onStage ? null : now)); // a row under the pointer is there still
      if (to) setDepthMapVisible(false);
      if (to === "crop" || to === "split" || PHOTO_PAGES.has(to)) dropFrameChanges();
    },
  };

  // What the stage's picture of the photo is drawn of (PlanCanvas): in a frame the document's
  // view plan around the draft (useStageDraft), without one the whole photo turned, from the
  // picture there is (pickPicture).
  const pictures = {
    preview: previewSource, gradedPreview: lutTool.gradedPreview, gradedId: lutTool.gradedId,
    transformedPreview, gradedTransformed: lutTool.gradedTransformed,
    roi, gradedRoi: lutTool.gradedRoi, lutShown: lutTool.shown, frames, s1,
  };
  const grading = {
    strength: lutTool.strength, gradedRevision: lutTool.gradedRevision, gradeCurrent: lutTool.gradeCurrent,
  };
  const stageDraft = useStageDraft({ open, pictures, geometry: cutGeometry, ...grading });
  // The photo as it is seen, cropped, straightened and graded, of the preview (the photo's
  // plain layer): what the photo's row, the layout's samples and the templates' thumbnails
  // are made of. Its colours, for the artboard's swatch of them and a palette background
  // (on the stage, in Split, in the file): of the preview, whatever the sharp raster does
  // (乙 1), so they do not change when it comes; given to what draws them, not read off the
  // picture drawn (丙 9). Read while a panel that sets the background is shown, or it is of
  // them.
  const plain = usePlainLayer({
    open, pictures, geometry: cutGeometry, ...grading,
    paletteWanted: colorsShown || backgroundMode(boardOf(edit.doc).fill) === "palette",
  });
  const bgPalette = useSettledPalette(colorsShown, plain.palette);
  // The photo's row's picture in the layers panel (layers/PhotoThumb.jsx), made from it as
  // the templates' thumbnails are, again for another key; a test counts those drawn.
  const photoThumb = {
    key: plain.key,
    ready: plain.ready,
    make: plain.draw,
    onDrawn: testHooks()?.layerThumbMade,
  };
  // The size of the photo as it is seen, the plain layer's.
  const contentDims = useMemo(
    () => (transformedPreview ? plainCutOf(cutGeometry, { s1, base: transformedPreview }) : null),
    [transformedPreview, cutGeometry, s1],
  );

  // The stage's plan is made once (usePlanView): in a frame it is drawn; without one the
  // layers, their hit zones and what hides them go by it, and only then is it made. The
  // stage's photo without a frame is drawn without it, also before its preview.
  const pictureKey = `${openingKey}|${sid}`;
  const planViewOf = (mode, active, planned = true) => ({
    mode, active: open && active && (mode === "photo" || !!transformedPreview), planned, item: pictureKey,
    doc: edit.doc, layout: editLayout, s1, draft: stageDraft, contentDims, pictures, strength: lutTool.strength,
  });
  // In a frame the stage is the export's lattice at the artboard's width on screen (R5's C5b,
  // the owner's decision of 2026-12-16): the plan a save at that width makes, drawn one to one
  // on the screen's px by both canvases. Not in Split, nor where the layer canvas is
  // drawn at less than the screen's density (a stage past its budget). The width is applied
  // once a zoom, the window or the layers panel has been still (useStageWidth); meanwhile
  // the canvases are stretched over the layout's box, as before.
  const dpr = useDevicePixelRatio();
  const latticeOn = framed && !!screenOutputRect && !!(s1?.w && s1?.h)
    && !!viewportSize?.width && layerDensityOf(viewportSize, dpr) === dpr;
  const { width: stageW, settled: stageSettled } = useStageWidth({
    on: latticeOn, rect: screenOutputRect, dpr, scene: [openingKey, editLayout, dpr],
  });
  const stageView = usePlanView({ ...planViewOf(framed ? "artboard" : "photo", true, inWindow), width: stageW });
  // Split's stand-in, until its picture is drawn: the artboard, framed or not.
  const splitView = usePlanView(planViewOf("artboard", mode === "split"));
  // Where the output is drawn on the stage: on the lattice, the plan's px on the screen's
  // (exact), past the canvas's caps too (windowed, R5's C6b-2); else, and during a zoom, the
  // layout's box on screen (screenOutputRect itself).
  // What is drawn or placed on the output goes by it; the keyboard's nudge, the layout's
  // own fractions, by screenOutputRect.
  // Without a frame, in Properties, it is where the photo is painted, on whole px of the screen
  // (onScreenPx).
  const paintedView = useMemo(
    () => (screenOutputView && inWindow && !framed
      ? onScreenPx(screenOutputView, { turned: !!angle, dpr, corner: parentCornerOf(viewportCorner, dpr) })
      : screenOutputView),
    [screenOutputView, inWindow, framed, angle, dpr, viewportCorner],
  );
  const stageRect = stageBoxOf(paintedView?.rect ?? null, stageView.plan, dpr, { on: latticeOn && !stageView.alone });

  // Cut Out Subject: the part of the photo that is selected, and the picture of it
  // that detection looks at, held as on screen. No geometry until there is a photo and
  // a measured stage.
  const stickerTool = useStickerTool({ itemKey: openingKey, source: sourceImage, previewSource, geometry: placement ? heldGeometry : null });

  // The feature modules' hooks by page, for what the open one draws over the canvas
  // (each hook is called above by name — rules of hooks).
  const featureTools = { lut: lutTool, cutout: stickerTool };
  const PageOverlay = overlayOf(page);

  // The plan the layers, the photo's hit zone and outline, the depth map, what covers the
  // photo and the loading picture are placed by (R5 plan 4.1), as the stage and the file
  // draw them: the document's view plan at the photo's own size, the stage's (usePlanView:
  // where it throws, the last good one of this photo). None where the stage's is of the
  // photo alone (丙 18): then they go by the layout, as the stage's picture does.
  const layerPlan = stageView.alone ? null : stageView.plan;
  // Where each layer is drawn, by id (丙4, drawablesOf): TextCanvas puts its box there.
  const { placed, within: placedWithin, failed: placingFailed } = usePlacedLayers({ plan: layerPlan, blobs, on: inWindow, item: pictureKey });
  // Where the photo is on screen, what the crop keeps of it and all of it: where that plan
  // puts it in a frame, else where the layout has it (photoOnStage).
  const { photo: photoBox, whole: wholeBox } = useMemo(
    () => photoOnStage({ view: paintedView, stageRect, plan: layerPlan }),
    [paintedView, stageRect, layerPlan],
  );
  // What the stage's layer canvas draws (R5's plan 4.1, 丙3): the plan's nodes (`placed`), in
  // its order; and what is shown and is no node of it (a node dragged wholly off the
  // artboard) at its place in the document, as shownNodes has it. Without a plan,
  // shownNodes, a wash over the photo as the layout has it. Each says which groups it is
  // in that are seen through (`within`), where it is in any.
  // The wash's box, in millionths of the output: the nodes are the same for a box that
  // moved by less (a pan moves both), and the wash is drawn where the key says.
  const washKey = !placed && photoBox ? [
    (photoBox.x - stageRect.x) / stageRect.width, (photoBox.y - stageRect.y) / stageRect.height,
    photoBox.width / stageRect.width, photoBox.height / stageRect.height,
  ].map((v) => Math.round(v * 1e6)).join() : "";
  // Of what is no node of the plan, those groups by id: as a string, which is the same where
  // the document is another for something else.
  const outsideWithinKey = JSON.stringify(Object.fromEntries(shownNodes.filter(({ id }) => !placed?.has(id))
    .map(({ id }) => [id, groupsAround(edit.doc, id)]).filter(([, within]) => within.length)));
  // The picture that is held to be seen without its LUT.
  const comparedId = lutTool.comparing && chosenPicture ? chosenPicture.id : null;
  const layerNodes = useMemo(() => {
    if (!inWindow) return null;
    const [x, y, width, height] = washKey ? washKey.split(",").map((v) => Number(v) / 1e6) : [];
    const washRect = washKey ? { x, y, width, height } : null;
    const inGroups = (node, within) => (within ? { ...node, within } : node);
    const nodes = placed ? [...placed].map(([id, layer]) => inGroups({ id, layer }, placedWithin.get(id))) : [];
    const outsideWithin = JSON.parse(outsideWithinKey);
    let at = 0;
    for (const layer of shownNodes) {
      const i = placed ? nodes.findIndex((n) => n.id === layer.id) : -1;
      if (i >= 0) {
        at = i + 1;
        continue;
      }
      if (placed && isWash(layer)) continue;
      const node = { id: layer.id, layer: isWash(layer) && washRect ? { ...layer, rect: washRect } : layer };
      nodes.splice(at, 0, inGroups(node, outsideWithin[layer.id]));
      at += 1;
    }
    if (comparedId) return nodes.map((node) => (node.id === comparedId ? { ...node, layer: { ...node.layer, src: ungradedSrc(node.layer.src) } } : node));
    return nodes;
  }, [inWindow, placed, placedWithin, shownNodes, washKey, outsideWithinKey, comparedId]);

  // What hides the layers behind the subject on the stage's layer canvas (R5's plan 4.5): the
  // depth where the layers' plan has it, as a save hides them (canvas2d's paintLayers): its
  // matrix and clip in the plan's px, which LayerCanvas puts on the output's box on the
  // stage. None without a plan (a photo the plan cannot place is one the save refuses),
  // nor without a depth: the layers are drawn in front, as the file draws them.
  const layerDepth = useMemo(() => {
    if (!depthField || !inWindow || !layerPlan) return null;
    const image = imageOf(layerPlan);
    const behind = image?.masks?.depth;
    if (!behind?.matrix) return null;
    return {
      field: depthField, feather: behind.feather, placement: depthPlacement(depthField, behind.s1 ?? image.s1),
      matrix: behind.matrix, clip: behind.clip ?? null, planSize: layerPlan.size,
    };
  }, [depthField, inWindow, layerPlan]);

  // Layers are stored on the whole photo and shown on the output as each render reads
  // them (shownNodes, above): a change of the margins or the crop moves nothing that is
  // stored, and an undo or a redo has nothing to drift.

  // The crop panel's Reset, of what is set there. The margins, the split and the LUT are
  // other panels' to clear.
  function handleReset() {
    const untouched = cropSubject ? DEFAULT_GEOMETRY : untouchedGeometryRef.current;
    if (!untouched) return;
    // A wheel pan or the zoom slider still going is its own step first, or the undo of the
    // reset would not bring it back.
    flushWheelCommit?.();
    flushZoomSlider();
    // With nothing to reset only the zoom goes back. recordState would compare with the
    // current step, which can differ in what Reset leaves alone.
    if (sameGeometryAs(cropped.geometryRef.current, untouched)) cropped.setView({ zoom: 1 });
    else if (cropSubject) cropSubject.crops.record(untouched, { zoom: 1 });
    else recordState((doc, { head }) => setCrop(doc, untouched, { head }), { zoom: 1 });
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
        // The colours the stage has a background of the photo's colours in: of this edit's cut,
        // turn and LUT, where they are read by now.
        palette: held && colorsOfLook(lookFor(doc, held), lookTools),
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
      ...contextOf(doc), ...parts, doc, groups: savedGroups(doc, { offBoard: parts.offBoard, isAgain: !!recipe }),
      exportScale: savedScaleOf(doc, parts.layout, sizeOfSource(sourceImageRef.current)), versionOf: lutTool.versionOf,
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
        ...contextOf(edit.doc), doc: edit.doc, layout: editLayout, offBoard, depthFeather, groups: savedGroups(edit.doc, { offBoard, isAgain: !!recipe }),
        exportScale: savedScale, versionOf: lutTool.versionOf,
      }),
      depthField, rendition: savedPictureOf(edit.doc),
    },
    exportNative: isNativeScale(savedScale),
    buildSave,
    savedEdit: () => savedOf(partsNow()),
    canSave: () => loadState === "ready" && !!placement,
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
  // The artboard drawn for Split's stage and its panels' thumbnails, by the plan
  // the panels are cut by (useSplitPicture). What it is drawn with is buildSave's; the copy of
  // the stickers' pictures is of one opening, and is let go of with it.
  const splitPictures = useMemo(() => layerDrawer(stickerImageCache), [stickerImageCache, openingKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const splitPicture = useSplitPicture({
    open, active: mode === "split", doc: edit.doc, layout: editLayout, box: splitBox,
    dpr: typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, preview: previewSource, source: sourceImage,
    env: {
      depth: depthField, grade: lutTool.grader, lutVersion: lutTool.versionOf, pictures: splitPictures, blobs,
      measure: layoutMeasureRef.current, pictureSize: layoutEnvRef.current?.pictureSize,
      palette: plain.palette, roi: keptRoi, decodeBlock: splitBlockDecoder(),
    },
  });
  const splitExportRef = useRef(null);
  splitExportRef.current = (outputDir = splitTo.outputDir, subfolder = splitTo.subfolder) => splitExport.exportSplit({ outputDir, subfolder });
  const splitExportingRef = useRef(false);
  splitExportingRef.current = splitExport.exporting;
  // Destination as of the latest render, for the e2e backdoor (its effect
  // does not re-run on destination changes).
  const splitDestRef = useRef(null);
  splitDestRef.current = { outputDir: splitTo.outputDir, subfolder: splitTo.subfolder };

  // What a frame is made with (the EXIF, the profile, the logos …). The history lays the
  // edit out with it (layoutEnvRef, set as soon as it is known), once: that layout is the
  // one waited for and read pixels for. It knows of every picture the photo can be drawn from,
  // before it is: a step to one is laid out in its own turn.
  const layoutEnv = useLayoutEnv({
    open, item: source, itemKey: openingKey, active: framesFor !== null, doc: edit.doc, sourceImage, blobs, pictures: stickerImageCache,
    sids: [...new Set([...Object.keys(edit.doc.sources), ...Object.keys(known)])],
    sizes: { ...known, ...(s1 && { [sid]: s1 }) },
    plain, whenGraded: lutTool.whenGraded,
    envRef: layoutEnvRef, layoutOf,
  });

  // What a picture of the photo is seen with, made for one before it is shown.
  const lookTools = { lutTool, depth, plain };
  const lookFor = (doc, picture) => lookOf(doc, { picture, pixelPath: pixelPathOf(sourceIdOf(doc), picture.path), wantsColors: colorsShown });
  const pointerHeld = usePointerHeld(editorRootRef);
  // Whether what comes by itself, when it is ready, can be put into the edit: no slider or
  // number in hand, no drag, no text typed in on the stage, no save, and nothing open over the
  // editor (the question before an overwrite, a menu, Settings) but its own cards.
  const isNothingInHand = () => !onItsWay && !zoomSliderFromRef.current && !pointerHeld() && !layerGestures.isActive() && !activeInteraction
    && !typedLayerId && !isSaving() && !splitExportingRef.current && !splitExport.choosing && goesOn(editorLayer);
  // The pictures the photo can be drawn from, and the ways to another.
  const photoSources = usePhotoSources({
    stay: original.stay, isOpen: original.isOpen, begun: isInHistory, doc: edit.doc, path: sourcePath, loadState,
    recipe, original: originalPicture, pictures: photoPictures,
    edits: { editRef, historyRef, historyIndexRef, changeSource, newSid, knowSource, knownSources },
    setOriginalSize: (size) => setEditedPhoto(editedPhoto(size)),
    lookFor, tools: lookTools,
    wantsRender: () => page === "lut" || lutOf(photoOf(editRef.current.doc).adjustments)?.strength > 0 || recipe?.doc.sources[ORIGINAL].rendition === "raw-neutral",
    isLaidOut: (of) => !layoutEnvRef.current || !!layoutEnvRef.current.renditions?.[of],
    isIdle: isNothingInHand,
    settle: commitWhatIsLive,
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

  // The templates, their thumbnails on this photo and the camera's logos. The thumbnails are
  // made while there are templates to show.
  const frameTool = useFrameTool({
    active: framesShown,
    transformedPreview,
    plain,
    resources: layoutEnv.resources,
    doc: edit.doc,
    blobs,
    stickerImageCache,
    depth: depthField,
  });
  // Fresh handle to the frame's hook for the e2e backdoor (frameTool is a new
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

  // A command of the frame's, as one step: the view fitted again where the output has
  // another shape. `put`: a template put on or taken away, which fits the view whatever its
  // shape and lets go of the elements that were selected; the pointer's outline goes with the
  // panel it was over.
  function changeFrame(command, { put = false } = {}) {
    const { doc: before } = editRef.current;
    command();
    if (put || !sameOutputShape(before, editRef.current.doc)) resetViewToFit();
    if (!put) return;
    letGoOfFrameElements();
    setHover(null);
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
    onRestoreField: (id, group) => instanceEdits.restoreField(keyOfElement(id), group),
    onDetachElement: (id) => instanceEdits.detach(keyOfElement(id)),
  };
  const logoColor = useLogoColor({
    shownOf: layerFields.shownOf, changedOf: (id) => instanceEdits.elementOf(id)?.changed ?? [], frameTool, stickerImageCache,
    onPatchCoalesced: layerFields.onPatchCoalesced,
  });
  // Where a layer on the photo is in its depth, from its inspector (doc/commands.setOcclusion):
  // a drag of the slider is one step, which its release ends.
  const depthPosition = {
    onDepthPosition: (id, z) => commandCoalesced(`${id}|depth`, (doc) => (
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
  // goes the way Clear takes it: the view fitted to what is left, its elements let go of.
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
    commitWhatIsLive();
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
    placePersonalLogo, placeCameraLogo, chooseCameraLogo, addFrameText, saveFrameTemplate, putPicture,
    logoDropActive, handleLogoDrop, handleLogoDragOver, handleLogoDragLeave,
  } = useFramePlacement({
    transformedPreview, geometry, photoLight: layoutEnv.photoLight, palette: plain.palette, whenGraded: lutTool.whenGraded,
    editRef, layoutRef, measure: layoutEnv.measure, pictureSize: layoutEnv.pictureSize, s1, blobs, stickerImageCache, frameToolRef,
    command: documentCommand, contextOf, pushToast,
    // Selected, but for what the frame's panel lists, put in with it open: it stays.
    setSelectedIds: (ids, { isListed = true } = {}) => {
      if (!isListed || panelNameRef.current !== "frame") setSelectedIds(ids);
    },
     t, inTurn: frameTurns.take, locked: layersLocked || isReadAgain, owner,
    onLogoDropped: () => mode !== "crop" || card.toProperties(),
  });

  // What the insert bar and the stickers page put in: nothing where the picture of the photo
  // is not there. Crop and Split are left for it.
  const canInsert = editBegun && loadState === "ready";
  const insertImage = useImageInsert({
    owner, stickerImageCache, pushToast, t,
    // Nor over a field that is typed in: its words or its number are the user's to end.
    isIdle: () => canInsert && canSwitch && isNothingInHand() && !shouldIgnoreKey({ target: document.activeElement }),
    beforePut: () => card.toProperties(), putPicture,
  });
  const insert = useInsert({ owner, card, canInsert, canSwitch, command: documentCommand, contextOf, setSelectedIds, insertImage, hand, t });

  // What the test api's methods read (editorTestApi.js), this render's: none in the product.
  const testBagRef = useRef(null);
  testBagRef.current = testHooks() && {
    executeSaveRef, previewSource, editBegun, hasBegunRef, sourceImageRef,
    depthAdopting, card, panel, t, layersLocked,
    edit, editRef, contextOf, geometryRef, layoutRef, getDocumentProblems, knownSources, command: documentCommand, commandCoalesced,
    cropView, cropViewRef, setCropView, artboardView,
    cropRect, shownNodes, selectedIds, historyIndexRef, historyRef,
    imageRect, screenOutputRect, photoBox: framed ? photoBox : screenOutputView?.contentRect ?? null, viewTransform: shownTransform, placement, viewportSize,
    stageRect, stageLattice: latticeOn ? { W: stageView.plan?.size?.w ?? null, H: stageView.plan?.size?.h ?? null, density: layerDensityOf(viewportSize, dpr), exact: !!stageRect?.exact, windowed: !!stageRect?.windowed, settled: stageSettled, width: stageW } : null,
    commitAspect, applyCanvasPad, clearFramePreset, applyFramePreset, frameToolRef, layoutEnv, blobs, transformedPreview,
    deleteLayer: (id) => deleteRows([id]), deleteLayers: deleteRows,
    selectLayers, undo: handleUndo, redo: handleRedo, setLayerFields,
    stepLayers: stepRows, groupLayers: treeEdits.group, attachLayers: treeEdits.attach, detachFrame: treeEdits.detachFrame,
    lutTool, stickerTool, sourcePath, roi, frames, planCanvasRef, planView: stageView,
    // What renderPreviewAt draws from, as the stage does; with `layers`, the stickers'
    // pictures and the depth field a save draws them with.
    stageDraft, palette: plain.palette, contentDims, planCamera: mockupAsset ? camera : null,
    stickerImageCache, depthField,
    // getLayerCanvas and getLayerMask (R5's C4): the stage's layer canvas, and its compositor,
    // which says what hid a layer behind the subject.
    layerCanvasRef, layerCompositor, layerNodes, layersFailed: placingFailed,
    docFramed,
    splitToolRef, splitDestRef, splitExportingRef, splitExportRef,
    splitBox, splitPicture, originPath,
    splitDecodesBlocks: () => !!splitBlockDecoder(),
    layersPanel: { open: layersPanel.isOpen, shown: layersShown },
    setLayersPanel: layersPanel.set,
  };
  useEffect(() => (open ? testHooks()?.installEditor(() => testBagRef.current) : undefined), [open]);

  // A subject cut out of the photo, over itself: a layer on the photo like any other, on top
  // of those it has, in a step of its own; selected, so its panel shows. The node is made in
  // the command: the document's pixels are let go of with the next change if no layer is of
  // them, and what waits is made a step first.
  function placeCutout(cut) {
    // Turned, or another picture of it in use, and not rendered yet: it was cut of the one on
    // screen. The panel says it could not.
    const [photo, shown] = [editRef.current, edit].map(({ doc }) => photoOf(doc));
    if (photo.source !== shown.source || photo.geometry !== shown.geometry) throw new Error("The photo is another by now");
    const id = newPictureId();
    documentCommand((doc) => attachNode(doc, cutoutNode(cut, { id, blobs, ctx: contextOf(doc) })));
    setSelectedIds(new Set([id]));
  }

  // View ▸ Zoom In / Zoom Out by a notch of the wheel, and what that zooms: the view, or the
  // crop tool's, never the edit. Actual Size is a pixel of the photo to one of the page's, the
  // lightbox's 100 %. Split stands still.
  function zoomFromMenu(direction) {
    if (!transformedPreview || !placement || mode === "split") return;
    const inCrop = view === "workspace";
    const shown = inCrop ? imageRect : screenOutputRect;
    const full = inWindow ? splitBoard?.w : cropSubject ? cropSubject.turned.width : s1 && turnedSize(geometry, { width: s1.w, height: s1.h }).width;
    const factor = direction ? WHEEL_ZOOM_STEP ** direction : full / shown?.width;
    if (!(factor > 0)) return;
    if (inCrop) cropped.setView({ zoom: wheelZoom(editOf(cropped.geometryRef.current, cropped.viewRef.current), factor, cropped.turned, placement) });
    else zoomView(factor);
  }

  // A surface layer (ui/layers.js): Escape closes the editor unless a field
  // has the focus or something is open over the editor (a dialog, a picker,
  // Settings), and then the editor's shortcuts stand aside too.
  // A page or a mode is left first (in the middle of a drag, nothing is); then what is selected
  // is let go of, one level at a time where that is in a group (docs/edit-document.md 8.11),
  // where it has a panel: without one there is nothing to be seen of it.
  const editorLayer = useLayer(open, {
    kind: "surface",
    z: Z.editor,
    escapeFromFields: false,
    onZoom: zoomFromMenu,
    onEscape: () => {
      if ((page || mode !== "properties") && editBegun) {
        card.back();
        return;
      }
      const next = panel ? escaped(edit.doc, selectedIds) : null;
      if (!next) {
        onClose?.();
        return;
      }
      // The panel goes with what was selected, and with it a slider that is held.
      commitWhatIsLive();
      setSelectedIds(next);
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
    // Export in Split is of the panels. Save and Save As always act on the full edit.
    const shortcut = matchShortcut(event, ["editor", "global"])?.id;
    if (shortcut === "app.export") {
      event.preventDefault();
      if (event.repeat) return;
      if (mode === "split") {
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
    // What is selected, in the layers panel or on the canvas, wherever the layers are not
    // locked (docs/edit-document.md 8.11).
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
      commitWhatIsLive();
      pasteClipboard();
      return;
    }
    if ((event.key === "Delete" || event.key === "Backspace") && onLayers && selectedIds.size > 0) {
      event.preventDefault();
      commitWhatIsLive();
      deleteSelection();
      return;
    }
    // What is selected moves a screen pixel, ten with Shift, as a drag of it would, where the
    // canvas drags it (8.11). A row the keyboard walks has had its arrows already
    // (layers/treeKeys.js).
    const nudge = NUDGES[event.key];
    if (nudge && inWindow && !event.metaKey && !event.ctrlKey && !event.altKey && !event.target?.closest?.(SLIDER)) {
      const { ids, leaves } = stageSelection.moved;
      if (!leaves.length || !screenOutputRect) return;
      event.preventDefault();
      const by = event.shiftKey ? 10 : 1;
      const move = { dx: (nudge[0] * by) / screenOutputRect.width, dy: (nudge[1] * by) / screenOutputRect.height };
      layerGestures.nudge(ids, move);
      return;
    }
    if (event.key === "Enter" && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
      // Whatever the panel: a control the pointer left focused is not pressed.
      event.preventDefault();
      const action = enterAction(mode, event);
      if (action === "done") card.back();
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
    // it would go on moving the view, and keep the pointer from the cut-out's box.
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

  // As of the last render: a click beside the crop's box is over once its drag, if any, is.
  const leaveCropRef = useRef(null);
  leaveCropRef.current = () => {
    if (mode === "crop") card.back();
  };

  if (!open) return null;

  // Until this photo's edit begins (a RAW waits seconds for its picture) it is still the
  // one of the photo before.
  const edited = editIsEdited && editBegun;
  const exportSize = exportSizeOf(edit.doc, editLayout, s1);
  const exportPixels = exportPixelsOf(edit.doc, editLayout, s1);
  const exportLimit = exportLimitOf(edit.doc, editLayout, s1);
  // The photo as Crop turns it.
  const turnedPhoto = s1 && turnedSize(geometry, { width: s1.w, height: s1.h });
  // Which of the ratios the artboard is; none where it does not hug the photo.
  const orientation = boardOf(edit.doc).size.mode === "hug" && editLayout?.photo ? orientationOf(edit.doc, editLayout) : null;
  // The whole photo, and its depth map, in the photo's window: by the window's corner.
  const wholeInWindow = photoBox && { ...wholeBox, x: wholeBox.x - photoBox.x, y: wholeBox.y - photoBox.y };
  const waitedOver = inWindow ? photoBox : wholeBox; // where a wait is said: what is seen of the photo
  // The photo, the frame and the artboard have no box of their own on the canvas: with the pointer on their
  // row they are outlined there (8.4), and not for being selected, which a line round the picture
  // that is judged would say for as long.
  const stageOutline = !hover || hover.onStage ? null
    : hover.id === photoOf(edit.doc).id ? { kind: "photo", rect: photoBox }
      : [frameOf(edit.doc)?.id, boardOf(edit.doc).id].includes(hover.id) ? { kind: "frame", rect: stageRect } : null;
  const dimsLabel = (() => {
    if (!s1 || !(imageRect || isReadAgain)) return null;
    const dims = `${s1.w} × ${s1.h}`;
    // Split: the artboard at the photo's own size, which the panels are cut at whatever
    // the export's size (D5), and each panel in its whole pixels.
    if (mode === "split") {
      if (!splitBoard) return `· ${dims}`;
      const board = `${isNativeScale(savedScale) ? "" : `${t("artboard.exportNative")} `}${splitBoard.w} × ${splitBoard.h}`;
      const panels = panelSizeLabel(splitTool.windows);
      return panels ? `· ${board} · ${t("overlay.tools.split")} ${splitTool.count} × ${panels}` : `· ${board}`;
    }
    // Crop and Split are of the photo; Properties of what is saved.
    if (mode !== "crop") return `· ${exportSize ?? dims}`;
    if (cropSubject) return `· ${t("overlay.tools.crop")} ${[cropSubject.kept.w, cropSubject.kept.h].map(Math.round).join(" × ")}`;
    // The free angle is a rotation about the crop's centre and does not change the scale.
    const scale = imageRect && turnedPhoto.width / imageRect.width;
    const box = scale ? [cropRect.width * scale, cropRect.height * scale] : [crop.w * turnedPhoto.width, crop.h * turnedPhoto.height];
    return `· ${dims} · ${t("overlay.tools.crop")} ${box.map(Math.round).join(" × ")}`;
  })();

  // What a version is compared with: the photo itself, also where the edit is on another picture
  // of it. And which of the versions that is; a repaint only the library has is none, and is
  // called as the panel that lists it does.
  const comparedWith = pixelPath ?? originalPicture.comparePath;
  const compared = versionRows.find(({ via, path }) => via && path === compareState?.afterPath);

  const canUndo = historyIndex > 0;
  const canRedo = historyIndex >= 0 && historyIndex < history.length - 1;
  // How the photo lies on the artboard: the artboard's panel, and a part of the frame's.
  const artboardProps = panel !== "frame" && panel !== "artboard" ? null : {
    size: boardOf(edit.doc).size,
    // Live (no history) while dragging the slider: keeps it smooth.
    onPad: (patch) => applyCanvasPad({ ...boardOf(editRef.current.doc).size.pad, ...patch }),
    onPadCommit: () => commitCurrent(),
    onAspect: (aspect) => recordCanvasInTurn((doc, { head }) => setRatio(doc, aspect, head)),
    fill: boardOf(edit.doc).fill,
    onFill: (fill, { live = false } = {}) => {
      // A slider, or the colour picker, mid-drag: show it, record on release.
      if (live) {
        bgLiveRef.current = true;
        applyState((doc, { head }) => setFill(doc, fill, head));
        return;
      }
      // A margin, corners and a shadow come with a background made
      // from the photo, as apply_frame gives them (setBackground).
      recordCanvasInTurn((doc, { head }) => setBackground(doc, fill, head));
    },
    // The colour picker let go of: the background it has put on screen, as it is now. None
    // (a press that chose nothing, the picker closed after a drag): no step.
    onFillCommit: () => {
      if (!bgLiveRef.current) return;
      const { fill } = boardOf(editRef.current.doc);
      recordCanvasInTurn((doc, { head }) => setBackground(doc, fill, head));
    },
    palette: bgPalette,
    paletteNow: plain.palette.get,
    orientation,
  };
  // The photo's corners, shadow and border.
  const photoProps = panel !== "photo" ? null : {
    style: photoOf(edit.doc).style,
    onStyle: applyPhotoStyle,
    onStyleCommit: () => commitCurrent(),
    hasMargin: hasPad(editLayout.pad),
  };
  // The frame's panel (inspect/FramePanel.jsx): all that is around the photo.
  const frameProps = panel !== "frame" ? null : {
    templates: {
      list: frameTool.templates,
      thumbs: frameTool.thumbs,
      current: componentOf(edit.doc)?.id ?? null,
      onApply: applyFramePreset,
      onClear: clearFramePreset,
      onSave: saveFrameTemplate,
      onRename: (id, name) => frameTool.renameTemplate(id, name),
      onDuplicate: (id, name) => frameTool.duplicateTemplate(id, name),
      onDelete: (id) => frameTool.deleteTemplate(id),
    },
    info: {
      rows: frameInfoOf(edit.doc, editLayout),
      removed: withKinds(edit.doc, instanceEdits.removed),
      onText: (id, text) => layerFields.onPatchCoalesced(id, { text }, `${id}|text`),
      onOpen: (id) => setSelectedIds(new Set([id])),
      onRemove: (id) => deleteRows([id]),
      changedOf: (id) => !!instanceEdits.elementOf(id)?.changed.includes("words"),
      onRestoreWords: (id) => instanceEdits.restoreField(keyOfElement(id), "words"),
      onRestoreRemoved: instanceEdits.restore,
      onAddInfo: (key, bind) => addFrameText({
        text: frameTool.resolveSource(bind), bind, secondary: key === "lens_model" || key === "exif",
      }),
      onAddText: () => addFrameText({ text: t("frame.newText") }),
      cameraLogo: frameTool.cameraLogo,
      markOf: ({ logoRef }) => frameTool.cameraMarkOf(logoRef),
      onPlaceCameraLogo: (mark, at) => placeCameraLogo(mark, at),
      onChooseCameraLogo: (logo, scope) => chooseCameraLogo(logo, scope),
      colorOf: logoColor.colorOf,
      onColor: logoColor.choose,
      onPlaceLogo: (logo) => placePersonalLogo(logo),
      isReady: loadState === "ready",
    },
    isChanged: instanceEdits.changed > 0 || instanceEdits.removed.length > 0,
    onRestoreAll: instanceEdits.restoreAll,
    detach: frameOf(edit.doc) && { onDetach: treeEdits.detachFrame, reason: whyFrameStays(edit.doc, editLayout) },
    camera: mockupAsset ? {
      mockup: camera,
      rotation: contentDims ? mockupRotation(mockupAsset, camera, contentDims.width, contentDims.height) : 0,
      missing: frameTool.mockupMissing,
      onChange: changeMockup,
    } : null,
    artboard: artboardProps,
    onDone: closePanel,
  };
  // The layer of Properties' layer panel: the one selected, hidden or not, in the numbers the
  // panel shows.
  const inspectedLayer = panel === "layer" ? [...selectedIds].map(layerFields.shownOf).find(Boolean) ?? null : null;
  // Whether it can go behind something in the photo: a text, a picture or a shape on it, not a
  // wash. The map of the photo's depth is shown with the panel that has its box.
  const isInDepth = !!inspectedLayer && attachedIds.has(inspectedLayer.id) && !isWash(inspectedLayer);
  const depthMapShown = isInDepth && depthMapVisible && !!depthField;

  // The row over a page, and over Crop and Split. Outside what the page loads by itself.
  const panelHeader = TITLES[panel] && (
    // The repaint's foot is its own, with what makes one.
    <PanelHeader title={t(TITLES[panel])} onDone={page === "repaint" ? closePanel : null}>
      {page === "lut" && <Suspense fallback={null}><LutActions tool={lutTool} /></Suspense>}
    </PanelHeader>
  );
  // The rail's: each its own panel, whatever is selected. Crop and Split opened from the frame's
  // panel close it: Done leads to the picture, not back to that.
  function openFromRail(key) {
    if (key === "frame") card.pick(new Set([FRAME_ID]));
    else if (PHOTO_PAGES.has(key)) card.openPage(key);
    else if (card.openMode(key)) setSelectedIds((ids) => (ids.has(FRAME_ID) ? new Set() : ids));
  }
  // The panel that is open closed: by Done, or its lit button on the rail pressed again.
  function closePanel(button) {
    if (panel !== "frame" && panel !== "artboard") card.back({ button });
    else if (card.pick(new Set())) hand({ testId: panel === "frame" ? "tool-frame" : "artboard-row" }, { button });
  }
  // A press on the canvas beside the photo: on the frame round it that is selected, as by its
  // row, the artboard where it has no template; past that, nothing is.
  function pressBeside(event) {
    const at = pointFromClient(event.clientX, event.clientY);
    const { doc } = editRef.current;
    setSelectedIds(new Set(framed && isInRect(at, stageRect) ? [(frameOf(doc) ?? boardOf(doc)).id] : []));
  }
  // A click beside what the crop keeps is done with it, as it is beside anything in hand. A drag
  // there moves the photo, and near the box's edge it is its handles that are meant.
  function pressInCrop(event) {
    const { currentTarget, target, clientX, clientY } = event;
    if (event.button || !currentTarget.contains(target) || target.closest("[data-editor-wheel-scope], [data-crop-handle], [data-crop-ruler], button")) return;
    if (!cropRect || isInRect(pointFromClient(clientX, clientY), cropRect, CROP_SLACK)) return;
    const end = () => {
      for (const [name, listener] of listeners) window.removeEventListener(name, listener, true);
    };
    const listeners = [
      ["pointermove", (move) => { if (Math.hypot(move.clientX - clientX, move.clientY - clientY) > CLICK_SLACK) end(); }],
      // Once the drag it may have begun is let go of: nothing is left in the middle of one.
      ["pointerup", () => { end(); setTimeout(() => leaveCropRef.current(), 0); }],
      ["pointercancel", end],
    ];
    for (const [name, listener] of listeners) window.addEventListener(name, listener, true);
  }
  // What this version can't do: what it takes, in words.
  const lockedHint = t(LOCKED_HINT_KEY, { ns: "common" });
  const hintUnless = (can) => (can ? null : lockedHint);
  const handwritingHint = hintUnless(api.has("startTextImage"));
  const libraryHint = hintUnless(api.can(stickerSource.cap));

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
        split={mode === "split"}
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
        onUndo={handleUndo}
        canUndo={canUndo}
        onRedo={handleRedo}
        canRedo={canRedo}
        // One picture and none to be made here: only its name.
        versions={editBegun && (versionRows.length > 1 || newVersion) ? {
          rows: versionRows,
          onUse: photoSources.use,
          onCompare: (of) => setCompareState({ afterPath: versionRows.find((row) => row.sid === of).path }),
          newVersion,
        } : null}
        exportSize={mode === "split" || !editBegun ? null : {
          scale: boardOf(edit.doc).export?.scale ?? null,
          size: exportSize,
          edge: exportPixels ? Math.max(exportPixels.w, exportPixels.h) : null,
          limit: exportLimit,
          onScale: chooseExportScale,
        }}
        t={t}
      />

      {/* clip, not hidden: the view must never scroll (as body, index.css). hidden still lets
          the page scroll it: a caret taken past its edge (End, or typing, zoomed in) was
          brought into view so, the floating panel went off the screen, and the layer canvas,
          drawn for the view where it is, went with it: the layers were gone until the editor
          was closed. Where the view is, is the pan's alone. */}
      <div
        ref={viewportRef}
        data-editor-viewport="true"
        className="relative min-h-0 flex-1 overflow-clip bg-app"
        style={{ cursor: spacePressed && beginPan ? "grab" : panning ? "grabbing" : "default" }}
        onPointerDownCapture={mode === "crop" && !spacePressed ? pressInCrop : undefined}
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
              {inWindow ? (
                <>
                  {/* The output (Properties). In a frame the artboard, drawn as saveImage
                      renders it, and over it a window as large as the
                      photo, to take hold of it by; without one, the CROPPED photo
                      in that window, which clips it. */}
                  {framed && (
                    <PlanCanvas
                      key={graphics}
                      mode="artboard"
                      ref={planCanvasRef}
                      rect={stageRect}
                      contentRect={photoBox}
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
                      left: `${photoBox.x}px`, top: `${photoBox.y}px`,
                      width: `${photoBox.width}px`, height: `${photoBox.height}px`,
                      // What the depth map is clipped to.
                      borderRadius: framed
                        ? `${photoRadiusPx(photoOf(edit.doc).style, Math.min(photoBox.width, photoBox.height))}px`
                        : undefined,
                      cursor: photoCursor,
                    }}
                    // The layers' canvas is over it, with its own.
                    onPointerDown={beginPan}
                    onDoubleClick={onPhotoDoubleClick}
                  >
                    <div
                      className="absolute inset-0"
                      style={angle ? { transform: `rotate(${angle}deg)` } : undefined}
                    >
                      {/* The whole photo, turned, in this window: the preview, or the sharp
                          raster of the crop where it serves, each in its own part of it. */}
                      {!framed && (
                        <PlanCanvas
                          key={graphics}
                          mode="photo"
                          ref={planCanvasRef}
                          rect={wholeInWindow}
                          view={stageView}
                          onPx={angle ? "window" : "photo"}
                          stage
                          onDraw={countPlanDraw}
                        />
                      )}
                      {depthMapShown && (
                        <PlanDepthMap
                          key={graphics}
                          field={depthField}
                          preview={previewSize}
                          orient={orient}
                          style={{
                            left: `${wholeInWindow.x}px`,
                            top: `${wholeInWindow.y}px`,
                            width: `${wholeInWindow.width}px`,
                            height: `${wholeInWindow.height}px`,
                            opacity: 0.7,
                            // On a camera's "screen" the photo is not there to lie over.
                            visibility: isInDisplay ? "hidden" : undefined,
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
                    // About the middle of what the crop keeps.
                    transform: `rotate(${cropped.geometry.angle}deg)`,
                    transformOrigin: `${photoBox.x + photoBox.width / 2}px ${photoBox.y + photoBox.height / 2}px`,
                    ...(mode === "split" ? { visibility: "hidden" } : null),
                  }}
                >
                  {/* The whole photo, turned: what Crop and the cut-out and repaint pages take hold of. */}
                  {cropSubject ? <CropPicture key={graphics} picture={cropSubject.shown} rect={wholeBox} hit={photoHit} /> : (
                    <PlanCanvas
                      key={graphics}
                      mode="photo"
                      ref={planCanvasRef}
                      rect={wholeBox}
                      view={stageView}
                      hit={mode === "split" ? null : photoHit}
                      stage={mode !== "split"}
                      onDraw={countPlanDraw}
                    />
                  )}

                  {/* Show depth map (debug overlay), in the photo's box, under the same
                      turn: pixel-aligned with it at any zoom. */}
                  {depthMapShown && (
                    <PlanDepthMap
                      key={graphics}
                      field={depthField}
                      preview={previewSize}
                      orient={orient}
                      style={{
                        left: `${wholeBox.x}px`,
                        top: `${wholeBox.y}px`,
                        width: `${wholeBox.width}px`,
                        height: `${wholeBox.height}px`,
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
              {inWindow && (
                <div className="absolute inset-0 isolate">
                  {/* The layers, drawn (R5's 丙1): over the photo and its depth map, under
                      the hit boxes and handles and the outlines. */}
                  <LayerCanvas
                    ref={layerCanvasRef}
                    compositor={layerCompositor}
                    nodes={layerNodes}
                    rect={stageRect}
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
                    layers={shownNodes}
                    selection={stageSelection}
                    imageRect={stageRect}
                    placed={placed}
                    onPick={pressOnStage}
                    onSelect={setSelectedIds}
                    onPressBeside={pressBeside}
                    onOpen={openOnStage}
                    onWords={layerFields.onWords}
                    onGestureStart={layerGestures.start}
                    onGesture={layerGestures.move}
                    onGestureEnd={layerGestures.end}
                    onEditingChange={setTypedLayerId}
                    onDraft={draftTyped}
                    editBoxRef={typedBoxRef}
                    onResizingChange={setResizedLayers}
                    pinnedSide={pinnedSide}
                    typeIn={insert.typeIn}
                    onTypeInTaken={insert.onTypeInTaken}
                    onTypingEnded={insert.onTypingEnded}
                    backgroundPanRect={photoBox}
                    onBackgroundPointerDown={beginOutputViewPan}
                    onBackgroundClick={spacePressed ? null : () => setSelectedIds(new Set([PHOTO_ID]))}
                    onBackgroundDoubleClick={onPhotoDoubleClick}
                    lockedIds={lockedLayerIds}
                    hovered={hoveredOf(edit.doc, selectedIds, hover, boxedIds)}
                    onHover={hoverOnStage}
                    stickerPicture={stickerPicture}
                  />
                  {stageOutline?.rect && (
                    <div
                      data-stage-outline={stageOutline.kind}
                      className="pointer-events-none absolute"
                      style={{
                        left: stageOutline.rect.x, top: stageOutline.rect.y, width: stageOutline.rect.width, height: stageOutline.rect.height,
                        zIndex: 16, outline: "1px solid rgba(210, 160, 90, 0.5)",
                      }}
                    />
                  )}
                </div>
              )}

              {/* What the open page draws over the canvas (manifest `editorTool.overlay`):
                  today the cut-out's drag-to-draw marquee that limits subject detection to
                  a part of the photo when VisionKit can't find the subject in all of it.
                  With Space held it lets the pointer through to the photo (pointer-events
                  is inherited), which moves the view. */}
              {PageOverlay && (
                <div className={spacePressed ? "pointer-events-none" : undefined} onDoubleClick={onPhotoDoubleClick}>
                  <PageOverlay imageRect={wholeBox} tool={featureTools[page]} />
                </div>
              )}

              {mode === "crop" && (
                <CropOverlay
                  cropRect={cropRect}
                  viewportSize={viewportSize}
                  onBeginResize={beginCropResize}
                />
              )}

              {/* Until the picture of the artboard is drawn (a font on its way, a picture of
                  another shape): the photo where the layout puts it, on the artboard's
                  background and camera, as Properties draws them. The picture covers it. */}
              {mode === "split" && splitBox && !splitPicture.canvas && contentDims && (
                <div data-split-placeholder="true">
                  {splitPicture.soft ? (
                    <SplitSoft soft={splitPicture.soft} box={splitBox} />
                  ) : (
                    <PlanCanvas
                      key={graphics}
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
              {mode === "split" && splitBox && <SplitPicture key={graphics} picture={splitPicture} box={splitBox} />}
              {mode === "split" && splitTool.rectPx && (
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
          onPick={card.pick}
          t={t}
          depth={!!depthField}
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
          canPaste={hasCopied}
          canCopy={canCopy}
          onOpen={() => layersPanel.open(viewportSize)}
          onCollapse={collapseLayersPanel}
        />

        <InsertBar
          centerX={stageCenterX(viewportSize)}
          isEnabled={canInsert}
          page={page}
          stickersHint={libraryHint}
          imageHint={hintUnless(api.has("pickLayerImage"))}
          onText={insert.onText}
          onSticker={insert.onSticker}
          onImage={insert.onImage}
          onShape={insert.onShape}
        />

        <div
          className="pointer-events-none absolute z-20 flex flex-row-reverse gap-2"
          style={{ right: LAYERS_PANEL_EDGE, top: LAYERS_PANEL_EDGE, bottom: LAYERS_PANEL_EDGE, width: RIGHT_CARDS_WIDTH }}
        >
          {/* On the right of the panel, and before it for the keys: what it opens comes next. */}
          <PhotoRail
            at={railKeyOf(panel)}
            canOpen={editBegun}
            lacking={lackingPages()}
            lockedHint={lockedHint}
            isRepainting={!!repaintingAssetId && repaintingAssetId === source?.asset_id}
            onOpen={openFromRail}
            onClose={closePanel}
          />
          <PanelChrome ref={panelRef} isShown={panel !== null}>
            {/* The panel's root says which it is (data-editor-panel): a column of the card's
                height. AI Repaint, below, has one of its own. */}
            {panel !== null && page !== "repaint" && (
              <div className="flex h-full flex-col" data-editor-panel={panel}>
                {panelHeader}
                {mode === "crop" ? (
                  <CropPanel
                    t={t}
                    aspectKey={cropped.geometry.aspect}
                    onCommitAspect={commitAspect}
                    onTurn={(dir) => turnPhoto((now) => turnGeometry(now, dir))}
                    onMirror={(axis) => turnPhoto((now) => mirrorGeometry(now, axis))}
                    imageZoom={cropped.view.zoom}
                    minZoom={turnedPhoto ? minZoomOf(editOf(cropped.geometry, cropped.view), cropped.turned ?? turnedPhoto) : 0}
                    // Live while the slider drags, one undo step when it is let
                    // go (or a key press ends): recording every step filled the
                    // 80-step history in one drag.
                    onZoomChange={(value) => {
                      if (!placement) return;
                      if (!zoomSliderFromRef.current) {
                        flushWheelCommit?.(); // a pending wheel pan is its own step (F8)
                        zoomSliderFromRef.current = editOf(cropped.geometryRef.current, cropped.viewRef.current);
                      }
                      updateZoom(value, zoomSliderFromRef.current);
                    }}
                    onZoomCommit={flushZoomSlider}
                    onReset={handleReset}
                    onDone={closePanel}
                    ready={loadState === "ready"}
                    canDone={editBegun}
                  />
                ) : mode === "split" ? (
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
                    outputDir={splitTo.dir}
                    subfolder={splitTo.subfolder}
                    onSubfolderChange={splitTo.setSubfolder}
                    onChooseFolder={splitTo.choose}
                    onUseOriginalFolder={splitTo.outputDir ? splitTo.forget : null}
                    folder={fileSaveFolder}
                    addToFolder={folderJoin.addToFolder}
                    onAddToFolderChange={folderJoin.setAddToFolder}
                    canExport={splitCanExport}
                    exporting={splitExport.exporting}
                    progress={splitExport.progress}
                    onExport={() => splitExportRef.current?.()}
                    onDone={closePanel}
                  />
                ) : page === "lut" ? (
                  <Suspense fallback={null}>
                    <LutPanel
                      tool={lutTool}
                      lut={lutTool.lut}
                      base={chosenPicture ? null : lutTool.base}
                      onDone={closePanel}
                    />
                  </Suspense>
                ) : page === "cutout" ? (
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
                      lut={lut}
                      grader={lutTool.grader}
                      onPlace={placeCutout}
                      onPick={insert.placeSticker}
                      onBack={() => card.back()}
                    />
                  </Suspense>
                ) : page === "stickers" ? (
                  <Suspense fallback={null}>
                    <stickerSource.Page
                      onPick={insert.placeSticker}
                      onBack={() => card.back()}
                    />
                  </Suspense>
                ) : (
                  <InspectPanel
                    panel={panel}
                    title={titleOf(edit.doc, selectedIds, inspectedLayer, t)}
                    frame={frameProps}
                    artboard={{ artboard: artboardProps, onDone: closePanel }}
                    photo={photoProps}
                    layer={inspectedLayer}
                    inspector={{
                      onPatchCoalesced: layerFields.onPatchCoalesced,
                      logoColor: { colorOf: logoColor.colorOf, onColor: logoColor.choose },
                      depth: isInDepth ? {
                        ...depthPosition,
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
                      } : null,
                      ...elementEdits,
                    }}
                    // What the template has leads back to the frame, as its row is under that.
                    onOpenFrame={inspectedLayer && elementEdits.elementOf(inspectedLayer.id) ? () => setSelectedIds(new Set([FRAME_ID])) : null}
                    // A text of the user's own, not one of the template's.
                    handwriting={inspectedLayer?.type === "text" && !elementEdits.elementOf(inspectedLayer.id)
                      ? { hint: handwritingHint, onOpen: (button) => insert.handwriting.open(button, inspectedLayer) } : null}
                    ownLook={inspectedLayer && ownLookOf(edit.doc, inspectedLayer.id, contextOf(edit.doc))}
                    {...selectionEdits}
                  />
                )}
                {(page === "cutout" || page === "stickers") && <PanelFooter onDone={closePanel} />}
              </div>
            )}
            {/* Kept, hidden, once it was opened: its prompt, and the repaint it waits for. */}
            {card.usedRepaint && (
              <div className={page === "repaint" ? "flex h-full flex-col" : "hidden"} data-editor-panel={page === "repaint" ? panel : undefined}>
                {page === "repaint" && panelHeader}
                <Suspense fallback={null}>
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
                    followed={page === "repaint" ? followedRepaint : null}
                    onCompareChange={setCompareState}
                    compareState={compareState}
                    folder={folderJoin.folder}
                    addToFolder={folderJoin.addToFolder}
                    onAddToFolderChange={folderJoin.setAddToFolder}
                    targetCollectionId={folderJoin.targetCollectionId}
                  />
                </Suspense>
              </div>
            )}
          </PanelChrome>
        </div>

        {mode === "crop" ? (
          <AngleRuler
            value={cropped.geometry.angle}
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

      {insert.handwriting.isOpen && (
        <HandwritingModal key={openingKey} words={insert.handwriting.words} onAdd={insert.placeHandwriting} onClose={insert.handwriting.close} />
      )}

      {compareState?.afterPath && comparedWith ? (
        <BeforeAfterCompare
          beforePath={comparedWith}
          afterPath={compareState.afterPath}
          previews={[source?.preview_path ?? source?.image_preview_path, compareState.afterPreview]}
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
