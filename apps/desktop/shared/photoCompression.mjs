// Decimal upload limits. Truncate only the fractional byte, without
// multiplying a binary floating-point approximation of the user's text.
export function limitBytes(text, unit) {
  const digits = unit === "KB" ? 3 : unit === "MB" ? 6 : 0;
  if (!digits || typeof text !== "string" || !/^(?:\d+\.?\d*|\.\d+)$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  const bytes = Number(whole + fraction.slice(0, digits).padEnd(digits, "0"));
  return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : null;
}

export const MIN_EXPORT_EDGE = 320;
const quality = (value) => Number.isInteger(value) && value >= 1 && value <= 100;

export function validCompression(format, setting) {
  if (format === "png") return setting?.mode === "png" && typeof setting.optimize === "boolean" &&
    setting.quality === undefined && setting.bytes === undefined;
  if (format !== "jpeg" && format !== "webp") return false;
  if (setting?.optimize !== undefined) return false;
  if (setting?.mode === "quality") return quality(setting.quality);
  return setting?.mode === "limit" && Number.isSafeInteger(setting.bytes) && setting.bytes > 0 &&
    quality(setting.floor) && typeof setting.shrink === "boolean";
}
