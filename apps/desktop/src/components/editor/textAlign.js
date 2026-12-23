// Lining up what is selected by its edges, and spreading it: by how much each one moves
// (state/useSelectionEdits.js, the bar of inspect/SelectionSection.jsx).

const AXES = { h: ["x", "w", "dx"], v: ["y", "h", "dy"] };
// Each way to align: along which axis, and where a box goes of what they span together: its
// start (0), its middle or its end (1), or all of them with the same gap between.
const WAYS = {
  left: ["h", 0], centerH: ["h", 0.5], right: ["h", 1], top: ["v", 0], centerV: ["v", 0.5], bottom: ["v", 1],
  distributeH: ["h", null], distributeV: ["v", null],
};
// Shares of the artboard's side: less than this is what rounding leaves, not a move.
const STILL = 1e-9;

/**
 * Where these go to be aligned by their edges, `how` one of text.align's: by how much each
 * moves, those that stay left out.
 * @param {{ id: string, box: { x, y, w, h } }[]} items `box`: the upright box around it, in
 *   shares of the artboard, a group's around all that is in it
 * @returns {{ [id: string]: { dx: number, dy: number } }}
 */
export function aligned(items, how) {
  const [side, at] = WAYS[how];
  const [start, size, move] = AXES[side];
  const from = Math.min(...items.map(({ box }) => box[start]));
  const span = Math.max(...items.map(({ box }) => box[start] + box[size])) - from;
  const starts = at === null ? spread(items, { start, size, from, span }) : items.map((item) => [item, from + (span - item.box[size]) * at]);
  return Object.fromEntries(starts
    .map(([{ id, box }, to]) => [id, { dx: 0, dy: 0, [move]: to - box[start] }])
    .filter(([, by]) => Math.abs(by[move]) > STILL));
}

// One after the other by their middles, with the same gap between any two, over it where
// there is no room for one. Two have no gap but the one they have.
function spread(items, { start, size, from, span }) {
  if (items.length < 3) return [];
  const middle = ({ box }) => box[start] + box[size] / 2;
  const gap = (span - items.reduce((sum, { box }) => sum + box[size], 0)) / (items.length - 1);
  let at = from;
  return [...items].sort((a, b) => middle(a) - middle(b)).map((item) => {
    const place = [item, at];
    at += item.box[size] + gap;
    return place;
  });
}
