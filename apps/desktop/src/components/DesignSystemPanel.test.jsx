// The design system page reads what it can off the app. This holds the rest to the code: that
// a new shared component is on it, and the lists of classes it has to write out.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RADII, TYPE_SIZES } from "./DesignSystemPanel";

const root = path.resolve(import.meta.dirname, "../..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const page = read("src/components/DesignSystemPanel.jsx");

describe("the design system page", () => {
  it("draws every component of src/ui", () => {
    const exported = [...read("src/ui/index.js").matchAll(/export \{([^}]*)\}/g)]
      .flatMap(([, names]) => names.split(","))
      .map((name) => name.trim().replace(/^default as /, ""));
    const components = exported.filter((name) => /^[A-Z][A-Za-z]*[a-z]/.test(name));
    expect(components).toContain("Button");
    expect(components.filter((name) => !new RegExp(`<${name}\\b`).test(page))).toEqual([]);
  });

  it("has the radii of the Tailwind config, and the pill", () => {
    const { borderRadius } = createRequire(import.meta.url)(path.join(root, "tailwind.config.js")).theme.extend;
    const configured = Object.keys(borderRadius).map((name) => (name === "DEFAULT" ? "rounded" : `rounded-${name}`));
    expect([...RADII].sort()).toEqual([...configured, "rounded-full"].sort());
  });

  // A size used here and there is not one of the type scale's: these are more than 5% each.
  it("has the type sizes the app is written in", () => {
    const uses = new Map();
    for (const dir of ["src", "features"]) {
      for (const file of fs.readdirSync(path.join(root, dir), { recursive: true })) {
        if (!file.endsWith(".jsx") || /\.test\.jsx$|DesignSystemPanel/.test(file)) continue;
        for (const [size] of read(path.join(dir, file)).matchAll(/\btext-\[[\d.]+px\]/g)) uses.set(size, (uses.get(size) ?? 0) + 1);
      }
    }
    const all = [...uses.values()].reduce((sum, count) => sum + count, 0);
    expect(all).toBeGreaterThan(400);
    expect([...uses].filter(([, count]) => count > all * 0.05).map(([size]) => size).sort()).toEqual([...TYPE_SIZES].sort());
  });
});
