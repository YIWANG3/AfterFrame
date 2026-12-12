// The whole photo as the crop tool, the sticker tool, the AI tools and the window without a
// frame show it (R4's 丙 2): turned and mirrored, graded, and nothing else. A document of its
// own, whose `view` plan (renderPlan.js) says how large that is and what tells one such
// picture from another; the crop, the angle, the zoom and the pan are the view's (CSS), and
// the stage draws the turned picture it has (drawView.drawPhotoBacking), not this plan.
//
// Drawn through its plan on the preview (image.source.matrix · toS1, drawView.paintPhoto)
// it is transformedPreview: the matrix is the whole-number D4 of the turn and the mirror.

import { createArtboard, createDoc, createImageLayer } from "../../../../shared/editDocument.mjs";
import { boardOf, photoOf } from "./commands";
import { resolveArtboard } from "./layout";

// The last few: the stage asks on every render, and a turn back finds its own again.
const KEPT = 4;
const kept = new Map();

/**
 * The photo of `doc` turned and mirrored as it is, uncut and upright (the whole crop, no
 * angle, nothing out past it), with its adjustments; on an artboard that hugs it, without
 * margins, a ratio, a camera or anything on it. Laid out as it is: there is nothing to
 * measure. The same object for the same turn, mirror, adjustments and source (its file and
 * shape: the document it returns holds it, and every editor document's source is "s1").
 * @param {object} doc  the edit's
 * @returns {{ doc, layout, key }}
 */
export function photoViewOf(doc) {
  const photo = photoOf(doc);
  const { sid } = photo.source;
  const source = doc.sources[sid];
  const { orient } = photo.geometry;
  const board = boardOf(doc);
  const key = JSON.stringify([
    board.id, board.name ?? null, photo.id, photo.name ?? null, photo.source, source ?? null,
    orient.q, !!orient.flop, photo.adjustments, photo.process ?? null,
  ]);
  const known = kept.get(key);
  if (known) {
    kept.delete(key);
    kept.set(key, known);
    return known;
  }
  const view = createDoc({
    sources: { [sid]: source },
    artboards: [createArtboard({
      id: board.id,
      name: board.name ?? null,
      driver: photo.id,
      size: { mode: "hug", target: photo.id },
      children: [createImageLayer({
        id: photo.id,
        name: photo.name ?? null,
        source: photo.source,
        geometry: { orient: { q: orient.q, flop: !!orient.flop } },
        process: photo.process,
        adjustments: photo.adjustments,
      })],
    })],
  });
  const made = { doc: view, layout: resolveArtboard(view, {}), key };
  kept.set(key, made);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value);
  return made;
}
