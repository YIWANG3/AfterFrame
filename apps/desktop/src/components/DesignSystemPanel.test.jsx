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

// The components of src/ui, each noting what it is drawn with. The rest of its exports are left
// alone: lists and tables (FIELD_SIZE, Z), and cx.
const { drawn, components } = vi.hoisted(() => ({ drawn: [], components: [] }));
vi.mock("../ui", async (original) => {
  const react = await import("react");
  return Object.fromEntries(Object.entries(await original()).map(([name, part]) => {
    if (!/^[A-Z]/.test(name) || !(typeof part === "function" || part.$$typeof)) return [name, part];
    components.push(name);
    return [name, (props) => { drawn.push({ name, ...props }); return react.createElement(part, props); }];
  }));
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
  it("draws every component of src/ui, in every look and size it has", () => {
    renderToStaticMarkup(createElement(Panel, { onClose: () => {} }));
    expect(components).toContain("Button");
    expect(components.filter((name) => !drawn.some((sample) => sample.name === name))).toEqual([]);

    const has = (sample) => drawn.some((one) => Object.entries(sample).every(([key, value]) => one[key] === value));
    const fieldSizes = Object.keys(ui.FIELD_SIZE);
    const wanted = [
      ...ui.BUTTON_VARIANTS.flatMap((variant) => ui.BUTTON_SIZES.map((size) => ({ name: "Button", variant, size }))),
      ...["TextInput", "Select"].flatMap((name) => fieldSizes.map((size) => ({ name, size }))),
      ...ui.NUMBER_SIZES.map((size) => ({ name: "NumberInput", size })),
      ...ui.CHIP_LOOKS.map((variant) => ({ name: "Chip", variant })),
    ];
    expect(wanted.filter((sample) => !has(sample))).toEqual([]);
  });

  it("has the radii of the Tailwind config, and the pill", () => {
    const { borderRadius } = createRequire(import.meta.url)(path.join(root, "tailwind.config.js")).theme.extend;
    const configured = Object.keys(borderRadius).map((name) => (name === "DEFAULT" ? "rounded" : `rounded-${name}`));
    expect([...RADII].sort()).toEqual([...configured, "rounded-full"].sort());
  });

  // Not every one there is: some are for a single place (a card's big number, a badge).
  it("has the type sizes and the weights the app is mostly written in", () => {
    expect([...TYPE_SIZES].sort()).toEqual(byUse(/\btext-\[[\d.]+px\]/g).slice(0, 4).sort());
    // Normal is what a text has without a class.
    expect([...TYPE_WEIGHTS].sort()).toEqual(["font-normal", ...byUse(/\bfont-(?:thin|light|medium|semibold|bold|extrabold|black)\b/g).slice(0, 2)].sort());
  });
});
