// What a node takes from a photo: the words its EXIF gives a text, and its
// camera's logo. `env` is what the layout is given (layout.js).

import { BIND_EXIF_FIELDS } from "../../../../shared/editDocument.mjs";
import { collectLogoNeeds } from "../render/frameRender";
import { textForFont } from "../render/frameGlyphs";
import { brandIdForExif } from "../render/frameLogos";
import { isPersonalLogoRef } from "../render/personalLogos";
import { logoElementOf, resolveSource } from "../frameUserTemplates";

const NO_REGISTRY = { byId: new Map(), match: {} };
// Logos are asked for at the size they have on the editor's preview.
const LOGO_GEOMETRY = { outH: 2200 };

export const exifOf = (env, sid) => env.exif?.[sid] ?? {};
export const profileOf = (env) => env.profile ?? {};

/** The EXIF fields of a binding or a template's row that there are. The rest is in
 *  documents this app only shows (normalizeDoc's "unknown-token"). */
export const exifFields = (fields) => (Array.isArray(fields) ? fields.filter((field) => BIND_EXIF_FIELDS.includes(field)) : []);

/** What a binding says on a photo; nothing it has a value for is "". */
export function boundWords(bind, env, sid) {
  const source = bind?.exif ? { ...bind, exif: { ...bind.exif, fields: exifFields(bind.exif.fields) } } : bind;
  return resolveSource(source, exifOf(env, sid), profileOf(env));
}

/** A text attached to the photo and bound to its data, with the words `texts` (a layout's,
 *  boardLayout.js layoutOf) has for it: those it is laid out with, which the tools, the
 *  stage and the file read alike, not those it last stored (review N43). Any other node as
 *  it is. */
export function withLaidOutWords(node, texts) {
  const text = node.type === "text" && node.bind ? texts?.[node.id] : undefined;
  return text === undefined || text === node.text ? node : { ...node, text };
}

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

/**
 * Whether a camera's logo was not found (logoNeed's null) as the list they are looked up in could
 * not be read. Not of a photo that doesn't say its camera, nor where that has one of the user's:
 * it is found without the list, and a template's second logo is left out for it.
 */
export function isLogoUnread(env, sid) {
  const exif = exifOf(env, sid);
  return !!env.areLogosUnread && !!exif.make && !env.registry.byId.has(brandIdForExif(exif, env.registry));
}

/** An image's natural size { w, h }, or null when it has not said. */
export function naturalSize(image) {
  return image?.naturalWidth > 0 && image?.naturalHeight > 0 ? { w: image.naturalWidth, h: image.naturalHeight } : null;
}
