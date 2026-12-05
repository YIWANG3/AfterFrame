// What the tools change of the layers, by id, on the array there is when they do it.
// Never a whole array: one that was read before an edit made meanwhile would take that
// edit back, and one from before a turn would move every layer.
//
// `stored` is the array there is. A tool's numbers are those of the display basis (the
// output); `view` is the way there and back, { toDisplay, fromDisplay }, of the last
// render. What changes nothing gives `stored` itself.

const byId = (layers) => new Map(layers.map((layer) => [layer.id, layer]));

/**
 * Only the fields that are not as they are shown are written: converting one there and
 * back is off in the last bit, and the history compares layers exactly.
 * @param {object} patches  id → the fields, as they are displayed, or what gives them
 *   for the layer as it is stored. An undefined one is taken off the layer
 * @param {object[]|null} head  the layers of the history's current step. A field that is
 *   back to what is displayed of those is theirs again: there and back is no step
 */
export function patchLayers(stored, patches, view, head = null) {
  const fieldsById = new Map();
  for (const layer of stored) {
    if (!Object.hasOwn(patches, layer.id)) continue;
    const patch = patches[layer.id];
    fieldsById.set(layer.id, (typeof patch === "function" ? patch(layer) : patch) ?? {});
  }
  if (!fieldsById.size) return stored;

  const patched = (layers) => layers.filter(({ id }) => fieldsById.has(id));
  const shown = view.toDisplay(patched(stored));
  const converted = byId(view.fromDisplay(shown.map((layer) => ({ ...layer, ...fieldsById.get(layer.id) }))));
  const shownById = byId(shown);
  const headById = byId(patched(head ?? []));
  const headShown = byId(view.toDisplay([...headById.values()]));

  let edited = false;
  const next = stored.map((layer) => {
    const { id } = layer;
    const fields = Object.entries(fieldsById.get(id) ?? {}).filter(([key, value]) => value !== shownById.get(id)[key]);
    if (!fields.length) return layer;
    edited = true;
    const out = { ...layer };
    for (const [key, value] of fields) {
      if (value === undefined) delete out[key];
      else out[key] = value === headShown.get(id)?.[key] ? headById.get(id)[key] : converted.get(id)[key];
    }
    return out;
  });
  return edited ? next : stored;
}

/** Those of `ids` there are moved by `dx`, `dy`, fractions of what they are displayed in,
 *  from where each is by then: a move written twice before a render is two moves. A wash
 *  has no place of its own: it stays. */
export function moveLayers(stored, ids, { dx, dy }, view, head = null) {
  const moved = (layer) => {
    if (layer.type === "overlay") return {};
    const [shown] = view.toDisplay([layer]);
    return { x: shown.x + dx, y: shown.y + dy };
  };
  return patchLayers(stored, Object.fromEntries(ids.map((id) => [id, moved])), view, head);
}

/** New ones on top, as they are displayed.
 *  @param {{x, y}|null} at  where they go instead of where they say, as it is stored */
export function addLayers(stored, layers, view, at = null) {
  const added = view.fromDisplay(layers);
  return [...stored, ...(at ? added.map((layer) => ({ ...layer, ...at })) : added)];
}

export function removeLayers(stored, ids) {
  const gone = new Set(ids);
  const left = stored.filter(({ id }) => !gone.has(id));
  return left.length === stored.length ? stored : left;
}

/** In the order of `ids`, in the places those have. A layer that is not among them keeps
 *  its own; an id that is of none any more is passed over. */
export function orderLayers(stored, ids) {
  const layers = byId(stored);
  const left = ids.filter((id) => layers.has(id));
  const named = new Set(left);
  const next = stored.map((layer) => (named.has(layer.id) ? layers.get(left.shift()) : layer));
  return next.every((layer, i) => layer === stored[i]) ? stored : next;
}
