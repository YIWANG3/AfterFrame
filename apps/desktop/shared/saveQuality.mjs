// What a save is asked for, checked in one place and refused in one wording: the
// quality a lossy file is encoded at, and what no edit an agent sends may have. The
// main process refuses it before a photo's pixels are read (a RAW's first render takes
// seconds), the renderer again where it makes the document.
//
// Plain ESM with no imports, like splitGeometry.mjs: both processes take it.

/** What a lossy file is encoded at where a save asks for no quality, 1 to 100. */
export const DEFAULT_QUALITY = 92;

/** The quality asked for, DEFAULT_QUALITY where none is; anything else is an error. */
export function qualityOf(asked) {
  const quality = asked ?? DEFAULT_QUALITY;
  if (!Number.isInteger(quality) || quality < 1 || quality > 100) {
    throw new Error(`quality is a whole number from 1 to 100, not ${JSON.stringify(asked)}.`);
  }
  return quality;
}

// Each of these is why it is refused, or null where it is taken.

/** Quarter turns: a whole number of them, any other angle being the free angle's. */
export function turnsError(turns) {
  return Number.isInteger(turns) ? null : `quarter_turns must be a whole number: ${turns}`;
}

/** A layer of edit_asset's, as the agent writes it. */
export function layerError(layer) {
  if (layer?.type !== "text" && layer?.type !== "sticker") return `unsupported layer type: ${layer?.type} (supported: text, sticker)`;
  if (layer.type === "text" && !layer.text) return "text layer requires text";
  if (layer.type === "sticker" && !layer.path) return "sticker layer requires path (absolute file path of a PNG)";
  return null;
}

/** An edit_asset recipe, { geometry, layers }: the first thing in it that is refused. */
export function recipeError({ geometry, layers }) {
  const refused = turnsError(Number(geometry?.quarter_turns) || 0);
  if (refused) return refused;
  for (const layer of layers || []) {
    const error = layerError(layer);
    if (error) return error;
  }
  return null;
}
