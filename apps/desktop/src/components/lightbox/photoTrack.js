// The lightbox's photos side by side, as pure functions. Each photo it has
// come to has a page, counted from the one it opened on: a step to any other
// photo is one page on or one back, however far along the list that photo is.
// A track is { id, index, page, photo, still, slots }, the slots being the
// photos still on their way out and the one shown, as { page, index, item }.
// `still`: it changes from one to the next in place, without sliding.

// More than this many pages behind a held arrow key, the oldest are let go.
export const REACH = 3;

const slotOf = (page, index, item) => ({ page, index, item });

export function startTrack({ item, index, photo }) {
  return { id: item.asset_id, index, page: 0, photo, still: true, stepped: false, slots: [slotOf(0, index, item)] };
}

// `photo`: a picture the strip can slide. `slide`: whether it may, just now.
export function stepTrack(track, { item, index, photo, slide }) {
  if (item.asset_id === track.id) {
    // The same photo, further along a list that has changed around it.
    const by = index - track.index;
    return {
      ...track, index, photo,
      slots: track.slots.map((slot) => (slot.page === track.page ? slotOf(slot.page, index, item) : { ...slot, index: slot.index + by })),
    };
  }
  const way = Math.sign(index - track.index);
  const page = track.page + way;
  return {
    id: item.asset_id, index, page, photo, stepped: true,
    // Nothing slides past a video or a track, nor when the photo shown has gone
    // from the list and the next one is in its place.
    still: !(slide && photo && track.photo && way),
    slots: [
      ...track.slots.filter((slot) => slot.page !== page && Math.abs(slot.page - page) <= REACH),
      slotOf(page, index, item),
    ],
  };
}

// The slots to draw: the track's, and the photos next to the one shown.
export function drawnSlots(track, items) {
  const slots = [...track.slots];
  for (const way of [-1, 1]) {
    const item = items[track.index + way];
    if (item && !slots.some((slot) => slot.page === track.page + way)) {
      slots.push(slotOf(track.page + way, track.index + way, item));
    }
  }
  return slots.sort((a, b) => a.page - b.page);
}

// Whether what lies beside the photo shown is what a drag should bring in.
export const isSettled = (track) => track.slots.every((slot) => slot.index - track.index === slot.page - track.page);
export const settleTrack = (track) => ({ ...track, slots: track.slots.filter((slot) => slot.page === track.page) });

// Where along the list the strip is, at page `x`.
export function indexAt(track, x) {
  const at = (page) => track.slots.find((slot) => slot.page === page)?.index ?? track.index + page - track.page;
  const page = Math.floor(x);
  return at(page) + (at(page + 1) - at(page)) * (x - page);
}
