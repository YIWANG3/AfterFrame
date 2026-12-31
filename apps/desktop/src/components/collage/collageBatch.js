/**
 * Pure grouping helpers for batch collage mode.
 *
 * A "page" is one output collage: a consecutive slice of the (ordered) image
 * pool. Grouping is always derived, never stored — UI state only keeps the
 * knobs (groupSize / orderBy / remainderMode).
 */
import { isoDay } from "../../utils/dates";

// Largest image count the template library covers. Merged remainder groups
// beyond this would silently drop images at render time, so computeGroups
// falls back to a separate page instead.
export const MAX_TEMPLATE_COUNT = 12;

export const GROUP_SIZE_OPTIONS = [2, 3, 4, 6, 9];

// By the clock here, as the gallery's order has it: a video's time is a moment in UTC.
function captureTime(item) {
  const stamp = item?.image_metadata?.capture_time || item?.raw_metadata?.capture_time || null;
  if (!stamp?.endsWith("Z")) return stamp;
  const here = new Date(stamp);
  return Number.isNaN(here.getTime()) ? stamp : `${isoDay(here)}T${here.toTimeString().slice(0, 8)}`;
}

function nameKey(item) {
  return (item?.stem || item?.image_path || "").toLowerCase();
}

export function orderImages(images, orderBy) {
  if (orderBy === "captureTime") {
    return [...images].sort((a, b) => {
      const ta = captureTime(a);
      const tb = captureTime(b);
      if (ta && tb) return ta < tb ? -1 : ta > tb ? 1 : 0;
      if (ta) return -1; // items without capture time sort last
      if (tb) return 1;
      return nameKey(a) < nameKey(b) ? -1 : 1;
    });
  }
  if (orderBy === "filename") {
    return [...images].sort((a, b) => (nameKey(a) < nameKey(b) ? -1 : 1));
  }
  return images; // "selection": keep as-is
}

/**
 * A random order of the pool (Fisher-Yates) that is never the order given:
 * the Shuffle button should always visibly do something. `random` is
 * Math.random, replaceable for tests.
 */
export function shuffleImages(images, random = Math.random) {
  const list = [...images];
  if (list.length < 2) return list;
  for (let attempt = 0; attempt < 8; attempt++) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    if (list.some((item, i) => item !== images[i])) return list;
  }
  // The dice kept landing on the same order: trade the first two.
  [list[0], list[1]] = [list[1], list[0]];
  return list;
}

/**
 * Split ordered images into pages of groupSize.
 * remainderMode: "own" (remainder gets its own page), "merge" (append to the
 * last full page), "drop" (remainder unused).
 */
export function computeGroups(images, groupSize, remainderMode) {
  const size = Math.max(1, groupSize);
  const groups = [];
  for (let i = 0; i < images.length; i += size) {
    groups.push(images.slice(i, i + size));
  }
  if (groups.length === 0) return groups;
  const last = groups[groups.length - 1];
  if (last.length < size) {
    if (remainderMode === "drop") {
      groups.pop();
    } else if (remainderMode === "merge" && groups.length > 1) {
      const prev = groups[groups.length - 2];
      // Merging past the template library's max count would drop images at
      // render time — keep the remainder as its own page instead.
      if (prev.length + last.length <= MAX_TEMPLATE_COUNT) {
        groups.pop();
        groups[groups.length - 1] = prev.concat(last);
      }
    }
  }
  return groups;
}
