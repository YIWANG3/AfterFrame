// The design system page reads what it can off the app. This holds the rest to the code: that
// every shared component is drawn on it, and the lists of classes it has to write out (the
// icons' sizes are in icons.test.jsx).
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import * as ui from "../ui";
import { Panel, RADII, TYPE_SIZES, TYPE_WEIGHTS } from "./DesignSystemPanel";

// Each component of src/ui, noting that it was drawn. The rest of its exports are left alone:
// lists and tables (FIELD_SIZE, Z), and cx.
const { drawn, isComponent } = vi.hoisted(() => ({ drawn: new Set(), isComponent: (name) => /^[A-Z][a-z]/.test(name) }));
vi.mock("../ui", async (original) => {
  const react = await import("react");
  return Object.fromEntries(Object.entries(await original()).map(([name, part]) => [
    name, isComponent(name) ? (props) => { drawn.add(name); return react.createElement(part, props); } : part,
  ]));
});

const root = path.resolve(import.meta.dirname, "../..");

// The classes the app's sources have of a kind, the most used first.
function byUse(pattern) {
  const uses = new Map();
  for (const dir of ["src", "features"]) {
    for (const file of fs.readdirSync(path.join(root, dir), { recursive: true })) {
      if (!file.endsWith(".jsx") || /\.test\.jsx$|DesignSystemPanel/.test(file)) continue;
      for (const [name] of fs.readFileSync(path.join(root, dir, file), "utf8").matchAll(pattern)) uses.set(name, (uses.get(name) ?? 0) + 1);
    }
  }
  return [...uses].sort((a, b) => b[1] - a[1]).map(([name]) => name);
}

describe("the design system page", () => {
  it("draws every component of src/ui", () => {
    renderToStaticMarkup(createElement(Panel, { onClose: () => {} }));
    expect(drawn).toContain("Button");
    expect([...drawn].sort()).toEqual(Object.keys(ui).filter(isComponent).sort());
  });

  it("has the radii of the Tailwind config, and the pill", () => {
    const { borderRadius } = createRequire(import.meta.url)(path.join(root, "tailwind.config.js")).theme.extend;
    const configured = Object.keys(borderRadius).map((name) => (name === "DEFAULT" ? "rounded" : `rounded-${name}`));
    expect([...RADII].sort()).toEqual([...configured, "rounded-full"].sort());
  });

  // Not every one there is: some are for a single place (a card's big number, a badge).
  it("has the type sizes and the weights the app is mostly written in", () => {
    expect(byUse(/\btext-\[[\d.]+px\]/g).slice(0, TYPE_SIZES.length).sort()).toEqual([...TYPE_SIZES].sort());
    // Normal is what a text has without a class.
    const weights = TYPE_WEIGHTS.filter((name) => name !== "font-normal");
    expect(byUse(/\bfont-(?:thin|light|medium|semibold|bold|extrabold|black)\b/g).slice(0, weights.length).sort()).toEqual([...weights].sort());
  });
});
