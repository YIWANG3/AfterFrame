// What a document's frame is drawn with, loaded: the kinds layout.needsResources names.
// The editor's (useFrameResources) and apply_frame's (frameEnv) are loaded alike.

import { loadMockupImage } from "../mockups";
import { prepareLogoNeed } from "../render/brandLogos";
import { decodeWithin } from "../render/canvasHelpers";
import { loadLayerFonts } from "../render/drawLayers";
import { ensurePersonalLogos, isPersonalLogoRef, personalLogoKey, preparePersonalLogo } from "../render/personalLogos";
import { STICKER_DEADLINE_MS, loadSticker } from "../render/stickerPictures";

/** How many of the page's fonts are loaded. */
export function loadedFonts() {
  const fonts = typeof document !== "undefined" ? document.fonts : null;
  let count = 0;
  fonts?.forEach?.((face) => { if (face.status === "loaded") count += 1; });
  return count;
}

// A text's fonts, true when one of them was not loaded before: what was measured in
// another font is to be measured again. Most are there already, and a letter typed is
// another text: that is no reason to measure everything again.
async function fontsOf(layer) {
  const before = loadedFonts();
  await loadLayerFonts([layer]);
  return loadedFonts() > before || null;
}

async function stickerPicture(source, blobs) {
  const path = source.kind === "blob" ? blobs?.get(source.sha1) : source.path;
  if (!path) return null;
  const image = loadSticker(path);
  return (await decodeWithin(image, "sticker", STICKER_DEADLINE_MS)) ? image : null;
}

// One of the user's logos; where they have it no more (deleted, or another computer), the
// picture a recipe kept of it.
async function personalLogo(need) {
  const own = (await ensurePersonalLogos([need])).get(personalLogoKey(need));
  if (own || !need.asset?.path) return own ?? null;
  return preparePersonalLogo({ path: need.asset.path, tintable: need.tintable }, need.color).catch(() => null);
}

/**
 * The loaders of createFrameResources, one for each of RESOURCE_KINDS.
 * @param {object} options
 *   logos() → Promise of loadLogoRegistry()'s: the registry a camera's logo is drawn of
 *   blobs() → the document's blob store, for a picture that is in it
 */
export function frameLoaders({ logos, blobs = () => null }) {
  return {
    logos: (need) => (isPersonalLogoRef(need)
      ? personalLogo(need)
      : logos().then((lg) => prepareLogoNeed(need, lg.svgs))),
    fonts: fontsOf,
    stickers: (source) => stickerPicture(source, blobs()),
    mockups: (id) => loadMockupImage(id),
  };
}
