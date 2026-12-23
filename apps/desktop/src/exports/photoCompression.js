import { DEFAULT_QUALITY } from "../../shared/saveQuality.mjs";
import { limitBytes } from "../../shared/photoCompression.mjs";

export const initialCompression = {
  mode: "quality", quality: null, limit: "500", unit: "KB", floor: "70", shrink: false, optimize: false,
};

const integer = (value) => /^\d+$/.test(value) ? Number(value) : NaN;

export function compressionRule(fields, format, preset) {
  if (format === "png") return { mode: "png", optimize: fields.optimize };
  if (fields.mode === "limit") {
    return { mode: "limit", bytes: limitBytes(fields.limit, fields.unit), floor: integer(fields.floor), shrink: fields.shrink };
  }
  const initial = format === "jpeg" ? preset.quality : DEFAULT_QUALITY;
  return { mode: "quality", quality: integer(fields.quality ?? initial) };
}
