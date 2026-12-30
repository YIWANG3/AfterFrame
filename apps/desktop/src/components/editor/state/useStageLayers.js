// The layers as the stage draws them: where each is, in which order, and what of the photo
// hides them. By the plan the stage and the file are drawn by; where there is none, by the
// layout.

import { useMemo } from "react";
import { isWash } from "../../../../shared/editDocument.mjs";
import { groupsAround } from "../doc/nodeTree";
import { depthPlacement } from "../render/depthProjection";
import { ungradedSrc } from "../render/editedPicture";
import { photoOnStage } from "../render/photoOnStage";
import { imageOf } from "../render/renderPlan";
import { usePlacedLayers } from "./usePlacedLayers";

/**
 * @param {object} options
 *   plan: the stage's plan the layers are placed by (usePlanView's), or null: the stage's is of
 *     the photo alone (丙 18), and they go by the layout, as the stage's picture does
 *   blobs: useEditDocument's
 *   on: the stage shows the output with its layers; item: which picture of which photo
 *   view, stageRect: the output on screen, and its box there
 *   doc, shownNodes: the document there is, and all that is shown over the photo of it
 *   comparedId: the added picture that is held to be seen without its LUT, or null
 *   depthField: useSceneDepth's
 * @returns {object}
 *   placed, placingFailed: usePlacedLayers'
 *   photoBox, wholeBox: where the photo is on screen, what the crop keeps of it and all of it
 *   layerNodes, layerDepth: LayerCanvas's `nodes` and `depth`
 */
export function useStageLayers({ plan, blobs, on, item, view, stageRect, doc, shownNodes, comparedId, depthField }) {
  // Where each layer is drawn, by id (丙4, drawablesOf): TextCanvas puts its box there.
  const { placed, within: placedWithin, failed: placingFailed } = usePlacedLayers({ plan, blobs, on, item });
  // Where the photo is on screen, what the crop keeps of it and all of it: where that plan
  // puts it in a frame, else where the layout has it (photoOnStage).
  const { photo: photoBox, whole: wholeBox } = useMemo(() => photoOnStage({ view, stageRect, plan }), [view, stageRect, plan]);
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
    .map(({ id }) => [id, groupsAround(doc, id)]).filter(([, within]) => within.length)));
  const layerNodes = useMemo(() => {
    if (!on) return null;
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
  }, [on, placed, placedWithin, shownNodes, washKey, outsideWithinKey, comparedId]);

  // What hides the layers behind the subject on the stage's layer canvas (R5's plan 4.5): the
  // depth where the layers' plan has it, as a save hides them (canvas2d's paintLayers): its
  // matrix and clip in the plan's px, which LayerCanvas puts on the output's box on the
  // stage. None without a plan (a photo the plan cannot place is one the save refuses),
  // nor without a depth: the layers are drawn in front, as the file draws them.
  const layerDepth = useMemo(() => {
    if (!depthField || !on || !plan) return null;
    const image = imageOf(plan);
    const behind = image?.masks?.depth;
    if (!behind?.matrix) return null;
    return {
      field: depthField, feather: behind.feather, placement: depthPlacement(depthField, behind.s1 ?? image.s1),
      matrix: behind.matrix, clip: behind.clip ?? null, planSize: plan.size,
    };
  }, [depthField, on, plan]);

  return { placed, placingFailed, photoBox, wholeBox, layerNodes, layerDepth };
}
