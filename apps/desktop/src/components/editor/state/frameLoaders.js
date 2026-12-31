// What a document's frame is drawn with, loaded: the kinds layout.needsResources names.
// The editor's (useFrameResources) and apply_frame's (frameEnv) are loaded alike.

import { loadMockupImage } from "../mockups";
import { prepareLogoNeed } from "../render/brandLogos";
import { loadLayerFonts } from "../render/drawLayers";
import { isPersonalLogoRef, personalLogoImage, preparePersonalLogo } from "../render/personalLogos";
import { createStickerPictures } from "../render/stickerPictures";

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

async function stickerPicture(source, blobs, pictures) {
  const path = source.kind === "blob" ? blobs?.get(source.sha1) : source.path;
  return path ? pictures.ready(path) : null;
}

// One of the user's logos; where they have it no more (deleted, or another computer), or it
// cannot be read, the picture a recipe kept of it. Null where they have it no more and none was
// kept; throws where what there is of it cannot be read.
async function personalLogo(need) {
  const hasKept = !!need.asset?.path;
  const own = await personalLogoImage(need).catch((error) => {
    if (!hasKept) throw error;
    return null;
  });
  return own || !hasKept ? own : preparePersonalLogo({ path: need.asset.path, tintable: need.tintable }, need.color);
}

/**
 * The loaders of createFrameResources, one for each of RESOURCE_KINDS. A logo that should be
 * there and cannot be read or drawn is an error, and null is one there is none of.
 * @param {object} options
 *   logos() → Promise of loadLogoRegistry()'s: the registry a camera's logo is drawn of
 *   blobs() → the document's blob store, for a picture that is in it
 *   pictures: the edit's stickers' (createStickerPictures), by default some of their own
 */
export function frameLoaders({ logos, blobs = () => null, pictures = createStickerPictures() }) {
  return {
    logos: (need) => (isPersonalLogoRef(need)
      ? personalLogo(need)
      : logos().then((lg) => prepareLogoNeed(need, lg.svgs))),
    fonts: fontsOf,
    stickers: (source) => stickerPicture(source, blobs(), pictures),
    mockups: (id) => loadMockupImage(id),
  };
}
