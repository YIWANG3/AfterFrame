// The colour the user gives a logo, a camera's or one of their own: from the frame's panel and
// from the logo's. A template's logo has it in its override; one the user put in keeps beside it
// the colour it had by itself (`auto`), to go back to. Most are drawn again by the layout; a logo
// that is drawn of its own pixels (one of mine, any on the photo) is given new ones.

import { useRef } from "react";
import { logoRefOfPicture, pictureRef } from "../doc/pictures";
import { canTint } from "../render/frameRender";
import { ensurePersonalLogos, isPersonalLogoRef, personalLogoKey } from "../render/personalLogos";

const DARK = "#141414"; // a logo's that says none, and whose brand has none

/**
 * @param {object} options
 *   shownOf(id), onPatchCoalesced(id, patch, signature): useLayerFields'
 *   changedOf(id): the groups of a template's element that are changed (useInstanceEdits.elementOf)
 *   frameTool: useFrameTool's, for this photo's camera's logos
 *   stickerImageCache: where a save draws them from
 * @returns {{ colorOf(id), choose(id, color) }}
 *   colorOf(id): { chosen, color, keepsOwn }: the colour chosen for it, or null; the one it has;
 *     whether by itself it is in its own colours. Null of what is no logo, or of one that cannot
 *     be drawn in another colour
 *   choose(id, color): that colour from then on; null, the one it has by itself
 */
export function useLogoColor({ shownOf, changedOf, frameTool, stickerImageCache, onPatchCoalesced }) {
  const latestRef = useRef(new Map()); // id → what was chosen last, while its pixels are made

  function colorOf(id) {
    const node = shownOf(id);
    const ref = node?.type === "image" ? logoRefOfPicture(node) : null;
    if (!ref) return null;
    const isMine = isPersonalLogoRef(ref);
    const variant = isMine ? null : frameTool.cameraMarkOf(ref)?.variant;
    if (isMine ? !ref.tintable && !ref.color : !canTint(variant) || isAnotherCameras(node, variant)) return null;
    const isChosen = node.element ? changedOf(id).includes("logoColor") : !!node.tint?.own;
    return { chosen: isChosen ? ref.color : null, color: ref.color ?? variant?.color ?? DARK, keepsOwn: !!variant?.colorLocked };
  }

  async function choose(id, color) {
    const node = shownOf(id);
    if (!node) return;
    const fields = tintOf(node, color);
    const write = (patch) => onPatchCoalesced(id, patch, `${id}|tint`);
    const ref = logoRefOfPicture({ source: node.source, tint: fields.tint });
    if (node.element || (node.side === "board" && !isPersonalLogoRef(ref))) {
      write(fields);
      return;
    }
    const turn = {};
    latestRef.current.set(id, turn);
    const image = isPersonalLogoRef(ref) ? (await ensurePersonalLogos([ref])).get(personalLogoKey(ref)) : await frameTool.brandLogoFor(ref);
    if (!image || latestRef.current.get(id) !== turn) return;
    stickerImageCache.set(image.src, image);
    write((_shown, blobs) => ({ ...fields, pixels: pictureRef(image.src, blobs), natural: { w: image.naturalWidth, h: image.naturalHeight } }));
  }

  return { colorOf, choose };
}

function tintOf({ element, tint }, color) {
  if (element) return { tint: color ? { color, own: true } : undefined };
  const auto = tint?.own ? tint.auto : tint?.color;
  if (color) return { tint: { color, own: true, ...(auto ? { auto } : null) } };
  // One that was a template's in a colour of its own has none to go back to: the app's then.
  return auto ? { tint: { color: auto } } : { tint: undefined, autoColor: undefined };
}

// On the photo a logo stays the one it was put there as, also from another camera's photo.
const isAnotherCameras = ({ side, natural }, { aspect }) => (
  side === "photo" && natural?.h > 0 && aspect > 0 && Math.abs(natural.w / natural.h / aspect - 1) > 0.02
);
