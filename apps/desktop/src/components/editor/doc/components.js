// A document's own copies of the templates it uses (docs/edit-document.md, 3.9
// and 7.1): what it was framed with is drawn the same after the app's table
// changes or the user deletes their template.

import { BUILTIN_FRAME_FORMAT, USER_FRAME_FORMAT, deepFreeze } from "../../../../shared/editDocument.mjs";
import { FRAME_TEMPLATES } from "../frameTemplates";
import { isUserTemplate } from "../frameUserTemplates";

/** A template's key in `doc.components`. A user template's id says it is one
 *  ("user:…"). */
export function componentId(tpl) {
  return `${isUserTemplate(tpl) ? "" : "builtin:"}${tpl.id}@${tpl.version}`;
}

/**
 * The built-in template of this one's id, as the table has it: one that was
 * prepared for a photo (withMockupFor, withFrameOptions) may lack elements, or
 * have the user's margins.
 */
export function componentFromBuiltin({ id }) {
  const tpl = FRAME_TEMPLATES.find((item) => item.id === id);
  if (!tpl) throw new RangeError(`No such template: ${id}`);
  return snapshot(tpl, "builtin", BUILTIN_FRAME_FORMAT);
}

export function componentFromUserTemplate(tpl) {
  return snapshot(tpl, "user", USER_FRAME_FORMAT);
}

/** The template a component was made from; a copy, to do with as one likes. */
export function templateOfComponent({ def }) {
  return copyOf(def);
}

// Frozen: a document is copied by reference from one step of the history to the
// next, so one that wrote in it would change them all.
function snapshot(tpl, origin, format) {
  const { id, version, name } = tpl;
  return deepFreeze({ id, version, name, origin, format, def: copyOf(tpl) });
}

// As it is saved: a document is JSON.
function copyOf(tpl) {
  return JSON.parse(JSON.stringify(tpl));
}
