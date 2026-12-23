// Full upright pixels in, one rounding per axis out. The dialog and main
// process both validate the rule and use these same integer dimensions.
const positive = (n) => Number.isSafeInteger(n) && n > 0;

export function validSize(rule) {
  switch (rule?.mode) {
    case "original": return true;
    case "edge": return positive(rule.edge);
    case "box": return positive(rule.width) && positive(rule.height);
    case "percent": return positive(rule.percent) && rule.percent <= 100;
    default: return false;
  }
}

export function photoSize({ width, height }, rule) {
  if (!positive(width) || !positive(height) || !validSize(rule)) throw new Error("Invalid photo size");
  // Multiply before dividing so a half pixel, e.g. 50 × 29%, rounds up.
  const scaled = (n) => {
    if (rule.mode === "edge") return n * Math.min(rule.edge, Math.max(width, height)) / Math.max(width, height);
    if (rule.mode === "box") return Math.min(n, n * rule.width / width, n * rule.height / height);
    if (rule.mode === "percent") return n * rule.percent / 100;
    return n;
  };
  const pixels = (n) => Math.max(1, Math.round(scaled(n)));
  return { width: pixels(width), height: pixels(height) };
}
