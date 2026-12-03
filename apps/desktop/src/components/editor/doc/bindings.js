// What a node takes from a photo: the words its EXIF gives a text, and its
// camera's logo. `env` is what the layout is given (layout.js).

import { collectLogoNeeds } from "../render/frameRender";
import { textForFont } from "../render/frameGlyphs";
import { isPersonalLogoRef } from "../render/personalLogos";
import { logoElementOf, resolveSource } from "../frameUserTemplates";

const NO_REGISTRY = { byId: new Map(), match: {} };
// Logos are asked for at the size they have on the editor's preview.
const LOGO_GEOMETRY = { outH: 2200 };

export const exifOf = (env, sid) => env.exif?.[sid] ?? {};
export const profileOf = (env) => env.profile ?? {};

/** What a binding says on a photo; nothing it has a value for is "". */
export const boundWords = (bind, env, sid) => resolveSource(bind, exifOf(env, sid), profileOf(env));

/** A photo's words in a font: a camera name's α where it has one (frameGlyphs). */
export const inFont = (text, family, env) => textForFont(text, family, env.hasGlyph);

/**
 * The logo a logoRef comes to on a photo, as `env.logoImage` takes it: one of my
 * logos is the ref itself, a camera's a need (frameRender.collectLogoNeeds), or
 * null when there is none for it. `style`: of the template's element.
 */
export function logoNeed(ref, env, sid, style) {
  if (!ref || isPersonalLogoRef(ref)) return ref;
  const element = logoElementOf(ref);
  const template = { elements: [style ? { ...element, style } : element] };
  return collectLogoNeeds(template, exifOf(env, sid), env.registry ?? NO_REGISTRY, LOGO_GEOMETRY, null)[0] ?? null;
}

export const logoImage = (need, env) => (need && env.logoImage?.(need)) || null;

/** An image's natural size { w, h }, or null when it has not said. */
export function naturalSize(image) {
  return image?.naturalWidth > 0 && image?.naturalHeight > 0 ? { w: image.naturalWidth, h: image.naturalHeight } : null;
}
