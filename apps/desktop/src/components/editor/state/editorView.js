// What the editor shows of the edit in each tool, and how it is put on the
// stage. The view is never part of the edit: nothing here is saved or undone.

import {
  canvasActive, canvasMockupAsset, CANVAS_SIDE_PADDING, fitViewTransformToStage, getImageRect, getNormalizedCrop,
  getOutputView, getStageBounds, IDENTITY_VIEW_TRANSFORM, MAX_IMAGE_ZOOM, outputShapeEquals, transformOutputView,
} from "../imageMath";
import { mockupHidesPhoto } from "../render/mockupLayout";
import { clamp } from "../../../utils/math";

//   workspace  the whole photo under the crop box (Crop)
//   split      the whole photo under the split region
//   browse     the whole photo, to pick from (Sticker, AI)
//   artboard   the output: the cropped photo in its margins, if it has any
//              (Text, Frame, LUT)
//   content    the cropped photo alone: LUT, when the frame has a camera whose
//              display stands in for the photo, as what is played back on it is
//              not graded in the preview
export function viewKind(tool, canvas) {
  if (tool === "crop") return "workspace";
  if (tool === "split") return "split";
  if (tool === "text" || tool === "frame") return "artboard";
  if (tool === "lut") return canvasMockupAsset(canvas) && mockupHidesPhoto(canvas.mockup) ? "content" : "artboard";
  return "browse";
}

// The kinds that show what is saved through a window as large as the crop; the
// view transform moves and scales them on the stage.
export function isWindowView(kind) {
  return kind === "artboard" || kind === "content";
}

// The kinds the view transform moves: there a drag on the picture, one with Space
// held and a sideways wheel move the view, never what is saved. In `workspace` they
// move the photo under the crop box; `split` stands still.
export function movesView(kind) {
  return isWindowView(kind) || kind === "browse";
}

// Whether the window has the frame around it: its background, the photo's
// corners and shadow, the camera. A photo style kept from when there were margins
// is not drawn without them, as it is not saved.
export function showsFrame(kind, canvas) {
  return kind === "artboard" && canvasActive(canvas);
}

// The output view as the kind shows it, before the view transform; `rect` is what
// is shown: the output, the photo alone, the whole photo.
export function baseViewFor(kind, outputView) {
  if (!outputView) return outputView;
  if (kind === "content") return { ...outputView, rect: outputView.contentRect };
  if (kind === "browse") return { ...outputView, rect: outputView.photoRect };
  return outputView;
}

// That with the view transform, if it moves the kind: where things are on screen.
export function screenViewFor(kind, baseView, transform) {
  return movesView(kind) ? transformOutputView(baseView, transform) : baseView;
}

// The view transform that fits what the kind shows of `state` to the stage.
// `geometry`: { transformedPreview, viewportSize, placement }.
export function fitTransformFor(kind, state, { transformedPreview, viewportSize, placement }) {
  if (!isWindowView(kind) || !transformedPreview || !viewportSize || !placement) return IDENTITY_VIEW_TRANSFORM;
  const imageRect = getImageRect(state, transformedPreview, placement);
  const outputView = getOutputView(state, transformedPreview, getNormalizedCrop(state, imageRect), imageRect);
  return fitViewTransformToStage(baseViewFor(kind, outputView)?.rect, viewportSize, placement);
}

// The view transform once an undo or redo has put `after` in place of `before`.
// `fitFor(state)`: the one that fits the state. Another shape is fitted. So is the
// same shape where the view was the fit, with its pan kept: a wheel zoom made in
// the crop tool, before that fit, has the box at another size. One made in this
// view since is not folded into it: the view stays, and undo takes the zoom back.
export function viewAfterStep(view, before, after, fitFor) {
  const to = fitFor(after);
  if (!outputShapeEquals(before, after)) return to;
  const from = fitFor(before);
  if (Math.abs(view.scale / from.scale - 1) > 1e-6) return view;
  if (from.scale === to.scale && from.x === to.x && from.y === to.y) return view;
  return { scale: to.scale, x: to.x + (view.x - from.x), y: to.y + (view.y - from.y) };
}

// How much of the picture must remain in sight when the view is moved: keeps a
// drag or a flick from flinging it off-screen (review F5), or under the panel.
const PAN_MIN_VISIBLE = 80;

// `transform` with its pan held to that; `rect` is the picture before it.
export function clampViewPan(transform, rect, viewport) {
  if (!rect || !viewport?.width) return transform;
  const { scale } = transform;
  // Where the panel and, in the stage's right padding, the tools begin: they lie
  // over the picture, and it cannot be taken hold of there.
  const right = CANVAS_SIDE_PADDING + getStageBounds(viewport).width;
  return {
    scale,
    x: clamp(transform.x, PAN_MIN_VISIBLE - (rect.x + rect.width) * scale, right - PAN_MIN_VISIBLE - rect.x * scale),
    y: clamp(transform.y, PAN_MIN_VISIBLE - (rect.y + rect.height) * scale, viewport.height - PAN_MIN_VISIBLE - rect.y * scale),
  };
}

// The view transform as it is shown, the pan held to what the picture is now: the
// wheel makes the crop box smaller in every tool, about its own middle, and one
// panned to the edge would leave by it. It is only shown so: zoomed in again, the
// picture is back where it was.
export function shownTransformFor(kind, transform, baseView, viewport) {
  return movesView(kind) ? clampViewPan(transform, baseView?.rect, viewport) : transform;
}

// `transform` moved by these screen pixels from where it is shown; `rect` is the
// picture before it.
export function panViewBy(transform, dx, dy, { rect, viewport }) {
  const from = clampViewPan(transform, rect, viewport);
  return clampViewPan({ ...from, x: from.x + dx, y: from.y + dy }, rect, viewport);
}

// How far the view zooms out: until the picture's short side is this, which is as
// small as a wheel makes the crop box (useViewportWheel).
const VIEW_MIN_SIDE = 48;

// `transform` zoomed by `factor` about the middle of the stage (`placement`), from
// where it is shown too; `fitScale` is the scale that fits the picture: the view goes
// as far in from there as the crop tool does from the whole photo.
export function zoomViewBy(transform, factor, { rect, viewport, placement, fitScale }) {
  if (!rect || !placement) return transform;
  const smallest = VIEW_MIN_SIDE / Math.min(rect.width, rect.height);
  const scale = clamp(
    transform.scale * factor,
    Math.min(transform.scale, smallest),
    Math.max(transform.scale, fitScale * MAX_IMAGE_ZOOM),
  );
  if (scale === transform.scale) return transform;
  const from = clampViewPan(transform, rect, viewport);
  const k = scale / from.scale;
  return clampViewPan({
    scale,
    x: placement.centerX + (from.x - placement.centerX) * k,
    y: placement.centerY + (from.y - placement.centerY) * k,
  }, rect, viewport);
}

// Where the photo's depth field goes on the output, for the masks of the layers
// behind something (TextCanvas): { sx..sh } the crop region of the field,
// { dx..dh } the content rect as fractions of the output. Null when the output
// is the whole photo, which the field covers edge to edge.
export function depthMaskGeometry(view, crop) {
  if (!view) return null;
  const { rect, contentRect } = view;
  const s = crop || { x: 0, y: 0, width: 1, height: 1 };
  const d = {
    x: (contentRect.x - rect.x) / rect.width,
    y: (contentRect.y - rect.y) / rect.height,
    width: contentRect.width / rect.width,
    height: contentRect.height / rect.height,
  };
  const whole = (r) => Math.abs(r.x) < 1e-6 && Math.abs(r.y) < 1e-6
    && Math.abs(r.width - 1) < 1e-6 && Math.abs(r.height - 1) < 1e-6;
  if (whole(s) && whole(d)) return null;
  return { sx: s.x, sy: s.y, sw: s.width, sh: s.height, dx: d.x, dy: d.y, dw: d.width, dh: d.height };
}
