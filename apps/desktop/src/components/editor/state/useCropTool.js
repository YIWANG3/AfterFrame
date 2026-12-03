// Crop / transform tool. Owns the pointer-interaction state (resize / rotate /
// pan handles, straighten-ruler drag) and the commit operations (aspect ratio,
// quarter-turn / flip, free angle). Extracted from EditorOverlay (Phase 3a).
//
// Reads the viewport geometry + transform history it operates on, and returns
// the pointer/commit handlers the crop UI wires up. It owns `activeInteraction`
// (drives cursor), `pointerStateRef` (in-flight drag), and `angleDragStartRef`.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  getAspectRatio, createCenteredCrop, symmetricResize, MIN_FREE_ANGLE, MAX_FREE_ANGLE,
} from "../cropMath";
import {
  clampImagePlacement, getMinZoomForCrop, MIN_IMAGE_ZOOM, MAX_IMAGE_ZOOM,
} from "../imageMath";
import { cloneState, stateEquals } from "./editorStateModel";
import { useViewportWheel } from "./useViewportWheel";
import { rebaseViewport } from "./rebaseViewport";
import { centreCrop, transformCrop } from "./transformCrop";
import { clamp } from "../../../utils/math";

export function useCropTool({
  open, previewSource, transformedPreview, viewportSize, placement, imageRect,
  viewportRef, editorState, editorStateRef, pointFromClient,
  apply, record, commitCurrent, rebaseHistory, layersRef, view,
}) {
  const pointerStateRef = useRef(null);
  const angleDragStartRef = useRef(null);
  const [activeInteraction, setActiveInteraction] = useState(null);
  const cropRect = editorState.cropRect;
  // The stage the crop is in stage pixels of (the remap below). By value: what makes
  // the placement may make it anew with nothing changed.
  const stage = placement ? [placement.fitScale, placement.centerX, placement.centerY].join() : null;
  const [placedIn, setPlacedIn] = useState(stage);

  function commitAspect(nextAspectKey) {
    if (!transformedPreview || !imageRect || !editorStateRef.current.cropRect) return;
    const aspect = getAspectRatio(nextAspectKey, imageRect.width / imageRect.height);
    const cx = editorStateRef.current.cropRect.x + editorStateRef.current.cropRect.width / 2;
    const cy = editorStateRef.current.cropRect.y + editorStateRef.current.cropRect.height / 2;
    const nextCrop = createCenteredCrop(imageRect.width, imageRect.height, aspect, cx, cy);
    const next = clampImagePlacement(
      { ...editorStateRef.current, aspectKey: nextAspectKey, cropRect: nextCrop },
      transformedPreview,
      placement,
    );
    record(next);
  }

  function commitTransform(patch) {
    if (!previewSource) return;
    flushWheelCommit(); // a pending wheel zoom, which the turn keeps, is its own step (F8)
    // Layers do not follow a turn yet, so with any on the photo the crop is put
    // back to a centred one (centreCrop says why); without, it is kept.
    const turned = layersRef.current.length ? centreCrop : transformCrop;
    record(turned(editorStateRef.current, patch, previewSource, viewportSize));
  }

  function beginCropResize(handle, event) {
    event.preventDefault();
    event.stopPropagation();
    if (!cropRect) return;
    cancelWheelCommit(); // don't let a pending wheel commit fire mid-drag (F8)
    pointerStateRef.current = {
      mode: "crop-resize",
      handle,
      pointerId: event.pointerId,
      startState: cloneState(editorStateRef.current),
    };
    setActiveInteraction("crop-resize");
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function beginRotate(event) {
    event.preventDefault();
    event.stopPropagation();
    if (!cropRect) return;
    cancelWheelCommit(); // F8
    const point = pointFromClient(event.clientX, event.clientY);
    const center = { x: cropRect.x + cropRect.width / 2, y: cropRect.y + cropRect.height / 2 };
    pointerStateRef.current = {
      mode: "rotate",
      pointerId: event.pointerId,
      startState: cloneState(editorStateRef.current),
      startAngle: Math.atan2(point.y - center.y, point.x - center.x),
    };
    setActiveInteraction("rotate");
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function beginImagePan(event) {
    event.preventDefault();
    if (!imageRect || !cropRect) return;
    cancelWheelCommit(); // F8
    const point = pointFromClient(event.clientX, event.clientY);
    pointerStateRef.current = {
      mode: "image-pan",
      pointerId: event.pointerId,
      startPoint: point,
      startState: cloneState(editorStateRef.current),
    };
    setActiveInteraction("image-pan");
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function handlePointerMove(event) {
    const active = pointerStateRef.current;
    if (!active || active.pointerId !== event.pointerId || !transformedPreview || !placement) return;
    const point = pointFromClient(event.clientX, event.clientY);

    if (active.mode === "image-pan") {
      const next = clampImagePlacement(
        {
          ...active.startState,
          imageOffsetX: active.startState.imageOffsetX + (point.x - active.startPoint.x),
          imageOffsetY: active.startState.imageOffsetY + (point.y - active.startPoint.y),
        },
        transformedPreview,
        placement,
      );
      apply(next);
      return;
    }

    if (active.mode === "rotate") {
      const center = {
        x: active.startState.cropRect.x + active.startState.cropRect.width / 2,
        y: active.startState.cropRect.y + active.startState.cropRect.height / 2,
      };
      const currentAngle = Math.atan2(point.y - center.y, point.x - center.x);
      const deltaDegrees = ((currentAngle - active.startAngle) * 180) / Math.PI;
      // Re-clamp: the crop box's rotated extent must stay inside the photo,
      // so a steeper angle zooms the photo in (Photos-style straighten).
      apply(clampImagePlacement({
        ...active.startState,
        freeAngle: clamp(active.startState.freeAngle + deltaDegrees, MIN_FREE_ANGLE, MAX_FREE_ANGLE),
      }, transformedPreview, placement));
      return;
    }

    const nextCrop = symmetricResize(
      active.startState.cropRect,
      active.handle,
      point,
      getAspectRatio(active.startState.aspectKey, active.startState.cropRect.width / active.startState.cropRect.height),
    );

    const w = nextCrop.width;
    const h = nextCrop.height;
    const w0 = active.startState.cropRect.width;
    const h0 = active.startState.cropRect.height;

    // Check if the new crop forces the image to zoom in
    const minZ = getMinZoomForCrop(nextCrop, transformedPreview, placement, editorStateRef.current.freeAngle);
    const nextZ = clamp(Math.max(active.startState.imageZoom, minZ), MIN_IMAGE_ZOOM, MAX_IMAGE_ZOOM);
    const factor = nextZ / active.startState.imageZoom;

    // Keep the anchored corner/edge glued to the image pixel
    let dx = 0;
    let dy = 0;
    if (active.handle.includes("w")) dx = (w - factor * w0) / 2;
    if (active.handle.includes("e")) dx = (factor * w0 - w) / 2;
    if (active.handle.includes("n")) dy = (h - factor * h0) / 2;
    if (active.handle.includes("s")) dy = (factor * h0 - h) / 2;

    const next = clampImagePlacement(
      {
        ...active.startState,
        imageZoom: nextZ,
        cropRect: nextCrop,
        imageOffsetX: active.startState.imageOffsetX * factor + dx,
        imageOffsetY: active.startState.imageOffsetY * factor + dy,
      },
      transformedPreview,
      placement,
    );
    apply(next);
  }

  function handlePointerEnd(event) {
    const active = pointerStateRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    pointerStateRef.current = null;
    setActiveInteraction(null);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (JSON.stringify(active.startState) !== JSON.stringify(editorStateRef.current)) {
      commitCurrent();
    } else {
      apply(active.startState);
    }
  }

  // The end of a drag does not get here once the editor is closed, or in Split,
  // whose own handlers have the pointer then. What was held is let go of: the
  // editor stays mounted, so it would be the next photo's, moved by the mouse with
  // no button down, in the way of Done or recorded by it.
  useEffect(() => {
    if (open) return;
    pointerStateRef.current = null;
    angleDragStartRef.current = null;
    setActiveInteraction(null);
  }, [open]);

  const { flushCommit: flushWheelCommit, cancelCommit: cancelWheelCommit } = useViewportWheel({
    viewportRef,
    open,
    transformedPreview,
    placement,
    editorStateRef,
    applyState: apply,
    commitState: commitCurrent,
    view,
  });

  // Crop geometry lives in stage pixels, so a placement change (window resize,
  // late first measurement) must REMAP it — scale crop + pan offsets around the
  // old/new stage centers — before the usual clamp. Without this the photo
  // refits but the crop veil stays at its old pixels. A transformed preview
  // change is different: commitTransform (or undo/redo) already supplies the
  // crop in that preview's coordinate space. Remapping it again crops away
  // part of the image on a quarter turn.
  // Before the paint: the old stage's crop would be seen on the new one as
  // another crop. But not before what is drawn by it is, in layout effects that come
  // before this one: that goes by cropPlaced.
  const prevGeometryRef = useRef({ placement, preview: transformedPreview, viewport: viewportSize });
  useLayoutEffect(() => {
    setPlacedIn(stage);
    const { placement: prev, preview: prevPreview, viewport: prevViewport } = prevGeometryRef.current;
    prevGeometryRef.current = { placement, preview: transformedPreview, viewport: viewportSize };
    if (!transformedPreview || !placement || !editorStateRef.current.cropRect) return;
    if (prevViewport.width > 0 && prevViewport.height > 0
      && (prevViewport.width !== viewportSize.width || prevViewport.height !== viewportSize.height)) {
      rebaseHistory((snapshot) => rebaseViewport(snapshot, previewSource, prevViewport, viewportSize));
    }
    let state = editorStateRef.current;
    if (
      prevPreview === transformedPreview && prev && prev !== placement
      && prevViewport.width > 0 && prevViewport.height > 0
      && prev.fitScale > 0 && Number.isFinite(placement.fitScale)
      && (prev.fitScale !== placement.fitScale || prev.centerX !== placement.centerX || prev.centerY !== placement.centerY)
    ) {
      const s = placement.fitScale / prev.fitScale;
      const r = state.cropRect;
      state = {
        ...state,
        cropRect: {
          x: placement.centerX + (r.x - prev.centerX) * s,
          y: placement.centerY + (r.y - prev.centerY) * s,
          width: r.width * s,
          height: r.height * s,
        },
        imageOffsetX: state.imageOffsetX * s,
        imageOffsetY: state.imageOffsetY * s,
      };
    }
    const clamped = clampImagePlacement(state, transformedPreview, placement);
    if (!stateEquals(clamped, editorStateRef.current)) {
      apply(clamped);
    }
  }, [transformedPreview, placement]); // eslint-disable-line react-hooks/exhaustive-deps

  function beginAngleDrag() {
    angleDragStartRef.current = cloneState(editorStateRef.current);
  }

  function updateAngle(nextAngle) {
    apply(clampImagePlacement({
      ...editorStateRef.current,
      freeAngle: clamp(nextAngle, MIN_FREE_ANGLE, MAX_FREE_ANGLE),
    }, transformedPreview, placement));
  }

  function endAngleDrag() {
    if (!angleDragStartRef.current) return;
    if (!stateEquals(angleDragStartRef.current, editorStateRef.current)) {
      commitCurrent();
    }
    angleDragStartRef.current = null;
  }

  return {
    activeInteraction,
    // Whether the crop is in the pixels of the stage it is rendered on: not in the one
    // render in which the stage has changed and the crop has not been put into it.
    cropPlaced: placedIn === stage,
    commitAspect, commitTransform,
    beginCropResize, beginRotate, beginImagePan,
    handlePointerMove, handlePointerEnd,
    beginAngleDrag, updateAngle, endAngleDrag,
    flushWheelCommit, cancelWheelCommit,
  };
}
