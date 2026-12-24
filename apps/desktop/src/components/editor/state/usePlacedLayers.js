// Where each layer is drawn (丙4, drawablesOf), of the plan the layers are placed by: by id,
// TextCanvas puts its box there and the layer canvas draws it. Each layer the same object for
// as long as it is drawn the same. Where drawablesOf throws there is none (the layers go by
// the layout, as without a plan), it is `failed`, and the error is told of once a photo.

import { useEffect, useMemo, useRef } from "react";
import { valueEquals } from "../../../../shared/editDocument.mjs";
import { drawablesOf } from "../render/drawables";

/**
 * @param {object} o
 *   plan   the plan the layers are placed by, or null
 *   blobs  the document's pixels (blobStore)
 *   on     whether they are wanted (Properties, which has the layers on the stage)
 *   item   the photo the editor is on
 * @returns {{ placed: Map<string, object> | null, within: Map<string, object[]> | null, failed: boolean }}
 *   within: of each that is in groups that are seen through, those (drawablesOf's)
 */
export function usePlacedLayers({ plan, blobs, on = true, item = null }) {
  const lastRef = useRef(null);
  const placing = useMemo(() => {
    if (!on || !plan) return { placed: null, within: null, error: null };
    let drawn;
    try {
      drawn = drawablesOf(plan, { blobs });
    } catch (error) {
      return { placed: null, within: null, error };
    }
    const last = lastRef.current;
    const placed = new Map();
    const within = new Map();
    for (const { id, layer, within: groups } of drawn) {
      const was = last?.get(id);
      placed.set(id, was && valueEquals(was, layer) ? was : layer);
      if (groups) within.set(id, groups);
    }
    return { placed, within, error: null };
  }, [on, plan, blobs]);
  useEffect(() => {
    lastRef.current = placing.placed;
  }, [placing.placed]);
  // The photo a failure was told of.
  const toldRef = useRef(undefined);
  useEffect(() => {
    if (!placing.error || toldRef.current === item) return;
    toldRef.current = item;
    console.warn("[layers] the layers go by the layout:", placing.error?.message || placing.error);
  }, [placing.error, item]);
  return { placed: placing.placed, within: placing.within, failed: !!placing.error };
}
