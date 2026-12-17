// Same whole-name checks as annotation_gear.py. The two implementations
// share the rules and examples, including body aliases and generation names.
import rules from "@sidecar-data/annotation_gear.json";

const makes = new Map(Object.entries(rules.makes).flatMap(([make, names]) => names.map((name) => [name, make])));
const bodies = Object.entries(rules.bodies).map(([make, pattern]) => [make, new RegExp("^" + pattern + "$")]);
const capture = /^(?:(?:shot (?:on|with)|taken with|camera)(?:\s*[:：]\s*|\s+)|(?:拍摄设备|拍摄相机|相机)[:：]\s*)/;
const keyOf = (text) => typeof text === "string" ? text.normalize("NFKC").toLowerCase().replace(/^#+/, "").replace(/[\s._,‐‑–-]+/g, "") : "";

function camera(key) {
  if (makes.has(key)) return { make: makes.get(key) };
  for (const [make, pattern] of bodies) {
    for (const prefix of ["", ...rules.makes[make]]) {
      if (!key.startsWith(prefix)) continue;
      const match = pattern.exec(key.slice(prefix.length));
      if (match) return { make, body: match[1], version: rules.versions[match[2]] || match[2] };
    }
  }
  return null;
}

function recordedCamera(metadata) {
  const maker = keyOf(metadata?.camera_make);
  const make = makes.get(maker);
  const model = keyOf(metadata?.camera_model);
  if (maker && !make) return null;
  const body = camera(model);
  if (!body) return make ? { make } : null;
  if (make) return make === body.make ? body : null;
  const prefixes = [...rules.makes[body.make], ...rules.modelPrefixes];
  return prefixes.some((prefix) => model.startsWith(prefix)) ? body : null;
}

export function gearCheck(metadata) {
  const lens = makes.get(keyOf(metadata?.lens_make));
  const actual = recordedCamera(metadata);
  return (raw, tag, group) => {
    if (group && group !== "gear") return false;
    for (const spelling of new Set([raw, tag])) {
      const text = spelling.trim().toLowerCase();
      const claim = capture.exec(text);
      if (!claim && group !== "gear") continue;
      const key = keyOf(text.slice(claim?.[0].length || 0));
      if (/(?:lens|镜头)$/.test(key)) {
        const proposed = makes.get(key.replace(/(?:lens|镜头)$/, ""));
        if (proposed && lens && proposed !== lens) return true;
        continue;
      }
      const body = key.replace(/(?:camera|body|机身|相机)$/, "");
      const proposed = camera(body);
      if (!proposed || !actual) continue;
      if (!proposed.body && !claim && body === key) {
        if (proposed.make === lens || rules.lensBrands.includes(proposed.make)) continue;
      }
      if (proposed.make !== actual.make) {
        if (rules.coBrands.some((pair) => pair.includes(proposed.make) && pair.includes(actual.make))) continue;
        return true;
      }
      if (proposed.body && actual.body && proposed.body !== actual.body) return true;
      if (proposed.version && actual.version && proposed.version !== actual.version) return true;
    }
    return false;
  };
}
