// What a frame says of the photo, for the frame's panel (components/frame/FrameInfo.jsx): the
// texts and logos of the template that is on and those the user put on the artboard, and which
// of a template's were deleted. A text is told by what it is bound to in the photo's data (its
// token: the camera, the lens, the settings, the date, the author), also once its words were
// typed over.

import { BUILTIN_FRAME_FORMAT, USER_FRAME_FORMAT } from "../../../../shared/editDocument.mjs";
import { tokenSourceOf } from "../frameUserTemplates";
import { isLogo } from "../layers/layerLabels";
import { boardOf } from "./commands";
import { componentOf, frameOf, kindOfElement } from "./frameCommands";
import { logoRefOfPicture } from "./pictures";
import { seenNode } from "./seenNodes";

/** What "Photo info" can add, by token, as the sources a text is bound to. */
export const TOKEN_SOURCES = Object.freeze({
  camera_model: { content: "{camera_model}" },
  lens_model: { content: "{lens_model}" },
  exif: { exif: { fields: ["focal", "aperture", "shutter", "iso"], labeled: false } },
  date: { content: "{date}" },
  author: { content: "{author}" },
});

/** The token a binding is of, the first where it names several; null: none of those. */
export function tokenOf(bind) {
  if (bind?.exif) return "exif";
  const named = [...String(bind?.content ?? "").matchAll(/\{(\w+)\}/g)].map(([, name]) => name);
  return named.find((name) => Object.hasOwn(TOKEN_SOURCES, name)) ?? null;
}

// The one an element of the template is of as the template has it.
function tokenOfElement(component, key) {
  if (component?.format === BUILTIN_FRAME_FORMAT) {
    return tokenOf(tokenSourceOf((component.def.elements ?? []).find((el) => el?.key === key)));
  }
  if (component?.format === USER_FRAME_FORMAT) return tokenOf(component.def.layers?.[Number(key.slice(1))]?.tokenSource);
  return null;
}

/**
 * The texts and the logos of the frame, the template's first, in its order:
 * [{ id, kind: "text" | "logo", token, text, isMine, logoRef }], `isMine`: a logo of the user's
 * own, not a camera's, which has its `logoRef`. The other pictures and the washes are layers like any, with their own panels.
 */
export function frameInfoOf(doc, layout) {
  if (!layout) return [];
  const frame = frameOf(doc);
  const component = componentOf(doc, frame);
  const rowOf = (node, token) => {
    if (node.type === "text") return [{ id: node.id, kind: "text", token, text: node.text ?? "", isMine: false }];
    if (node.type === "image" && isLogo(node)) return [{ id: node.id, kind: "logo", token: null, text: "", isMine: node.source.kind === "personal-logo", logoRef: logoRefOfPicture(node) }];
    return [];
  };
  const board = boardOf(doc);
  return [
    ...(frame ? layout.resolved?.[frame.id] ?? [] : []).flatMap((part) => rowOf(part, tokenOfElement(component, part.element))),
    ...board.children.filter(({ id, type }) => id !== board.driver && (type === "text" || type === "image")).flatMap((node) => {
      const seen = seenNode(doc, node.id, layout);
      return seen ? rowOf(seen, tokenOf(node.bind)) : [];
    }),
  ];
}

/** The template's deleted elements (frameCommands.deletedElementsOf's), each with what it is:
 *  { key, label, token, isLogo }. */
export function withKinds(doc, removed) {
  const component = componentOf(doc);
  return removed.map((element) => ({
    ...element, token: tokenOfElement(component, element.key), isLogo: kindOfElement(component, element.key).source?.kind === "brand-logo",
  }));
}

/** The token a node of this id is of, the template's element or a text on the artboard. */
export function tokenOfNode(doc, id, node) {
  const frame = frameOf(doc);
  const prefix = frame && `${frame.id}/`;
  return prefix && id.startsWith(prefix) ? tokenOfElement(componentOf(doc, frame), id.slice(prefix.length)) : tokenOf(node?.bind);
}
