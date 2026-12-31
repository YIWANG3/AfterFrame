// The logo registry as frames use it: the built-in brand marks with the
// user's choices folded in (watermarkProfile.brandLogos → one of my logos,
// frameLogos.withBrandLogos). The editor's frames and the agent's
// apply_frame both load it here, so a choice shows the same everywhere.

import api from "../../../api";
import { loadCameraNameTables } from "./cameraNames";
import { buildLogoRegistry, cameraNamer, labelExif, prepareLogo, withBrandLogos } from "./frameLogos";
import { loadPersonalLogos, personalLogoImage, subscribePersonalLogos } from "./personalLogos";

/**
 * @returns {Promise<{ base: object, registry: object, svgs: object, isUnread: boolean, brandLogos: object, cameraNames: object, namer: object, personal: Array }>}
 *   base: the built-in brands only; registry: with the user's choices;
 *   isUnread: the list of the built-in brands could not be read, or has none in it;
 *   cameraNames: the user's names for models and unknown brands;
 *   namer: frameLogos.cameraNamer over those names and the name tables
 */
export async function loadLogoRegistry() {
  const [res, profile, personal, tables] = await Promise.all([
    api.getFrameLogos(),
    api.getWatermarkProfile?.().catch(() => null),
    loadPersonalLogos(),
    loadCameraNameTables(),
  ]);
  const base = res ? buildLogoRegistry(res.manifest) : { byId: new Map(), match: {} };
  const brandLogos = profile?.brandLogos || {};
  const cameraNames = profile?.cameraNames || {};
  const namer = cameraNamer(base, cameraNames, tables);
  return {
    base, registry: withBrandLogos(base, brandLogos, personal, namer), svgs: res?.svgs || {}, isUnread: !!res && !base.byId.size,
    brandLogos, cameraNames, namer, personal,
  };
}

/** EXIF with the camera's display name, for frame text. */
export function labelledExif(exif, logos) {
  return logos ? labelExif(exif, logos.base, logos.namer) : exif;
}

/** The image for one collectLogoNeeds() need: a built-in mark drawn from its
 *  SVG, or my logo tinted as the need asks. Null when the user has that logo no
 *  more. Throws where one that should be there cannot be read or drawn. */
export async function prepareLogoNeed(need, svgs) {
  if (need.personal) {
    return personalLogoImage({ source: "personal", id: need.personal, color: need.colorLocked ? null : need.color });
  }
  const svg = svgs?.[need.file];
  if (!svg) throw new Error(`could not read the logo ${need.file}`);
  return prepareLogo(svg, {
    color: need.color,
    colorLocked: need.colorLocked,
    tintableColors: need.tintableColors,
    heightPx: need.heightPx,
  });
}

const listeners = new Set();

/** Give a brand one of my logos, or (logoId null) its own back, and tell
 *  whoever shows frames. */
export async function setBrandLogo(brandKey, logoId) {
  const profile = await api.setBrandLogo(brandKey, logoId || null);
  for (const listener of listeners) listener();
  return profile;
}

/** Name a model or an unknown brand (empty: back to EXIF), and tell. */
export async function setCameraName(key, name) {
  const profile = await api.setCameraName(key, name || null);
  for (const listener of listeners) listener();
  return profile;
}

/** Called when a brand's logo choice changes, or my logos do (a logo a brand
 *  uses may have been deleted); returns the unsubscribe. */
export function subscribeBrandLogos(listener) {
  listeners.add(listener);
  const unsubscribePersonal = subscribePersonalLogos(listener);
  return () => {
    listeners.delete(listener);
    unsubscribePersonal();
  };
}
