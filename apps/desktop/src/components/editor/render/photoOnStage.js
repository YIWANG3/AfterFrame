// Where the photo is on the stage: the one box that what lies over the photo, is taken hold of
// or outlined by it, or turns about it, goes by. Pure.

import { placeOnTarget } from "./planOnTarget";
import { imageOf } from "./renderPlan";

const NOWHERE = Object.freeze({ photo: null, whole: null });

/**
 * The photo on the stage, on screen, each { x, y, width, height }: `photo`, what the crop
 * keeps of it, and `whole`, all of it as it is turned, by the same map. In a frame the photo
 * is drawn with it, where the plan puts it: on whole px of its own, up to a px from where the
 * layout has it. Without a frame, or a plan to go by, the photo is where `view` has it, and
 * both are the view's own objects. Both null without a view.
 * @param {object} o
 *   view       the output as the layout has it on screen (editorView's screenViewFor), without
 *              a frame on the screen's px (onScreenPx); or null
 *   stageRect  the output's box where it is drawn (stageLattice's stageBoxOf)
 *   plan       the document's view plan the stage goes by, or null
 */
export function photoOnStage({ view, stageRect, plan }) {
  if (!view) return NOWHERE;
  const { contentRect, photoRect } = view;
  const place = plan?.fill.drawn ? imageOf(plan)?.place : null;
  if (!place) return { photo: contentRect, whole: photoRect };
  const photo = placeOnTarget(place, plan.size, stageRect);
  const kx = photo.width / contentRect.width;
  const ky = photo.height / contentRect.height;
  return {
    photo,
    whole: {
      x: photo.x + (photoRect.x - contentRect.x) * kx, y: photo.y + (photoRect.y - contentRect.y) * ky,
      width: photoRect.width * kx, height: photoRect.height * ky,
    },
  };
}

/**
 * The output without a frame where it is painted, by where the layout has it on screen. The photo
 * is an element there, and the browser paints an element's edges on whole px of the screen, up to
 * half a px from where they are said to be. The layers are drawn on a canvas, where the box they
 * are given is, a part of a px and all: by the layout's, a subject cut out of the photo was that
 * far from itself. So all of the photo is put on the px here, its corner and its size, as the
 * artboard is in a frame (stageBoxOf), and the photo and the layers go by it. Its size is the
 * same wherever it is panned to: nothing on it is made again for that.
 *
 * Straightened, the photo's own edges are on no px: the corner of the window it is seen through
 * is, which it is turned in.
 * @param {object} view  the output on screen (editorView's screenViewFor), without a frame
 * @param {object} o
 *   turned  the photo is straightened
 *   dpr     the screen's px a css px
 *   corner  the stage's corner from the screen's px before it (stageLattice's parentCornerOf)
 * @returns {object} the view, its boxes moved, and stretched, with what is put on the px
 */
export function onScreenPx(view, { turned = false, dpr, corner }) {
  const { contentRect: window, photoRect: photo } = view;
  const across = toWholePx(turned ? window.x : photo.x, turned ? null : photo.width, corner.x, dpr);
  const down = toWholePx(turned ? window.y : photo.y, turned ? null : photo.height, corner.y, dpr);
  return Object.fromEntries(Object.entries(view).map(([name, r]) => [name, {
    x: across.at(r.x), y: down.at(r.y), width: r.width * across.k, height: r.height * down.k,
  }]));
}

// What puts `start` on a whole px of the screen and makes `length` as many of them; without a
// length, or one that would be none long, it is moved only.
function toWholePx(start, length, corner, dpr) {
  const from = corner + Math.round((start - corner) * dpr) / dpr;
  const k = length ? Math.round(length * dpr) / (length * dpr) || 1 : 1;
  return { k, at: (v) => from + (v - start) * k };
}
