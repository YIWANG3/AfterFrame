import { useMemo, useState } from "react";
import { buildLightboxSources } from "../components/lightboxView";

// Capture the order, not the rows: the grid can fill in a preview, correct
// file presence or replace a rating while the show is running.
export function slideshowOrder(rows, selection, currentId) {
  const picked = selection.length > 1 ? new Set(selection) : null;
  const ids = [];
  let skipped = 0;
  for (const row of rows) {
    if (picked && !picked.has(row.asset_id)) continue;
    if (row.asset_type !== "image" && row.asset_type !== "raw") continue;
    // An offline original can still have a usable preview. Index rows
    // acquire their full set of sources as the filmstrip reaches them.
    if (!row.indexed && row.exists_on_disk === false && !buildLightboxSources(row).baseSources.length) {
      skipped++;
      continue;
    }
    ids.push(row.asset_id);
  }
  return { ids, first: !picked && ids.includes(currentId) ? currentId : ids[0], skipped };
}

export default function useSlideshow({ open, suspended, catalog, rows, itemById, currentId, select, onStart, onEmpty, onSkip }) {
  const [session, setSession] = useState(null);
  const ids = session?.ids;
  const items = useMemo(() => ids?.map((id) => itemById.get(id)).filter(Boolean), [ids, itemById]);
  const index = useMemo(() => items?.findIndex((item) => item.asset_id === currentId), [items, currentId]);

  function start(selection, from) {
    const order = slideshowOrder(rows, selection, from);
    if (!order.first) return onEmpty();
    if (order.skipped) onSkip();
    setSession({ catalog, ids: order.ids, state: "playing" });
    // Rating, editing and exporting must follow the one photo on screen.
    select(order.first);
    onStart();
  }

  if (!session) return { start };
  if (!open || session.catalog !== catalog || index < 0) {
    setSession(null);
    return { start };
  }

  const { state } = session;
  if (suspended && state === "playing") setSession({ ...session, state: "paused" });

  function goTo(next) {
    if (!items[next]) return;
    if (state === "ended") setSession({ ...session, state: "paused" });
    select(items[next].asset_id);
  }
  function pause() {
    if (state === "playing") setSession({ ...session, state: "paused" });
  }
  function toggle() {
    if (state === "playing") return pause();
    if (state === "ended") select(items[0].asset_id);
    setSession({ ...session, state: "playing" });
  }
  function advance(failed) {
    if (state !== "playing") return;
    const next = items[index + 1];
    if (!failed) {
      if (next) select(next.asset_id);
      else setSession({ ...session, state: "ended" });
      return;
    }
    // Retire failed sources even from replay. A sequence of unreadable
    // photos must eventually stop, including when the last one fails.
    if (items.length === 1) {
      setSession(null);
      onEmpty();
      return;
    }
    onSkip();
    setSession({ ...session, ids: ids.filter((id) => id !== currentId) });
    select((next || items[index - 1]).asset_id);
  }

  return { start, show: { items, index, state, goTo, toggle, pause, advance } };
}
