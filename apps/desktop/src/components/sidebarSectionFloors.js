// The sidebar's three sections (smart collections, collections, folders on
// disk) share what the entries above them leave.
//
// Each open section keeps a floor of its first rows (all of them when it has
// fewer), held to an even split of the shared space so in a short window they
// all still fit. Whatever space the floors leave is split the same way toward
// each section's full height: short sections take only what their rows need
// and leave the rest to the others, a lone long section expands to the foot
// of the sidebar, and competing long sections share what is left evenly and
// scroll inside. The sidebar itself never scrolls.

import { useLayoutEffect } from "react";

export const FLOOR_ROWS = 3;

// The sections, each by its root (a child of the sidebar's <nav>) and the
// list that scrolls inside it.
const SECTIONS = [
  ["[data-smart-collections]", "[data-smart-collections-list]"],
  ["[data-sidebar-folders]", "[data-testid='sidebar-folder-scroll']"],
  ["[data-disk-folders]", "[data-disk-folders-list]"],
];

// Progressive filling: gives each entry up to its demand, splitting `total`
// evenly among what remains so short entries leave their unused share to the
// taller ones.
function waterFill(total, demands) {
  const shares = demands.map(() => 0);
  let left = Math.max(0, total);
  const order = demands.map((_, index) => index).sort((a, b) => demands[a] - demands[b]);
  order.forEach((index, done) => {
    const share = Math.max(0, Math.min(demands[index], left / (order.length - done)));
    shares[index] = share;
    left -= share;
  });
  return shares;
}

// Each open section's floor: what it wants (its heading and first rows),
// held to an even split of the space the open sections share. A section
// that wants less than its split leaves the rest to the others.
export function sectionFloors(shared, wanted) {
  return waterFill(shared, wanted).map((height) => Math.floor(height));
}

// Raises a shared water level across buckets bounded by [lo[i], hi[i]],
// spending `surplus` above `lo` so every bucket ends at clamp(level, lo[i], hi[i]).
function boundedWaterFill(lo, hi, surplus) {
  if (surplus <= 0 || !lo.length) return lo.slice();
  const stops = [...new Set([...lo, ...hi])].sort((a, b) => a - b);
  let left = surplus;
  let level = stops[0];
  for (let k = 0; k < stops.length - 1 && left > 0; k += 1) {
    const low = stops[k];
    const high = stops[k + 1];
    const active = lo.reduce((count, min, index) => count + (min <= low && hi[index] > low ? 1 : 0), 0);
    if (!active) {
      level = high;
      continue;
    }
    const capacity = active * (high - low);
    if (left <= capacity) {
      level = low + left / active;
      left = 0;
    } else {
      left -= capacity;
      level = high;
    }
  }
  return lo.map((min, index) => Math.min(hi[index], Math.max(min, level)));
}

// Each open section's cap: at least its floor, raising a shared water level
// toward each section's full height until `shared` is used. A section that
// fits whole gets `null` (no cap, so its natural height never clips by a
// fraction of a pixel); overflowing sections share what is left equally and
// scroll inside.
export function sectionCaps(shared, wanted, full) {
  const base = waterFill(shared, wanted);
  const hi = full.map((height, index) => Math.max(base[index], height));
  const surplus = Math.max(0, shared - base.reduce((sum, height) => sum + height, 0));
  const shares = boundedWaterFill(base, hi, surplus);
  return full.map((height, index) => (shares[index] + 1e-6 >= height ? null : Math.floor(shares[index])));
}

// The height from the top of the section to the bottom of its `rows`th row
// (or its last row when `rows` is Infinity), with the list's bottom padding,
// whatever is scrolled.
function contentHeight(root, list, rows) {
  const listBox = list.getBoundingClientRect();
  const head = listBox.top - root.getBoundingClientRect().top;
  const items = Array.from(list.children);
  const last = items[Math.min(rows, items.length) - 1];
  const padding = parseFloat(getComputedStyle(list).paddingBottom) || 0;
  const content = last ? last.getBoundingClientRect().bottom - listBox.top + list.scrollTop + padding : list.scrollHeight;
  return head + (Number.isFinite(rows) ? Math.min(content, list.scrollHeight) : Math.max(content, list.scrollHeight));
}

export function applySectionFloors(nav, rows = FLOOR_ROWS) {
  if (!nav) return;
  const sections = SECTIONS
    .map(([section, list]) => {
      const root = nav.querySelector(`:scope > ${section}`);
      return root && { root, list: root.querySelector(list) };
    })
    .filter(Boolean);
  const open = sections.filter(({ root, list }) => root.dataset.open === "true" && list);
  for (const { root } of sections) {
    if (!open.some((section) => section.root === root)) {
      root.style.minHeight = "";
      root.style.maxHeight = "";
    }
  }
  if (!open.length) return;

  const children = Array.from(nav.children);
  const gap = parseFloat(getComputedStyle(nav).rowGap) || 0;
  const taken = children
    .filter((child) => !open.some((section) => section.root === child))
    .reduce((sum, child) => sum + child.getBoundingClientRect().height, 0);
  const shared = nav.clientHeight - taken - gap * Math.max(0, children.length - 1);
  const wanted = open.map(({ root, list }) => contentHeight(root, list, rows));
  const full = open.map(({ root, list }) => contentHeight(root, list, Infinity));
  const floors = sectionFloors(shared, wanted);
  const caps = sectionCaps(shared, wanted, full);
  open.forEach(({ root }, index) => {
    const nextMin = `${floors[index]}px`;
    const nextMax = caps[index] === null ? "" : `${caps[index]}px`;
    if (root.style.minHeight !== nextMin) root.style.minHeight = nextMin;
    if (root.style.maxHeight !== nextMax) root.style.maxHeight = nextMax;
  });
}

// Keeps the floors and caps current: after every render of the sidebar, when a
// section folds or unfolds, when rows or a section's search bar come and go,
// and when the window, a section or its list changes size.
//
// A fold has to be watched for itself. Smart collections and the folders on
// disk keep their fold and tree expansion in their own state, so changing one
// doesn't render the sidebar; watching `data-open` and each section's/list's
// children updates the heights before the next paint.
export function useSectionFloors(navRef) {
  useLayoutEffect(() => {
    applySectionFloors(navRef.current);
  });
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav || typeof ResizeObserver === "undefined") return undefined;
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => applySectionFloors(nav));
    };
    // Setting a floor or cap resizes a section and so calls this again, but
    // the second pass finds nothing to change and it settles.
    const observer = new ResizeObserver(schedule);
    // Rows added or removed inside a section's list (tree expand/collapse,
    // search filtering) or a section's search bar toggling, even when the
    // list's own box stays the same height.
    const contents = new MutationObserver(() => applySectionFloors(nav));
    // The nav, each of its children, and each section's list: a list is
    // sized by its rows, so it changes size when they do even while a floor
    // holds its section still.
    const observeAll = () => {
      observer.disconnect();
      contents.disconnect();
      observer.observe(nav);
      for (const child of nav.children) observer.observe(child);
      for (const [section, list] of SECTIONS) {
        const root = nav.querySelector(`:scope > ${section}`);
        if (root) contents.observe(root, { childList: true });
        const element = root?.querySelector(list);
        if (element) {
          observer.observe(element);
          contents.observe(element, { childList: true });
        }
      }
    };
    observeAll();
    // A section hidden or shown again comes and goes as a child of the nav;
    // one folded or unfolded flips its data-open, and its list comes or goes.
    // Both are put right, before the next paint.
    const refresh = () => {
      observeAll();
      applySectionFloors(nav);
    };
    const children = new MutationObserver(refresh);
    children.observe(nav, { childList: true });
    // Only the section roots carry data-open, so this sees folds and nothing else.
    const folds = new MutationObserver(refresh);
    folds.observe(nav, { subtree: true, attributes: true, attributeFilter: ["data-open"] });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      contents.disconnect();
      children.disconnect();
      folds.disconnect();
    };
  }, [navRef]);
}
