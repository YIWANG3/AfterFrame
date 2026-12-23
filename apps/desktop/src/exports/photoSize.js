// Keep text (including an empty field) in the dialog. Never send a
// partially parsed number such as the 1 in "1.5" to the encoder.
export const initialSize = { choice: "original", edge: "2048", width: "1080", height: "1350", percent: "50" };

const integer = (text) => /^\d+$/.test(text) ? Number(text) : NaN;

export function sizeRule({ choice, edge, width, height, percent }) {
  if (choice === "original") return { mode: "original" };
  if (choice === "box") return { mode: "box", width: integer(width), height: integer(height) };
  if (choice === "percent") return { mode: "percent", percent: integer(percent) };
  return { mode: "edge", edge: integer(choice === "edge" ? edge : choice) };
}
