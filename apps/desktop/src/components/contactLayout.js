import { VIEW_PADDING } from "./galleryLayout";

const MONTH_GAP = 4;

export const LABEL_HEIGHT = 16;
const YEAR_GAP = 12;

// Only combine adjacent rows. The gallery's sort may put e.g. A and a
// on opposite sides of other initials, and its order must stay intact.
function initial(char) {
  if (/^\p{L}$/u.test(char)) return char.toUpperCase();
  return /^\p{Nd}$/u.test(char) ? "digits" : "other";
}

export const LABEL_WIDTH = 56;

export function groupRuns(items, sort) {
  const kind = groupKind(sort);
  if (sort === "similar") return [{ start: 0, count: items.length }];
  const runs = [];
  for (let i = 0; i < items.length; i++) {
    const last = runs.at(-1);
    const item = items[i];
    if (kind !== "date") {
      const label = kind === "name" ? initial([...(item.stem || "")][0] || "") : item.app_rating || 0;
      if (last && last.label === label) last.count++;
      else runs.push({ label, start: i, count: 1 });
      continue;
    }
    const captured = sort.startsWith("captured");
    const stamp = captured ? item.image_metadata?.capture_time
      : sort.startsWith("added") ? item.added_at : item.imported_at;
    // Camera clocks retain their own date. Catalog timestamps are UTC.
    const local = stamp && (!captured || stamp.endsWith("Z"))
      ? new Date(stamp.replace(" ", "T") + (/(Z|[+-]\d\d:\d\d)$/.test(stamp) ? "" : "Z")) : null;
    const date = local && Number.isFinite(+local)
      ? [String(local.getFullYear()), local.getMonth() + 1] : [stamp?.slice(0, 4), Number(stamp?.slice(5, 7))];
    const valid = stamp && Number.isFinite(Date.parse(stamp.slice(0, 10))) &&
      new Date(stamp.slice(0, 10)).toISOString().startsWith(stamp.slice(0, 10));
    const [year, month] = valid ? date : ["", 0];
    if (last && last.year === year && last.month === month) last.count++;
    else runs.push({ year, month, start: i, count: 1 });
  }
  return runs;
}

function groupKind(sort) {
  return sort.startsWith("name") ? "name" : sort === "rating-desc" ? "rating" : "date";
}

export function contactLayout(items, width, height, size, sort, runs) {
  const kind = groupKind(sort);
  const gutter = sort === "similar" ? 0 : LABEL_WIDTH;
  const available = Math.max(1, width - gutter - 2 * VIEW_PADDING);
  function measure(pitch) {
    // Keep the zoom step and column count, but share the leftover pixels
    // across the row. Only the spaces between photos need a gap.
    const columns = Math.max(1, Math.floor(available / pitch));
    const gap = pitch <= 12 ? 0 : pitch < 40 ? 1 : 2;
    const stride = (available + gap) / columns;
    const bands = [];
    const years = [];
    let y = 0;
    for (const run of runs) {
      if (!run.count) continue;
      let group = years.at(-1);
      const first = !group || group.year !== run.year;
      if (group) y += first ? YEAR_GAP : MONTH_GAP;
      if (first) {
        group = { year: run.year, start: run.start, top: y, bands: [] };
        years.push(group);
      }
      const rows = Math.ceil(run.count / columns);
      const label = first && run.month ? 2 * LABEL_HEIGHT : LABEL_HEIGHT;
      const band = { ...run, top: y, height: Math.max(Math.round(rows * stride), label) };
      group.bands.push(band);
      bands.push(band);
      y += band.height;
      group.height = y - group.top;
    }
    return { pitch, columns, gap, stride, bands, years, height: y };
  }
  // One scale throughout the timeline. Fit the busiest dated year, even
  // if the library spans decades or has a large undated tail.
  let fit = 4;
  let high = 40;
  while (fit < high) {
    const mid = Math.ceil((fit + high) / 2);
    const { years } = measure(mid);
    if (years.some((g) => (g.year !== "" || years.length === 1) && g.height > height)) high = mid - 1;
    else fit = mid;
  }
  const { pitch, columns, gap, stride, bands, years, height: totalHeight } = measure(Math.max(fit, size));
  // Round boundaries, not the stride, so the last column lands on the edge
  // and drawing, selection and pointer hit tests share whole-pixel bounds.
  const boundary = (index) => Math.round(index * stride);
  const positions = [];
  for (const band of bands) {
    for (let i = 0; i < band.count; i++) {
      const col = i % columns;
      const row = Math.floor(i / columns);
      const x = boundary(col);
      const y = boundary(row);
      positions.push({
        item: items[band.start + i], left: gutter + x, top: band.top + y,
        width: boundary(col + 1) - x - gap, imgHeight: boundary(row + 1) - y - gap, captionHeight: 0,
      });
    }
  }
  const groups = sort === "similar" ? [] : kind === "date" ? years : bands;
  return { positions, totalHeight, pitch, groups, kind, fit };
}
