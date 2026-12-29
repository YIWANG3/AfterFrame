// The open layers and who a key belongs to: the pure half of ui/layers.js
// (docs/focus-design.md 7.5 A), no React and no DOM, so it is unit-tested.
//
// A layer is { parent, options }: `parent` is the layer it was opened inside
// (the React tree's, through portals too), `options` what it does with keys:
//
//   kind              "modal" (blocks the app: keys aimed outside it stop
//                     short of the views below), "popover" (a menu, a
//                     picker; closes on a click outside), "surface" (the
//                     lightbox, the editor, the collage)
//   name              lets a caller tell one layer from another ("lightbox")
//   onEscape          what Escape does; without it the layer lets Escape
//                     through to the one below
//   escapeFromFields  false: Escape typed in a text field is not the layer's
//                     (the editor and the lightbox leave it to the field)
//   onZoom(direction) View ▸ Zoom In (1), Zoom Out (-1) and Actual Size (0),
//                     asked of the topmost layer alone (App.jsx, zoomPictures)
//   contains(target)  whether a DOM node is inside it (a modal's root, a
//                     popover's panel and its button)
//   isOwn             a card that is a part of the view it was opened in (the editor's
//                     versions): the keys are the card's, but what goes on in the view by
//                     itself goes on under it
//   z                 its z-index (ui/zIndex.js): where it paints

// Bottom to top as they paint. Layers that don't share an outermost layer
// stack by that outermost layer's z: Settings opened over a confirm paints
// under it, and so is under it here too, whichever opened first. Within one
// outermost layer (Settings and the dialog it opened) they stack in the
// order they opened. A layer that opens in the same commit as one inside it
// registers after it (React runs a child's effects first), so it goes in
// under its innermost descendant.
export function insertLayer(list, layer) {
  const z = rootZ(layer);
  const at = list.findIndex((other) => isInside(other, layer) || rootZ(other) > z);
  if (at < 0) list.push(layer);
  else list.splice(at, 0, layer);
  return list;
}

// The z of the outermost layer `layer` is inside; one without a z paints over
// everything.
function rootZ(layer) {
  let root = layer;
  while (root.parent) root = root.parent;
  return root.options?.z ?? Infinity;
}

export function removeLayer(list, layer) {
  const at = list.indexOf(layer);
  if (at >= 0) list.splice(at, 1);
  return list;
}

function isInside(layer, ancestor) {
  for (let parent = layer.parent; parent; parent = parent.parent) {
    if (parent === ancestor) return true;
  }
  return false;
}

// The layer that owns the keyboard: the topmost one, or null when none is
// open (the library's views have it).
export function keyOwner(list) {
  return list.at(-1) ?? null;
}

// Whether `layer` is open and nothing is over it but cards of its own.
export function isWorking(list, layer) {
  const at = list.indexOf(layer);
  return at >= 0 && list.slice(at + 1).every(({ options }) => options?.isOwn);
}

// The layer an Escape closes: the topmost one that takes Escape. Typed in a
// text field, and that layer leaves fields alone: nobody's.
export function escapeTarget(list, inField) {
  for (let i = list.length - 1; i >= 0; i--) {
    const options = list[i].options;
    if (!options?.onEscape) continue;
    if (inField && options.escapeFromFields === false) return null;
    return list[i];
  }
  return null;
}

// The topmost modal and every layer opened over it: a key aimed at a node
// none of them contains is aimed behind the modal. Null with no modal open.
export function modalScope(list) {
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].options?.kind === "modal") return list.slice(i);
  }
  return null;
}
