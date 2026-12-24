// A strip that scrolls sideways goes to one of its cells, by as little as shows the whole of
// it. By its own scrollLeft: scrollIntoView would scroll the panel as well.
export function showCell(strip, at) {
  const cell = strip?.children[at]?.getBoundingClientRect();
  if (!cell) return;
  const { left, right } = strip.getBoundingClientRect();
  if (cell.left < left) strip.scrollLeft += cell.left - left;
  else if (cell.right > right) strip.scrollLeft += cell.right - right;
}
