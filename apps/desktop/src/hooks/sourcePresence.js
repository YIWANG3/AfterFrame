// Whether each card's original is there, as the grid last asked
// (check-sources, services/sidecar/src/media_workspace/source_presence.py).
//
// Browse answers from the catalog alone, without touching the originals: on a
// NAS a stat a row made every page wait seconds and a refresh of everything
// scrolled through tens of seconds. The grid then asks about the cards in
// view, and the answers are kept here for a while, so scrolling back or a
// refresh doesn't ask again and a refreshed page keeps what was seen.

// A file that answered is asked again after a minute; one that didn't, sooner,
// so a drive plugged back in shows up without a manual refresh.
export const PRESENT_TTL_MS = 60_000;
export const ABSENT_TTL_MS = 10_000;

// How an answer reads on a card. "unknown" (no answer in time) changes nothing.
// "Changed" was said of the catalog as it was then: once the catalog has taken
// the file in again (the grid repairs a changed source), the card's
// modified_time has moved on and the answer no longer holds.
export function sourceFields(state, item) {
  if (state?.state === "present") {
    const changed = !!state.source_changed
      && (state.catalog_modified_time === undefined || state.catalog_modified_time === item?.modified_time);
    return { exists_on_disk: true, source_offline: false, source_changed: changed };
  }
  if (state?.state === "missing") return { exists_on_disk: false, source_offline: false, source_changed: false };
  if (state?.state === "offline") return { exists_on_disk: false, source_offline: true, source_changed: false };
  return null;
}

// The item as the answer says, or the same item when it says nothing new.
export function applySourceState(item, state) {
  if (!item || !state || state.image_path !== item.image_path) return item;
  const fields = sourceFields(state, item);
  if (!fields) return item;
  const same = Object.entries(fields).every(([key, value]) => (item[key] ?? (key === "exists_on_disk" ? true : false)) === value);
  return same ? item : { ...item, ...fields };
}

export function createSourcePresence() {
  const answers = new Map(); // asset_id -> { state, at }
  const fresh = (entry, now) => !!entry
    && now - entry.at < (entry.state.state === "present" ? PRESENT_TTL_MS : ABSENT_TTL_MS);
  return {
    // The ids among these with no answer still fresh.
    stale(assetIds, now = Date.now()) {
      return [...new Set(assetIds)].filter((id) => id && !fresh(answers.get(id), now));
    },
    remember(states, now = Date.now()) {
      for (const [assetId, state] of Object.entries(states || {})) {
        if (state?.state === "unknown") continue;
        answers.set(assetId, { state, at: now });
      }
    },
    // The rows with what was last seen of their originals; the same array
    // when that changes nothing (so the grid doesn't re-render for it).
    overlay(rows, now = Date.now()) {
      if (!answers.size || !rows?.length) return rows;
      let changed = false;
      const next = rows.map((row) => {
        const entry = answers.get(row?.asset_id);
        if (!fresh(entry, now)) return row;
        const applied = applySourceState(row, entry.state);
        if (applied !== row) changed = true;
        return applied;
      });
      return changed ? next : rows;
    },
    forget() {
      answers.clear();
    },
  };
}
