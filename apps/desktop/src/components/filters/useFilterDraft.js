// A filter's slider while it is being moved.
//
// Every value a slider passes used to be written into the filters, and the
// gallery was read and its options counted again for each: on 40,000 photos one
// drag of ISO left 224 such reads behind it, 80 s of them. Now what is moved is
// held here, for the panel alone to show, and is written once
//   - the move ends (`settle`, for SliderRow's onCommit),
//   - the panel closes (`settle`, for Popover's onClose), or
//   - nothing has moved for a moment, so that a drag that stops shows its photos.
// The last waits for the answer to what was written before (`isAnswered`), so
// reads don't pile up, but not for long: a slider can be moved by something that
// never says it ended (a screen reader).
//
// It is written into the filters as they are by then, which may not have been
// drawn yet: `onChange` is given what makes the next ones of them. So a change to
// other filters meanwhile is kept. When the panel's own `keys` are changed by
// someone else (Reset, another colour), or the bar goes on to another `place`,
// what is held is dropped.
//
// That something is being moved is said at once, with the filters as they are: a
// search by an image, or a photo being looked up, that is still out when the user
// turns to a filter no longer takes the gallery there.
//
// `place`: what the gallery shows, whatever it is narrowed by; none where the
// filters are not the gallery's (the condition groups, the Folders page).

import { useEffect, useEffectEvent, useRef, useState } from "react";
import api from "../../api";
import { setOrDelete } from "./filterValues";

export const PAUSE_MS = 180;
export const UNANSWERED_PAUSE_MS = 1000;

const asTheyAre = (latest) => latest;
const withValues = (filters, values) => Object.entries(values)
  .reduce((next, [key, value]) => setOrDelete(next, key, value), filters);

export default function useFilterDraft({ filters, onChange, keys, place, isAnswered = true }) {
  const own = (of) => JSON.stringify(keys.map((key) => of[key]));
  const ground = JSON.stringify([place, own(filters)]);
  const [draft, setDraft] = useState(null); // { values, ground }
  const held = draft?.ground === ground ? draft : null;
  if (draft && !held) setDraft(null);
  // As it is now, not as it was drawn: a number being dragged calls what it was
  // given when the button went down, and one that is left changes its value and
  // commits it at once.
  const now = useRef(null);
  now.current = { filters, place, ground, held, onChange };
  const shownNow = () => {
    const last = now.current;
    return last.held ? withValues(last.filters, last.held.values) : last.filters;
  };

  // `valuesOf`: from the filters as the panel shows them, the values to hold.
  const hold = (valuesOf) => {
    const last = now.current;
    const isFirst = !last.held;
    last.held = { values: valuesOf(shownNow()), ground: last.ground };
    setDraft(last.held);
    if (isFirst) last.onChange(asTheyAre);
  };
  const drop = () => {
    now.current.held = null;
    setDraft(null);
  };
  // What is held goes: `next` was made from `shown`, which has it.
  const write = (next, change = next) => {
    const last = now.current;
    now.current = { ...last, filters: next, ground: JSON.stringify([last.place, own(next)]), held: null };
    setDraft(null);
    last.onChange(change);
  };
  const settle = () => {
    const last = now.current;
    if (!last.held) return;
    const { values } = last.held;
    const before = own(last.filters);
    const next = shownNow();
    if (own(next) === before) drop();
    else write(next, (latest) => (own(latest) === before ? withValues(latest, values) : latest));
  };

  const onSettle = useEffectEvent(settle);
  // An agent shows the user a photo, and the gallery is emptied of its filters
  // for it. Dropped as the agent asks: the filters may have been empty before,
  // and the slider may be let go of before they are drawn so. Or it opens another
  // page, and the bar goes without having been left.
  const ofGallery = place !== undefined;
  useEffect(() => {
    if (!ofGallery) return undefined;
    const stops = [
      api.onAgentRevealAssets(drop),
      api.onAgentRender(({ kind }) => { if (kind === "open_view") onSettle(); }),
    ];
    return () => stops.forEach((stop) => stop?.());
  }, [ofGallery]);

  useEffect(() => {
    if (!held) return undefined;
    const timer = setTimeout(() => onSettle(), isAnswered ? PAUSE_MS : UNANSWERED_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [held, isAnswered]);

  return { shown: shownNow(), hold, settle, write };
}
