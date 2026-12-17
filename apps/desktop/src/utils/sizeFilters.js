// Stored thresholds are inclusive whole pixels and bytes. A blank side
// stays open, even if the catalog grows after saving a smart collection.
export const SIZE_KEYS = {
  dimensions: ["width_min", "width_max", "height_min", "height_max"],
  aspect_ratio: ["aspect_ratio"],
  file_size: ["file_size_min", "file_size_max"],
};

export const UNITS = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3 };

// Pick a short, exact unit for both ends. Reopening the panel and applying
// without editing must never round a saved boundary.
export function sizeUnit(filters) {
  const numbers = SIZE_KEYS.file_size.map((key) => filters[key]).filter((v) => v != null);
  if (!numbers.length) return "MB";
  return ["GB", "MB", "KB"].find((unit) =>
    Math.max(...numbers) >= UNITS[unit] && numbers.every((n) => Number.isInteger(n / UNITS[unit] * 1000))
  ) || "B";
}

export function parseBounds(fields, unit) {
  const bounds = {};
  for (const [name, raw] of Object.entries(fields)) {
    const value = String(raw).trim();
    if (!value) continue;
    const numeric = unit && unit !== "B" ? /^(?:\d+\.?\d*|\.\d+)$/ : /^\d+$/;
    const n = Math.round(Number(value) * (unit ? UNITS[unit] : 1));
    if (!numeric.test(value) || !Number.isSafeInteger(n) || n < (unit ? 0 : 1)) return null;
    bounds[name] = n;
  }
  for (const key of ["width", "height", "file_size"]) {
    if (bounds[`${key}_min`] > bounds[`${key}_max`]) return null;
  }
  return bounds;
}

export function parseRatio(input) {
  if (typeof input !== "string") return null;
  const match = input.trim().match(/^([1-9]\d{0,5})\s*[:：]\s*([1-9]\d{0,5})$/);
  return match && `${match[1]}:${match[2]}`;
}
