// The stage's draft in a frame, kept for the editor (render/stageDraft.js): what PlanCanvas
// draws the artboard around, through usePlanView.

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { createDraftStore, planDraft } from "../render/stageDraft";

/**
 * @param {object} o
 *   open: whether the editor is
 *   pictures: pickPicture's input (EditorOverlay's)
 *   edit: the state's { quarterTurns, flipX, flipY, freeAngle, crop, overflow }
 *   strength, gradedRevision, gradeCurrent: useLutTool's
 * @returns {object}
 *   key, tier, lutId: planDraft's, null without a picture
 *   ready: there is one, graded by the LUT chosen
 *   get(): the draft as it is now; at(tier): of that tier ("auto", "preview", "roi"), null
 *     where there is none. A canvas given may be released by the next call: draw it at once
 */
export function useStageDraft({ open, pictures, edit, strength = 1, gradedRevision = null, gradeCurrent = true }) {
  const plan = open ? planDraft({ pictures, edit, strength, gradedRevision }) : null;
  const latest = useRef(null);
  latest.current = { plan, pictures, edit, strength, gradedRevision };

  const [store] = useState(() => createDraftStore());
  // Of another photo nothing is kept, nor once the editor is closed.
  useLayoutEffect(() => () => store.clear(), [store, open, pictures.transformedPreview]);

  const get = useCallback(() => {
    const { plan: now } = latest.current;
    return now && store.content(now);
  }, [store]);
  const at = useCallback((tier) => {
    const { pictures: p, edit: e, strength: s, gradedRevision: revision } = latest.current;
    const made = planDraft({ pictures: p, edit: e, strength: s, gradedRevision: revision, tier });
    return made && store.content(made);
  }, [store]);

  return {
    key: plan?.key ?? null,
    tier: plan?.tier ?? null,
    lutId: plan?.lutId ?? null,
    ready: !!plan && gradeCurrent,
    get,
    at,
  };
}
