// Where the photo is on the stage: the one box that what lies over the photo, is taken hold of
// or outlined by it, or turns about it, goes by. Pure.

import { placeOnTarget } from "./planOnTarget";
import { imageOf } from "./renderPlan";

const NOWHERE = Object.freeze({ photo: null, whole: null });

/**
 * The photo on the stage, on screen, each { x, y, width, height }: `photo`, what the crop
 * keeps of it, and `whole`, all of it as it is turned, by the same map. In a frame the photo
 * is drawn with it, where the plan puts it: on whole px of its own, up to a px from where the
 * layout has it. Without a frame, or a plan to go by, the photo is where the layout has it,
 * and both are the layout's own objects. Both null without a view.
 * @param {object} o
 *   view       the output as the layout has it on screen (editorView's screenViewFor), or null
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
