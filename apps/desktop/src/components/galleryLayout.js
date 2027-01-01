// The gallery's four layouts as pure functions of the items, the scroller's
// width and the thumbnail size: grid (fixed columns with captions), tiles
// (edge to edge, no captions), justified rows and the waterfall. Each
// returns positions in content pixels and the total height; Gallery keeps
// only the scrolling, the virtualisation and the DOM.
//
// `gained` is the width the pane has over what it had beside the sidebar: the
// columns are counted without it, so hiding the sidebar makes the photos
// larger and leaves them in their places.

import { buildJustifiedLayout, displaySize } from "../utils/format";

export const GAP = 12;
export const TILE_GAP = 2;
export const CAPTION_HEIGHT = 42;
export const GRID_ASPECT_RATIO = 4 / 3;
export const TILE_ASPECT_RATIO = 3 / 4;
export const VIEW_PADDING = 8;

// The height a position has on screen, without its caption.
export const heightOf = (entry) => entry.height ?? entry.imgHeight;

// The position the eye is on, which a change of the grid leaves where it is: the first of
// `wanted` (asset ids) that is on screen, else the one nearest the middle. `scroll` is how far
// the content is up, `viewportHeight` what is seen of it.
export function anchorOf(positions, { scroll, viewportHeight, wanted = [] }) {
  let anchor = null;
  let closest = Infinity;
  for (const entry of positions) {
    const top = entry.top - scroll;
    const height = heightOf(entry);
    if (top + height < 0 || top > viewportHeight) continue;
    const rank = wanted.indexOf(entry.item.asset_id);
    const distance = rank < 0 ? Math.abs(top + height / 2 - viewportHeight / 2) : rank - wanted.length;
    if (distance < closest) { anchor = entry; closest = distance; }
  }
  return anchor;
}

// How far photos that came in ahead of the ones on screen pushed those down, which is what to
// scroll by for them to stay where they are. 0 where there are fewer ahead than before (some
// were deleted) or as many. Most of the ones on screen go the same number of places on; one that
// doesn't was given another place itself (its stars, in the order of stars), and is no anchor.
export function pushedDown(before, after, { scroll, viewportHeight, wanted }) {
  const were = new Map();
  before.forEach((entry, index) => {
    const top = entry.top - scroll;
    if (top + heightOf(entry) >= 0 && top <= viewportHeight) were.set(entry.item.asset_id, { entry, index });
  });
  const alike = new Map(); // by how many places on
  after.forEach((entry, index) => {
    const was = were.get(entry.item.asset_id);
    if (!was) return;
    const by = index - was.index;
    if (!alike.has(by)) alike.set(by, []);
    alike.get(by).push({ ...was, now: entry });
  });
  const [by, most] = [...alike].reduce((a, b) => (b[1].length > a[1].length ? b : a), [0, []]);
  if (by <= 0) return 0;
  const anchor = anchorOf(most.map(({ entry }) => entry), { scroll, viewportHeight, wanted });
  return most.find(({ entry }) => entry === anchor).now.top - anchor.top;
}

function columnsFor(width, thumbSize, gap) {
  return Math.max(1, Math.floor((width + gap) / (thumbSize + gap)));
}

export function buildGridLayout(items, containerWidth, thumbSize, gap, aspectRatio, captionHeight, horizontalPadding, gained = 0) {
  if (!containerWidth) return null;
  const availableWidth = Math.max(containerWidth - horizontalPadding * 2, thumbSize);
  const columnCount = columnsFor(availableWidth - gained, thumbSize, gap);
  const cellWidth = (availableWidth - gap * (columnCount - 1)) / columnCount;
  const imgHeight = cellWidth / aspectRatio;
  const cardHeight = imgHeight + captionHeight;
  const rowStride = cardHeight + gap;
  const totalRows = Math.ceil(items.length / columnCount);
  const positions = [];
  for (let idx = 0; idx < items.length; idx += 1) {
    const row = Math.floor(idx / columnCount);
    const col = idx % columnCount;
    positions.push({
      item: items[idx],
      left: col * (cellWidth + gap),
      top: row * rowStride,
      width: cellWidth,
      imgHeight,
      captionHeight,
    });
  }
  return {
    totalHeight: Math.max(0, totalRows * rowStride - gap),
    positions,
  };
}

export function buildGalleryGridLayout(items, containerWidth, thumbSize, gained) {
  return buildGridLayout(items, containerWidth, thumbSize, GAP, GRID_ASPECT_RATIO, CAPTION_HEIGHT, VIEW_PADDING, gained);
}

// Tile mode keeps an 8px gutter (index.css pads the scroller) so a selected
// tile can pop out without being clipped at the pane edge.
export function buildTileLayout(items, containerWidth, thumbSize, gained) {
  return buildGridLayout(items, containerWidth, thumbSize, TILE_GAP, TILE_ASPECT_RATIO, 0, VIEW_PADDING, gained);
}

// Justified rows (utils/format.buildJustifiedLayout) flattened to positions,
// with each row's top and bottom for the virtualiser.
export function buildJustifiedGalleryLayout(items, containerWidth, thumbSize, gained = 0) {
  if (!containerWidth) return null;
  const rowHeight = Math.round(thumbSize * 0.66);
  const layout = buildJustifiedLayout(items, Math.max(containerWidth - gained - VIEW_PADDING * 2, 0), rowHeight, GAP, CAPTION_HEIGHT);
  if (!layout.rows.length) return null;
  if (gained) widenRows(layout, containerWidth - gained - VIEW_PADDING * 2, gained);
  const positions = layout.rows.flat();
  const rowTops = layout.rows.map((row) => row[0]?.top ?? 0);
  const rowBottoms = layout.rows.map((row) => {
    const maxH = Math.max(...row.map((b) => b.height));
    return (row[0]?.top ?? 0) + maxH + CAPTION_HEIGHT;
  });
  return {
    containerHeight: layout.containerHeight,
    positions,
    rowTops,
    rowBottoms,
  };
}

// The same rows across `gained` more pixels: every photo grows by what its row
// has to make up.
function widenRows(layout, width, gained) {
  let moved = 0;
  for (const row of layout.rows) {
    const gaps = GAP * (row.length - 1);
    const scale = (width + gained - gaps) / Math.max(1, width - gaps);
    const height = Math.max(...row.map((box) => box.height));
    let left = 0;
    for (const box of row) {
      box.left = left;
      box.top += moved;
      box.width *= scale;
      box.height *= scale;
      left += box.width + GAP;
    }
    moved += height * (scale - 1);
  }
  layout.containerHeight += moved;
}

// Each photo goes to the shortest column, at its own aspect.
export function buildWaterfallLayout(items, containerWidth, thumbSize, gained = 0) {
  if (!containerWidth) return null;
  const availableWidth = Math.max(containerWidth - VIEW_PADDING * 2, thumbSize);
  const columnCount = columnsFor(availableWidth - gained, thumbSize, GAP);
  const colWidth = (availableWidth - GAP * (columnCount - 1)) / columnCount;
  const colHeights = new Array(columnCount).fill(0);
  const positions = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const { width: w, height: h } = displaySize(item);
    const aspect = w > 0 && h > 0 ? w / h : 1;
    const imgHeight = colWidth / aspect;
    // Pick shortest column
    let minCol = 0;
    for (let c = 1; c < columnCount; c++) {
      if (colHeights[c] < colHeights[minCol]) minCol = c;
    }
    const top = colHeights[minCol];
    const left = minCol * (colWidth + GAP);
    positions.push({ item, left, top, width: colWidth, imgHeight });
    colHeights[minCol] = top + imgHeight + CAPTION_HEIGHT + GAP;
  }
  const totalHeight = Math.max(0, Math.max(...colHeights) - GAP);
  return { totalHeight, positions };
}
