// Where the frozen save before the plan's put the depth mask. Only tests import this.

import { affine } from "../../../../../shared/editGeometry.mjs";

/** S1 px → the output's px, the content being its `contentRect`
 *  ({ x, y, width, height }), which is also the clip: by the corner of the
 *  crop, not on the lattice of the photo's pixels the plan draws them on (the
 *  plan and the preview take the plan's matrix since R4's C7). */
export function depthMatrixForOutput({ frames, contentRect: { x, y, width, height } }) {
  const { s3 } = frames;
  return affine.mul(affine.translate(x, y), affine.scale(width / s3.w, height / s3.h), frames.M("S1", "S3"));
}
