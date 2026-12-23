// The layers panel's keys (docs/focus-design.md, a tree): on a row the keyboard focused,
// ↑ ↓ go from row to row, the selection with them; ← closes a group or a template's instance,
// or goes to the row it is in, → opens it or goes to the first row in it. Return or F2 names it.
// Space does nothing there (no hand tool). A row the pointer focused is not the tree's: its
// keys are the editor's (the arrows move what is selected), and so are the keys of a name
// being typed in a row.

import { keyboardFocused } from "../../../ui/layers";
import { shouldIgnoreKey } from "../keys";

/** Whether a row opens and closes: a group's or an instance's with something in it. The
 *  artboard and the photo are always open. */
export const opens = (row) => (row.kind === "instance" || row.kind === "group") && row.hasChildren;

/** Whether a row can be named: not the artboard, nor an element of a template. */
export const renames = (row) => row.kind !== "artboard" && row.kind !== "element";

/**
 * What `key` does on the row `id` of `rows` (layerTree.layerTreeOf, as they are shown):
 * { focus: id } to go to another row, { open: id } or { close: id } one that opens,
 * { rename: id } to name it, { stay: true } for a key the tree takes that does nothing
 * here, or null for one it does not take.
 */
export function treeMove(rows, id, key) {
  const at = rows.findIndex((row) => row.id === id);
  if (at < 0) return null;
  const row = rows[at];
  const to = (other) => (other ? { focus: other.id } : { stay: true });
  switch (key) {
    case "ArrowUp": return to(rows[at - 1]);
    case "ArrowDown": return to(rows[at + 1]);
    case "ArrowLeft":
      if (opens(row) && row.expanded) return { close: row.id };
      return to(rows.find((other) => other.id === row.parentId));
    case "ArrowRight":
      if (opens(row) && !row.expanded) return { open: row.id };
      return to(row.hasChildren && row.expanded ? rows.find((other) => other.parentId === row.id) : null);
    case "Enter":
    case "F2":
      return renames(row) ? { rename: row.id } : { stay: true };
    case " ": return { stay: true };
    default: return null;
  }
}

/**
 * The tree's keydown: what treeMove says, by `go` ({ focus } / { open } / { close } /
 * { rename }).
 * → whether it took the key. One it took goes no further: not to the editor (a hand tool
 * of Space, Done of Return), nor to the LUT tool's arrows on window, which do not look at
 * whether a key was taken.
 */
export function onTreeKey(event, rows, go) {
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false;
  if (shouldIgnoreKey(event)) return false;
  const target = event.target;
  if (!keyboardFocused(target) || !target.matches('[role="treeitem"]')) return false;
  const move = treeMove(rows, target.getAttribute("data-layer-id"), event.key);
  if (!move) return false;
  event.preventDefault();
  event.stopPropagation();
  if (!move.stay) go(move);
  return true;
}
