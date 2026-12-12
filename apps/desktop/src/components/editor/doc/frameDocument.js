// A photo's document with a template on it, as the editor's Frame panel makes it: the
// template put on first (applyTemplate), then apply_frame's options as the panel's own
// commands after it (frameOptionsToCommands), then laid out with the colours the app
// gives a frame, and planned. apply_frame's; the template thumbnails' (C9).

import { frameOptionsToCommands } from "../../../agent/frameOptions";
import { isUserTemplate } from "../frameUserTemplates";
import { planDocument } from "../render/renderPlan";
import { componentFromBuiltin, componentFromUserTemplate } from "./components";
import { withColors } from "./frameColors";
import { applyTemplate } from "./frameCommands";
import { resolveArtboard } from "./layout";

/** A template as a document has it: a built-in, or one the user saved. */
export const componentOfTemplate = (template) => (isUserTemplate(template) ? componentFromUserTemplate(template) : componentFromBuiltin(template));

/**
 * `base` with `template` put on and `options` given.
 * @param {object} options  options: apply_frame's (frameOptions.js); exif: the photo's, as a
 *   frame has it (labelledExif's), for the camera a template asks for
 */
export function framedDocument(base, template, { options = {}, exif } = {}) {
  return frameOptionsToCommands(applyTemplate(base, componentOfTemplate(template), { exif }), options, { exif });
}

/**
 * @param {object} args
 *   base: the photo's document; template, options, exif: framedDocument's
 *   env: what it is laid out with, with what it is drawn with come (frameEnv.settle)
 *   target: planDocument's, e.g. { kind: "export" }; none, no plan
 *   sources: planDocument's env.sources
 * @returns {{ doc, layout, plan }}
 */
export function frameDocument({ base, template, options, exif, env, target = null, sources = {} }) {
  const doc = framedDocument(base, template, { options, exif });
  const layout = withColors(doc, resolveArtboard(doc, env), env);
  return { doc, layout, plan: target ? planDocument(doc, layout, target, { sources }) : null };
}
