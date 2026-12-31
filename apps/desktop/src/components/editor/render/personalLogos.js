// The user's own logos (Settings › Watermark › My logos) on the renderer side.
// The main process stores each as a PNG it made at import (electron/
// personalLogos.js: an SVG is rasterized there), so only pixels arrive here. A
// one-colour logo on a transparent background is recoloured the way
// prepareLogo tints a brand mark: its silhouette filled with the colour.
//
// A layer refers to one as logoRef { source: "personal", id, color } and holds
// the tinted pixels as a data: URL, like a brand logo; a template keeps only
// the ref. A ref whose logo is gone (deleted, or a template imported from
// another machine: settings export does not carry logo files) resolves to
// nothing and the layer is left out. One whose file cannot be read is an error.

import api from "../../../api";
import { localFileUrl } from "../../../utils/format";
import { loadImage } from "../../../utils/loadImage";
import { IN_MEMORY, fillDrawn } from "./canvasHelpers";

export const isPersonalLogoRef = (ref) => ref?.source === "personal";

let listPromise = null;
const imageCache = new Map(); // key → Promise<HTMLImageElement|null>, rejected where it cannot be read

/** The logo list, read once; `fresh` after an import, a rename or a delete. */
export function loadPersonalLogos({ fresh = false } = {}) {
  if (fresh || !listPromise) {
    listPromise = Promise.resolve(api.listPersonalLogos?.())
      .then((res) => (Array.isArray(res?.logos) ? res.logos : []))
      .catch(() => []);
  }
  return listPromise;
}

const listeners = new Set();
/** Called whenever the list changes (an import, a rename, a delete); returns
 *  the unsubscribe. */
export function subscribePersonalLogos(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Forget cached logos and pixels (the list changed), and tell the views. */
export function invalidatePersonalLogos() {
  listPromise = null;
  imageCache.clear();
  for (const listener of listeners) listener();
}

export const personalLogoKey = (ref) => `personal:${ref.id}:${ref.color || "orig"}`;

/** A logo, tinted to `color` when it can be, as an Image backed by a data: URL. */
export async function preparePersonalLogo(logo, color) {
  const base = await loadImage(localFileUrl(logo.path), `could not load logo ${logo.path}`);
  const canvas = document.createElement("canvas");
  canvas.width = base.naturalWidth;
  canvas.height = base.naturalHeight;
  const ctx = canvas.getContext("2d", IN_MEMORY);
  ctx.drawImage(base, 0, 0);
  if (color && logo.tintable) fillDrawn(ctx, canvas.width, canvas.height, color);
  return loadImage(canvas.toDataURL("image/png"), `could not draw logo ${logo.path}`);
}

/** The image of a personal logoRef; null where the user has that logo no more. Throws where it
 *  cannot be read. */
export async function personalLogoImage(ref) {
  const logos = await loadPersonalLogos();
  const key = personalLogoKey(ref);
  if (!imageCache.has(key)) {
    const logo = logos.find((l) => l.id === ref.id);
    imageCache.set(key, logo ? preparePersonalLogo(logo, ref.color) : Promise.resolve(null));
  }
  return imageCache.get(key);
}

/** The images for every personal logoRef given, keyed by personalLogoKey;
 *  refs whose logo no longer exists, or cannot be read, are simply absent. */
export async function ensurePersonalLogos(refs) {
  const wanted = (refs || []).filter(isPersonalLogoRef);
  const out = new Map();
  for (const ref of wanted) {
    const img = await personalLogoImage(ref).catch(() => null);
    if (img) out.set(personalLogoKey(ref), img);
  }
  return out;
}
