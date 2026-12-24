// The text inspector's pure logic: the layer's flat paint fields ↔ the paint
// object the colour picker edits, and merging a handwriting fill patch.

import { GRADIENT_ANGLE } from "../textState";

// Map flat layer fields ↔ unified "paint" object the picker expects.
export function paintFromFields(layer, kind) {
  if (kind === "fill") {
    return {
      mode: layer.fillMode === "gradient" ? "gradient" : "solid",
      color: layer.fillColor,
      opacity: (layer.fillOpacity ?? 100) / 100,
      gradient: {
        from: layer.gradientFrom ?? "#ffffff",
        fromOpacity: (layer.gradientFromOpacity ?? 100) / 100,
        to: layer.gradientTo ?? "#d2a05a",
        toOpacity: (layer.gradientToOpacity ?? 100) / 100,
        angle: layer.gradientAngle ?? GRADIENT_ANGLE,
      },
    };
  }
  if (kind === "stroke") {
    return {
      mode: layer.strokeMode === "gradient" ? "gradient" : "solid",
      color: layer.strokeColor,
      opacity: 1,
      gradient: {
        from: layer.strokeGradFrom ?? layer.strokeColor ?? "#000000",
        fromOpacity: (layer.strokeGradFromOpacity ?? 100) / 100,
        to: layer.strokeGradTo ?? "#ffffff",
        toOpacity: (layer.strokeGradToOpacity ?? 100) / 100,
        angle: layer.strokeGradAngle ?? GRADIENT_ANGLE,
      },
    };
  }
  if (kind === "bg") {
    return {
      mode: layer.bgMode === "gradient" ? "gradient" : "solid",
      color: layer.bgColor,
      opacity: (layer.bgOpacity ?? 100) / 100,
      gradient: {
        from: layer.bgGradFrom ?? layer.bgColor ?? "#000000",
        fromOpacity: (layer.bgGradFromOpacity ?? 100) / 100,
        to: layer.bgGradTo ?? "#ffffff",
        toOpacity: (layer.bgGradToOpacity ?? 100) / 100,
        angle: layer.bgGradAngle ?? GRADIENT_ANGLE,
      },
    };
  }
  return null;
}

export function paintToFields(patch, kind) {
  const out = {};
  const g = patch.gradient || {};
  const set = (k, v) => { if (v !== undefined) out[k] = v; };
  if (kind === "fill") {
    set("fillMode", patch.mode);
    set("fillColor", patch.color);
    if (patch.opacity !== undefined) out.fillOpacity = Math.round(patch.opacity * 100);
    set("gradientFrom", g.from);
    if (g.fromOpacity !== undefined) out.gradientFromOpacity = Math.round(g.fromOpacity * 100);
    set("gradientTo", g.to);
    if (g.toOpacity !== undefined) out.gradientToOpacity = Math.round(g.toOpacity * 100);
    set("gradientAngle", g.angle);
  } else if (kind === "stroke") {
    set("strokeMode", patch.mode);
    set("strokeColor", patch.color);
    set("strokeGradFrom", g.from);
    if (g.fromOpacity !== undefined) out.strokeGradFromOpacity = Math.round(g.fromOpacity * 100);
    set("strokeGradTo", g.to);
    if (g.toOpacity !== undefined) out.strokeGradToOpacity = Math.round(g.toOpacity * 100);
    set("strokeGradAngle", g.angle);
  } else if (kind === "bg") {
    set("bgMode", patch.mode);
    set("bgColor", patch.color);
    if (patch.opacity !== undefined) out.bgOpacity = Math.round(patch.opacity * 100);
    set("bgGradFrom", g.from);
    if (g.fromOpacity !== undefined) out.bgGradFromOpacity = Math.round(g.fromOpacity * 100);
    set("bgGradTo", g.to);
    if (g.toOpacity !== undefined) out.bgGradToOpacity = Math.round(g.toOpacity * 100);
    set("bgGradAngle", g.angle);
  }
  return out;
}

export function mergeHandwritingPatch(base, patch) {
  const a = base || {};
  const merged = { ...a, ...patch };
  if (a.gradient || patch.gradient) merged.gradient = { ...a.gradient, ...patch.gradient };
  return merged;
}
