// Seamless split tool (docs/split-carousel-plan.md). Owns the region-drag
// interactions (corner resize with the aspect locked, move) and the commit
// operations (panel aspect, panel count, reset), all recorded into the shared
// editor history through the `split` slot of the transform state.
//
// The region is STORED normalized to the transformed photo and displayed on a
// zoom-free photo rect (`splitImageRect`): the whole photo is shown, and a
// viewport resize needs no remap. The default region is made in the crop, and
// made again for another one; a region the user dragged stays where it is, in
// the crop or out of it.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { getImageRect, getNormalizedCrop } from "../imageMath";
import {
  createDefaultSplitRect, denormalizeSplitRect, fitSplitRect, getSplitPanelAspect,
  moveSplitRect, normalizeSplitRect, reshapeSplitRect, resizeSplitRect, resolveSplitCount,
  splitCountOfRegion, splitCropBox, splitRegionBox,
  CROP_COUNT_SLACK, CUSTOM_SPLIT_ASPECT_KEY, SPLIT_ASPECT_KEYS, isValidCustomAspect,
} from "../splitMath";
import { BASE_STATE, cloneState } from "./editorStateModel";
import { readPref, writePref } from "../../../utils/prefs";

const ZOOM_FREE = { imageZoom: 1, imageOffsetX: 0, imageOffsetY: 0 };

// The panel ratio is remembered (utils/prefs.js): a photo opens with the one
// last picked. The panel count and the region belong to that photo.
const ASPECT_PREF = "split.aspect";

function checkSplitAspect(value) {
  if (!value || typeof value !== "object") return undefined;
  if (value.aspectKey !== CUSTOM_SPLIT_ASPECT_KEY && !SPLIT_ASPECT_KEYS.includes(value.aspectKey)) return undefined;
  const custom = isValidCustomAspect(value.custom)
    ? { width: value.custom.width, height: value.custom.height }
    : BASE_STATE.split.custom;
  return { aspectKey: value.aspectKey, custom };
}

// The split slot a photo starts with.
export function initialSplitState() {
  const remembered = readPref(ASPECT_PREF, null, checkSplitAspect);
  return remembered ? { ...BASE_STATE.split, ...remembered } : BASE_STATE.split;
}

function nearlyEqualRect(a, b, epsilon = 0.5) {
  if (!a || !b) return a === b;
  return Math.abs(a.x - b.x) < epsilon && Math.abs(a.y - b.y) < epsilon
    && Math.abs(a.width - b.width) < epsilon && Math.abs(a.height - b.height) < epsilon;
}

// Two normalized regions, a rounding error apart at most: one held at the
// photo's edge comes back from a drag 2e-16 from where it was.
const sameRegion = (a, b) => nearlyEqualRect(a, b, 1e-9);

// Whether there is a region and it was made for the photo as it is turned now.
function regionIsFor(split, preview) {
  return !!split.rect && split.basis?.width === preview.width && split.basis?.height === preview.height;
}

export function useSplitTool({
  active, previewSource, transformedPreview, placement, sourceDims, normalizedCrop,
  editorState, editorStateRef, pointFromClient,
  apply, record, commitCurrent,
}) {
  const pointerStateRef = useRef(null);
  const [activeInteraction, setActiveInteraction] = useState(null);

  // Photo rect on screen with zoom 1 / no pan — the split region's frame.
  const splitImageRect = useMemo(
    () => (transformedPreview && placement ? getImageRect(ZOOM_FREE, transformedPreview, placement) : null),
    [transformedPreview, placement],
  );

  // The region's frame: the on-screen photo rect, but with the FULL-RES photo's
  // exact aspect. The preview is downsampled to whole pixels (2200×733 for a
  // 2400×800 photo), so locking the aspect against the preview rect would
  // export panels a pixel short; against this frame the fractions are exact.
  // The visual difference is well under a pixel.
  const bounds = useMemo(() => {
    if (!splitImageRect) return null;
    if (!sourceDims?.width || !sourceDims?.height) return splitImageRect;
    const height = (splitImageRect.width * sourceDims.height) / sourceDims.width;
    return { ...splitImageRect, y: splitImageRect.y + (splitImageRect.height - height) / 2, height };
  }, [splitImageRect, sourceDims?.width, sourceDims?.height]);

  const cropBox = useMemo(() => splitCropBox(normalizedCrop, bounds), [normalizedCrop, bounds]);

  const split = editorState.split || BASE_STATE.split;
  const freeAngle = editorState.freeAngle || 0;
  const panelAspect = getSplitPanelAspect(split.aspectKey, split.custom);
  const rectPx = useMemo(
    () => (split.rect && bounds ? denormalizeSplitRect(split.rect, bounds) : null),
    [split.rect, bounds],
  );
  // Whether the region is the default one, or is about to be.
  const isDefaultRegion = (of) => of.auto || !of.rect || !bounds || !regionIsFor(of, transformedPreview);
  const isDefault = isDefaultRegion(split);

  // How many panels of `aspect` go into the box: `requested`, or as many as fit.
  function countFor(box, aspect, requested) {
    const width = sourceDims?.width || transformedPreview?.width;
    const height = sourceDims?.height || transformedPreview?.height;
    if (!bounds || box === bounds) return resolveSplitCount(width, height, aspect, requested);
    return resolveSplitCount(
      (width * box.width) / bounds.width, (height * box.height) / bounds.height, aspect, requested, CROP_COUNT_SLACK,
    );
  }

  // How many panels the region of a state is cut into.
  function countOf(state) {
    const of = state.split || BASE_STATE.split;
    const aspect = getSplitPanelAspect(of.aspectKey, of.custom);
    return isDefaultRegion(of) || of.count != null
      ? countFor(splitCropBox(getNormalizedCrop(state), bounds), aspect, of.count)
      : splitCountOfRegion(denormalizeSplitRect(of.rect, bounds), aspect);
  }
  const count = countOf(editorState);
  const regionAspect = panelAspect * count;

  // Where the region of a state belongs: the default one in the middle of its crop,
  // for its panels and its angle, a dragged one where it is but for what the angle
  // pushed out of the photo. The very region it has if that is there already.
  function regionOf(state) {
    const of = state.split || BASE_STATE.split;
    const angle = state.freeAngle || 0;
    if (isDefaultRegion(of)) {
      const aspect = getSplitPanelAspect(of.aspectKey, of.custom) * countOf(state);
      const box = splitCropBox(getNormalizedCrop(state), bounds);
      const rect = normalizeSplitRect(createDefaultSplitRect(box, aspect, angle, bounds), bounds, angle);
      return sameRegion(of.rect, rect) ? of.rect : rect;
    }
    // Half a pixel is let be at an angle, where the fit keeps 2px clear of the
    // edge. Without one it keeps none, and a panel would reach past the photo.
    const px = denormalizeSplitRect(of.rect, bounds);
    const fitted = fitSplitRect(px, bounds, angle);
    if (nearlyEqualRect(px, fitted, angle ? 0.5 : 1e-6)) return of.rect;
    // Once more: the 2px do not shrink with it, so one that had to shrink still sticks
    // out by up to that.
    return regionOf({ ...state, split: { ...of, rect: normalizeSplitRect(fitted, bounds, angle) } });
  }

  // What an export cuts, the region of a state and into how many panels: as they are
  // once it is rendered, for it can be asked for in the tick of an edit. Not so a
  // quarter turn, whose photo is there with the render only. There is no region before
  // this tool has made one.
  function panelsOf(state) {
    const of = state.split || BASE_STATE.split;
    const region = bounds && regionIsFor(of, transformedPreview) ? regionOf(state) : of.rect;
    return { region, count: countOf(state) };
  }

  // Seed the default region the first time the tool is used on this photo
  // basis, regenerate it after a quarter turn (basis changed) and for another
  // crop, and re-fit it when a straighten angle set in the crop tool pushed its
  // extent outside (a default one is made again for the angle).
  // An undo or redo can land on a step from before the region was made, or
  // from before the photo was turned, cropped or straightened, with nothing
  // else here changed: split.rect.
  // Before paint, so no frame is drawn without the region. Live `apply`: the
  // default region is not an undoable edit.
  useLayoutEffect(() => {
    if (!active || !bounds || !transformedPreview) return;
    const s = editorStateRef.current;
    const current = s.split || BASE_STATE.split;
    const rect = regionOf(s);
    if (rect === current.rect && regionIsFor(current, transformedPreview)) return;
    const basis = { width: transformedPreview.width, height: transformedPreview.height };
    apply({ ...s, split: { ...current, rect, basis, auto: isDefaultRegion(current) } });
  }, [active, bounds, cropBox?.x, cropBox?.y, cropBox?.width, cropBox?.height, transformedPreview, regionAspect, freeAngle, split.rect]); // eslint-disable-line react-hooks/exhaustive-deps

  // The end of a drag does not get here once the editor is closed or another tool
  // is picked: the viewport's pointer is the crop tool's then. What was held is let
  // go of, or the next photo's split would be moved by the mouse with no button
  // down, to the state the last photo's drag began in.
  useEffect(() => {
    if (active) return;
    pointerStateRef.current = null;
    setActiveInteraction(null);
  }, [active]);

  function withRegion(nextSplit, nextPx) {
    const s = editorStateRef.current;
    const basis = transformedPreview ? { width: transformedPreview.width, height: transformedPreview.height } : null;
    const rect = normalizeSplitRect(nextPx, bounds, s.freeAngle || 0);
    return { ...s, split: { ...(s.split || BASE_STATE.split), ...nextSplit, rect, basis } };
  }

  // The state with panels of another ratio or count (null = automatic): the
  // default region made again, a dragged one reshaped where it is.
  function reshaped(nextSplit, aspect, requested) {
    const angle = editorStateRef.current.freeAngle || 0;
    const box = isDefault ? cropBox : splitRegionBox(rectPx, cropBox, bounds, angle);
    const nextAspect = aspect * countFor(box, aspect, requested);
    return withRegion(nextSplit, isDefault
      ? createDefaultSplitRect(box, nextAspect, angle, bounds)
      : reshapeSplitRect(rectPx, box, nextAspect, angle, bounds));
  }

  // `custom` (optional { width, height }) is stored alongside; passing it with
  // aspectKey "custom" is how the panel's W:H inputs commit.
  function commitAspect(aspectKey, custom) {
    if (!bounds) return;
    const s = editorStateRef.current;
    const nextCustom = custom || s.split?.custom || BASE_STATE.split.custom;
    const nextAspect = getSplitPanelAspect(aspectKey, nextCustom);
    record(reshaped({ aspectKey, custom: nextCustom }, nextAspect, s.split?.count));
    writePref(ASPECT_PREF, { aspectKey, custom: nextCustom });
  }

  // `nextCount` null = back to automatic.
  function commitCount(nextCount) {
    if (!bounds) return;
    const resolved = nextCount == null ? null : countFor(cropBox, panelAspect, nextCount);
    record(reshaped({ count: resolved }, panelAspect, resolved));
  }

  function resetRegion() {
    if (!bounds) return;
    const s = editorStateRef.current;
    const nextAspect = panelAspect * countFor(cropBox, panelAspect, s.split?.count);
    record(withRegion({ auto: true }, createDefaultSplitRect(cropBox, nextAspect, s.freeAngle || 0, bounds)));
  }

  function beginResize(handle, event) {
    event.preventDefault();
    event.stopPropagation();
    if (!rectPx) return;
    pointerStateRef.current = {
      mode: "split-resize",
      handle,
      pointerId: event.pointerId,
      source: previewSource,
      startPoint: pointFromClient(event.clientX, event.clientY),
      startState: cloneState(editorStateRef.current),
      startRect: rectPx,
    };
    setActiveInteraction("split-resize");
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function beginMove(event) {
    event.preventDefault();
    event.stopPropagation();
    if (!rectPx) return;
    pointerStateRef.current = {
      mode: "split-move",
      pointerId: event.pointerId,
      source: previewSource,
      startPoint: pointFromClient(event.clientX, event.clientY),
      startState: cloneState(editorStateRef.current),
      startRect: rectPx,
    };
    setActiveInteraction("split-move");
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function handlePointerMove(event) {
    const drag = pointerStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !bounds) return;
    // Another rendition of the photo came in the middle of it. The region is the default
    // one again, made for that, and the crop has been carried over to it, which the state
    // the drag began in has in fractions of the one before: it is over.
    if (drag.source?.width !== previewSource?.width || drag.source?.height !== previewSource?.height) {
      pointerStateRef.current = null;
      setActiveInteraction(null);
      return;
    }
    const point = pointFromClient(event.clientX, event.clientY);
    const angle = drag.startState.freeAngle || 0;
    // Where it was pressed, the region is as it was: not fitted, which moves the
    // default one of a straightened crop, and no corner at the pointer. One that
    // is there already stays with what it is in: an undo put it back, of an edit
    // the state it was pressed in still has.
    if (point.x === drag.startPoint.x && point.y === drag.startPoint.y) {
      if (!drag.moved || sameRegion(drag.startState.split.rect, editorStateRef.current.split?.rect)) return;
      apply(drag.startState);
      drag.moved = false;
      return;
    }
    const nextPx = drag.mode === "split-move"
      ? moveSplitRect(drag.startRect, bounds, point.x - drag.startPoint.x, point.y - drag.startPoint.y, angle)
      : resizeSplitRect(drag.startRect, drag.handle, point, bounds, regionAspect, angle);
    // Fitted once more, as in regionOf: the effect above would see to it only after
    // the drag was recorded.
    const nextRect = normalizeSplitRect(fitSplitRect(nextPx, bounds, angle), bounds, angle);
    if (sameRegion(nextRect, editorStateRef.current.split?.rect)) return;
    drag.moved = true;
    apply({ ...drag.startState, split: { ...drag.startState.split, rect: nextRect, auto: false } });
  }

  function handlePointerEnd(event) {
    const drag = pointerStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    pointerStateRef.current = null;
    setActiveInteraction(null);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    // Nothing to record or put back: the region was pressed and not moved, or
    // an undo while it was held left the default one, which no drag does.
    const s = editorStateRef.current;
    if (!drag.moved || s.split.auto) return;
    const { rect, auto } = drag.startState.split;
    if (sameRegion(rect, s.split.rect)) {
      apply({ ...s, split: { ...s.split, rect, auto } });
    } else {
      commitCurrent();
    }
  }

  return {
    splitImageRect,
    rect: split.rect,
    rectPx,
    aspectKey: split.aspectKey,
    custom: split.custom || BASE_STATE.split.custom,
    panelAspect,
    count, panelsOf,
    isAutoCount: split.count == null,
    activeInteraction,
    commitAspect, commitCount, resetRegion,
    beginResize, beginMove,
    handlePointerMove, handlePointerEnd,
  };
}
