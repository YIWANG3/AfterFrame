// What a row of the layers panel is called (docs/edit-document.md, 3.4 and 8.2): its
// name where it has one, else what it shows, else what kind of thing it is. `t` is the
// editor's translation; without one, the words are today's English.

import { isShape } from "../../../../shared/editDocument.mjs";
import { mockupById } from "../mockups";

const ENGLISH = {
  "layers.names.empty": "Empty",
  "layers.names.image": "Image",
  "layers.names.logo": "Logo",
  "layers.names.overlay": "Overlay",
  "layers.names.layer": "Layer",
  "layers.names.frame": "Frame",
  "layers.names.group": "Group",
  "layers.artboard": "Artboard",
  "layers.photo": "Photo",
  "shape.rect": "Rectangle",
  "shape.ellipse": "Ellipse",
  "shape.triangle": "Triangle",
  "shape.polygon": "Polygon",
  "shape.star": "Star",
  "shape.line": "Line",
  "shape.arrow": "Arrow",
};

/** The English of these keys, as `t` gives them; else the default asked for, as `t` does. */
export const englishLabels = (key, options) => ENGLISH[key] ?? options?.defaultValue ?? key;

// A name that says something: not null, not only spaces.
const nameOf = ({ name }) => (typeof name === "string" && name.trim() ? name.trim() : null);

// The first line of what a text says.
const firstLine = (text) => (typeof text === "string" ? text.trim().split("\n")[0].trim() : "");

/** Whether an image node is a logo: a brand's or one of the user's own. */
export const isLogo = ({ source }) => source?.kind === "brand-logo" || source?.kind === "personal-logo";

/** A node's, attached to the photo or on the artboard, or an element's of a template
 *  (`text` the words it is laid out with, where they are not its own). */
export function nodeLabel(node, t = englishLabels, text = node.text) {
  const name = nameOf(node);
  if (name) return name;
  if (node.type === "text") return firstLine(text) || t("layers.names.empty");
  if (node.type === "image") return t(isLogo(node) ? "layers.names.logo" : "layers.names.image");
  if (node.type === "shape") return t(isShape(node) ? `shape.${node.shape}` : "layers.names.overlay");
  if (node.type === "group") return t("layers.names.group");
  return t("layers.names.layer");
}

// What a group, or a layer going over to the photo or off it, can't be made of that has words
// of its own. The others (nothing for it to do, a frame not laid out yet) are only greyed.
const REASONS = ["main", "instance", "element", "wash", "noPicture", "camera", "deep"];

/** Why something can't be done to layers, as the title of what is greyed says it; undefined
 *  where there is nothing to say. */
export const reasonLabel = (reason, t = englishLabels) => (REASONS.includes(reason) ? t(`layers.menu.reason.${reason}`) : undefined);

/** The photo's. */
export const photoLabel = (photo, t = englishLabels) => nameOf(photo) ?? t("layers.photo");

/** The artboard's: what it is, whatever the file is called. */
export const artboardLabel = (t = englishLabels) => t("layers.artboard");

/** A built-in template's name, in the editor's language (border.templateNames); the one
 *  it has where there is none for it. */
export const builtinTemplateName = ({ id, name }, t = englishLabels) => t(`border.templateNames.${id}`, { defaultValue: name });

/** The name of a document's template (doc/components.js): a built-in's in the editor's
 *  language, a user's as they named it. */
export function templateName(component, t = englishLabels) {
  if (!component) return null;
  return component.origin === "builtin" ? builtinTemplateName(component, t) : component.name ?? null;
}

/** A template's instance: "Frame · its template", and the camera it plays back on. */
export function instanceLabel(instance, { template = null, camera = null } = {}, t = englishLabels) {
  const name = nameOf(instance);
  if (name) return name;
  const model = camera ? mockupById(camera)?.name ?? null : null;
  return [t("layers.names.frame"), template, model].filter(Boolean).join(" · ");
}
