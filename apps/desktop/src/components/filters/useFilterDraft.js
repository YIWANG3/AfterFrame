// A filter's slider while it is being moved.
//
// Every value a slider passes used to be written into the filters, and the
// gallery was read and its options counted again for each: on 40,000 photos one
// drag of ISO left 224 such reads behind it, 80 s of them. Now what is moved is
// held here, for the panel alone to show, and is written once
//   - the move ends (`settle`, for SliderRow's onCommit),
//   - the panel closes, or the focus leaves the slider: with a key still down the
//     release goes elsewhere (`settle`, for Popover's onSettle),
//   - the panel is taken away (a shortcut or an agent opens another page), or
//   - nothing has moved for a moment, so that a drag that stops shows its photos.
// The last waits for the answer to what was written before (`isAnswered`), so
// reads don't pile up, but not for long: a slider can be moved by something that
// never says it ended (a screen reader).
//
// It is written into the filters as they are by then, which may not have been
// drawn yet: `onChange` is given what makes the next ones of them. So a change to
// other filters meanwhile is kept. When the panel's own `keys` are changed by
// someone else (Reset, another colour), or the gallery is taken elsewhere, what
// is held is dropped.
//
// `visit`: how many times the gallery was taken to a place; none where the
// filters are not the gallery's (the condition groups, the Folders page). No
// photos are read for those, and each value is written as it is passed. The
// gallery is told of each move, with its filters as they are, and tells where it
// is by then (useWorkspace's applyFilters). So a search by an image that was
// still out doesn't take it away from under the slider, what was moved at one
// place is not written at another, and what is moved after a change that is not
// drawn yet is the later choice.

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { setOrDelete } from "./filterValues";

export const PAUSE_MS = 180;
export const UNANSWERED_PAUSE_MS = 1000;

const withValues = (filters, values) => Object.entries(values)
  .reduce((next, [key, value]) => setOrDelete(next, key, value), filters);

export default function useFilterDraft({ filters, onChange, keys, visit, isAnswered = true }) {
  const own = (of) => JSON.stringify(keys.map((key) => of[key]));
  // What is moved stands on: once it is another, what is held is dropped.
  const groundOf = (of, at) => JSON.stringify([at, own(of)]);
  const ground = groundOf(filters, visit);
  const [draft, setDraft] = useState(null); // { values, ground, hasStopped }
  const held = draft?.ground === ground ? draft : null;
  if (draft && !held) setDraft(null);
  // As it is now, not as it was drawn: a number being dragged calls what it was
  // given when the button went down, and one that is left changes its value and
  // commits it at once.
  const now = useRef(null);
  now.current = { filters, visit, ground, held, onChange, isAnswered };
  const shownNow = () => {
    const last = now.current;
    return last.held ? withValues(last.filters, last.held.values) : last.filters;
  };

  // `valuesOf`: from the filters as the panel shows them, the values to hold.
  const hold = (valuesOf) => {
    const last = now.current;
    const next = withValues(shownNow(), valuesOf(shownNow()));
    if (own(next) === own(shownNow())) return; // moved on past its end
    // With what they belong to: a share is that of its colour.
    const values = Object.fromEntries(keys.map((key) => [key, next[key]]));
    if (last.visit === undefined) {
      write(next, (latest) => withValues(latest, values));
      return;
    }
    let isWritten = false;
    last.onChange((latest, at) => {
      if (groundOf(latest, at) === last.ground) return latest;
      // Changed elsewhere, which is about to be drawn and may take the panel away.
      // This is the later choice: it goes in at once.
      isWritten = true;
      const filtered = withValues(latest, values);
      Object.assign(last, { filters: filtered, visit: at, ground: groundOf(filtered, at), held: null });
      return filtered;
    });
    if (!isWritten) last.held = { values, ground: last.ground, hasStopped: false };
    setDraft(last.held);
  };
  // What is held goes: `next` was made from `shown`, which has it.
  const write = (next, change = next) => {
    const last = now.current;
    now.current = { ...last, filters: next, ground: groundOf(next, last.visit), held: null };
    setDraft(null);
    last.onChange(change);
  };
  const settle = () => {
    const last = now.current;
    if (!last.held) return;
    const { values, ground: stood } = last.held;
    const next = shownNow();
    if (own(next) !== own(last.filters)) {
      write(next, (latest, at) => (groundOf(latest, at) === stood ? withValues(latest, values) : latest));
      return;
    }
    last.held = null;
    setDraft(null);
  };

  // Written by itself, it is drawn before anything else can happen: a button
  // makes its filters of those it was drawn with.
  // `one`: what was held as its time began, which may have moved on meanwhile.
  const onStop = useEffectEvent((one) => {
    const last = now.current;
    if (last.held !== one) return;
    one.hasStopped = true;
    if (last.isAnswered) flushSync(settle);
  });
  const onLimit = useEffectEvent((one) => { if (now.current.held === one) flushSync(settle); });
  const onAnswer = useEffectEvent(() => { if (now.current.held?.hasStopped) settle(); });
  useEffect(() => {
    if (!held) return undefined;
    const stop = setTimeout(() => onStop(held), PAUSE_MS);
    const limit = setTimeout(() => onLimit(held), UNANSWERED_PAUSE_MS);
    return () => {
      clearTimeout(stop);
      clearTimeout(limit);
    };
  }, [held]);
  useLayoutEffect(() => { if (isAnswered) onAnswer(); }, [isAnswered]);

  const onGone = useEffectEvent(settle);
  useLayoutEffect(() => () => onGone(), []);

  return { shown: shownNow(), hold, settle, write };
}
