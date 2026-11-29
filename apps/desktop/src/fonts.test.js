import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// fonts.css writes the bundled faces itself (fontsource's per-subset CSS has
// no unicode-range). These keep it true to the fontsource files it points at,
// so an upgrade that moves a range or renames a file fails here.

const at = (rel) => fileURLToPath(new URL(rel, import.meta.url));
const modules = at("../node_modules/");

function fontFaces(css) {
  return [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map(([, body]) => {
    const get = (prop) => new RegExp(`${prop}:\\s*([^;]+);`).exec(body)?.[1].trim();
    return {
      family: get("font-family"),
      style: get("font-style"),
      weight: get("font-weight"),
      range: get("unicode-range"),
      src: get("src"),
    };
  });
}

// A face without a range claims every character.
const inRange = (range, code) => !range || range.split(",").some((part) => {
  const [lo, hi = lo] = part.trim().replace(/^U\+/i, "").split("-").map((hex) => parseInt(hex, 16));
  return code >= lo && code <= hi;
});

const ours = fontFaces(readFileSync(at("./fonts.css"), "utf-8"));

describe("bundled font faces (fonts.css)", () => {
  it("are the 49 faces the text tool has had", () => {
    expect(ours).toHaveLength(49);
  });

  it("each name a woff2 file in its fontsource package, and its subset's range", () => {
    for (const face of ours) {
      const src = /^url\("(@fontsource\/([^/]+)\/files\/(\2-(latin-ext|latin)-(\d+)-(normal|italic))\.woff2)"\) format\("woff2"\)$/.exec(face.src);
      expect(src, face.src).not.toBeNull();
      const [, spec, pkg, name, , weight, style] = src;
      expect(existsSync(modules + spec), spec).toBe(true);
      expect([face.weight, face.style], name).toEqual([weight, style]);

      // fontsource's combined weight file declares every subset of that
      // weight, each with its range: ours must say the same.
      const upstream = readFileSync(`${modules}@fontsource/${pkg}/${weight}${style === "italic" ? "-italic" : ""}.css`, "utf-8");
      const block = new RegExp(`/\\* ${name} \\*/\\s*(@font-face\\s*\\{[^}]*\\})`).exec(upstream)?.[1];
      expect(block, name).toBeTruthy();
      const [theirs] = fontFaces(block);
      expect(face.range, name).toBe(theirs.range);
      expect(face.family, name).toBe(`"${theirs.family.replace(/^'|'$/g, "")}"`);
    }
  });

  it("leave exactly one face of each weight and style to draw A", () => {
    const byFace = new Map();
    for (const face of ours) {
      const key = `${face.family} ${face.weight} ${face.style}`;
      byFace.set(key, [...(byFace.get(key) || []), face]);
    }
    for (const [key, faces] of byFace) {
      for (const ch of "AVTa") {
        expect(faces.filter((f) => inRange(f.range, ch.codePointAt(0))), `${key}: ${ch}`).toHaveLength(1);
      }
    }
  });
});
