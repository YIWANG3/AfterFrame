// Where everything on the artboard of one photo's documents is: the layouts, kept while the
// documents are edited. Nothing is laid out for a change that moves nothing on the artboard.

import { makeFrames } from "../../../../shared/editGeometry.mjs";
import { offBoardIds } from "./boardLayers";
import { boardOf, photoOf, sameItems, setBoardChildren } from "./commands";
import { withColors } from "./frameColors";
import { boundSidOf, boundTextOf, resolveArtboard } from "./layout";
import { leavesOf } from "./nodeTree";

/** As many as a gesture goes back and forth between: the live document, the head, and the
 *  live one with the head's own of something. */
export const KEPT = 8;
// As many sets of a bound text's words as are kept: a gesture goes between a few.
const KEPT_WORDS = 16;

/** What is on the artboard laid out, with the colours the app gives it. */
export const layOutColoured = (doc, env) => withColors(doc, resolveArtboard(doc, env), env);

/** That, but without what is attached to the photo: it is at its points of the photo
 *  wherever that is, and dragging it is no reason to lay anything out. */
export const layOutBoard = (doc, env) => layOutColoured(withoutAttached(doc), env);

function withoutAttached(doc) {
  const photo = photoOf(doc);
  return setBoardChildren(doc, boardOf(doc).children.map((node) => (node === photo ? { ...photo, children: [] } : node)));
}

const isBoundText = (node) => node.type === "text" && !!node.bind;

/** The words a text attached to `photo` and bound to a photo's data is laid out with
 *  (layout.js boundTextOf, as the whole layout has them); undefined for any other node.
 *  `sids`: the layout's, of a photo it is bound to that is not this one. */
export function attachedWordsOf(node, photo, sids, env) {
  if (!isBoundText(node)) return undefined;
  return boundTextOf(node, boundSidOf(node.bind.from, photo.id, { ...sids, [photo.id]: photo.source.sid }), env);
}

/**
 * The layouts of one photo's documents.
 * @param {object} options
 *   s1: the photo's size { w, h }, or its shape
 *   blobs: createBlobStore()
 *   env: () => resolveArtboard's, as it is now. Its data (exif, profile, label, renditions)
 *     is another object when it is otherwise
 *   layOut: (doc, env) => resolveArtboard's, or with more to it (`colors`)
 */
export function createBoardLayout({ s1, blobs, env, layOut = layOutColoured }) {
  // All it depends on, each by identity: a command leaves what it does not change, and
  // env's data is given anew when it is another. `version` stands for the rest of env: how
  // wide a text is, and what the pictures and logos are. With nothing beside the photo none of
  // it is asked, and a font that loaded, there the version of the page's (useEditDocument's
  // envOf), is no other layout.
  function partsOf(doc) {
    const { version, exif, profile, label, renditions } = env();
    const { size, fill, children, export: output, driver } = boardOf(doc);
    const photo = photoOf(doc);
    return [
      children.length > 1 ? version : null, exif, profile, label, renditions, doc.sources, doc.components, size, fill, output, driver,
      photo.source, photo.geometry, photo.style, photo.visible, ...children.filter((node) => node !== photo),
    ];
  }

  let laidOut = []; // [{ parts, layout }], the last few, the newest first
  const byDoc = new WeakMap(); // doc → { parts, layout }

  // The words of the texts attached to the photo that are bound to its data, as the whole
  // layout has them (layout.js boundTextOf), in `texts`: the tools, the stage and the file
  // read them there (bindings.withLaidOutWords), not the words last stored (review
  // N43). Those words, { [id]: words }, are the same object for as long as they are the
  // same words, whatever else is laid out anew (KEPT_WORDS sets of them), and a layout with
  // them the same object for as long as it and they are: transition.js reads them so
  // (attachedWords), one cache for both.
  const wordSets = new Map(); // their words, said as one string → { [id]: words }
  const worded = new WeakMap(); // layout → WeakMap(their words → the layout with them)
  const wordsIn = new WeakMap(); // a layout with them → their words
  function withAttachedWords(doc, layout) {
    const photo = photoOf(doc);
    const now = env();
    const texts = {};
    let key = "";
    for (const node of leavesOf(photo.children)) {
      const words = attachedWordsOf(node, photo, layout.sids, now);
      if (words === undefined) continue;
      texts[node.id] = words;
      key += `${node.id}\u0000${words}\u0001`;
    }
    if (!key) return layout;
    if (!wordSets.has(key)) {
      if (wordSets.size >= KEPT_WORDS) wordSets.delete(wordSets.keys().next().value);
      wordSets.set(key, texts);
    }
    const words = wordSets.get(key);
    if (!worded.has(layout)) worded.set(layout, new WeakMap());
    const made = worded.get(layout);
    if (!made.has(words)) {
      const withWords = { ...layout, texts: { ...layout.texts, ...words } };
      made.set(words, withWords);
      wordsIn.set(withWords, words);
    }
    return made.get(words);
  }

  /** Where everything on the artboard is, without what is attached to the photo but the
   *  words of its texts bound to the photo's data (withAttachedWords). The same object for
   *  as long as nothing of it is another. */
  function layoutOf(doc) {
    const parts = partsOf(doc);
    const isKnown = (item) => !!item && sameItems(item.parts, parts) === item.parts;
    const known = byDoc.get(doc);
    // One known by its document is the newest again: the next document, which shares its
    // parts, is laid out as it is (a command right after a read).
    const hit = (isKnown(known) ? known : laidOut.find(isKnown)) ?? { parts, layout: layOut(withoutAttached(doc), env()) };
    if (laidOut[0] !== hit) laidOut = [hit, ...laidOut.filter((item) => item !== hit)].slice(0, KEPT);
    byDoc.set(doc, hit);
    return withAttachedWords(doc, hit.layout);
  }

  /** The words the texts attached to the photo and bound to its data are laid out with,
   *  { [id]: words }, or null where there are none: the same object for the same words
   *  (withAttachedWords). Nothing is laid out for a photo with none bound. */
  const attachedWords = (doc) => (leavesOf(photoOf(doc).children).some(isBoundText) ? wordsIn.get(layoutOf(doc)) ?? null : null);

  /** What is asked of a document to put something on it, or to move it there: the photo's
   *  frames, a layout, `layoutOf(doc)` by default, and of the env how wide a text is and what
   *  shape a picture has. A sticker resized or put down, and where it goes, is by the shape the
   *  layout has it in, which it is drawn in (pictureShapeOf). */
  const contextOf = (doc, layout = layoutOf(doc)) => ({
    frames: makeFrames(photoOf(doc).geometry, { s1 }), layout, measure: env().measure, blobs, pictureSize: env().pictureSize,
  });

  // By document, its layout, and the env's measure and version: a font or a logo that came is
  // another, and no other layout with the photo alone.
  const offBoardByDoc = new WeakMap();
  /** What of the user's is wholly off the artboard (offBoardIds): a save leaves it out, and
   *  Overwrite has nothing of it to write. */
  function offBoardOf(doc) {
    const layout = layoutOf(doc);
    const { measure, version } = env();
    const known = offBoardByDoc.get(doc);
    if (known?.measure === measure && known.version === version && known.layout === layout) return known.ids;
    const ids = offBoardIds(doc, contextOf(doc, layout));
    offBoardByDoc.set(doc, { measure, version, layout, ids });
    return ids;
  }

  return { s1, layoutOf, attachedWords, contextOf, offBoardOf };
}
