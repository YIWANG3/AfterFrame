// Icons have one look: index.css gives every lucide icon its line and the wash in its closed
// shapes, and where one is used only its size is said. Three things can break that without
// anything failing: a size or a line set by hand, a lucide update that reorders an icon's paths,
// and one that redraws an icon that is copied in ui/washedIcons.js.
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as lucide from "lucide-react";
import { describe, expect, it } from "vitest";
import { ICON_SIZES } from "./components/DesignSystemPanel";
import * as washed from "./ui/washedIcons";

const root = path.resolve(import.meta.dirname, "..");
const sources = ["src", "features"].flatMap((dir) => fs.readdirSync(path.join(root, dir), { recursive: true }).map((file) => path.join(dir, file)))
  .filter((file) => file.endsWith(".jsx") && !file.endsWith(".test.jsx"))
  .map((file) => [file.split(path.sep).join("/"), fs.readFileSync(path.join(root, file), "utf8")]);

// Lucide's names a file imports, by the name it uses them under.
function importsOf(code) {
  const lists = [...code.matchAll(/import \{([^}]*)\} from "lucide-react"/g)].flatMap(([, list]) => list.split(","));
  return new Map(lists.map((entry) => entry.trim().split(" as ")).filter(([name]) => name).map(([name, as]) => [as ?? name, name]));
}

const shapes = (Icon) => [...renderToStaticMarkup(createElement(Icon)).matchAll(/<(path|rect|circle|ellipse|line|polygon|polyline)\b([^>]*)>/g)]
  .map(([, tag, attrs]) => ({ tag, attrs, d: / d="([^"]*)"/.exec(attrs)?.[1] }));

describe("icons", () => {
  // Smaller than 12px, in a 14px box, a pill of its own height or a thumbnail's corner; the
  // marks at the end of a layer's row; the keys.
  const SMALL = [
    /<Check className="h-2\.5 w-2\.5 [^"]*stroke-\[1\.5\]"/,
    /^src\/components\/editor\/layers\/LayerRow\.jsx <(Eye|EyeOff|Lock|LockOpen) className="h-3\.5 /,
    /^src\/components\/editor\/components\/InsertBar\.jsx <Plus [^>]*h-2 /,
    /^src\/components\/Inspector\.jsx <Icon className="h-2 /,
    /^src\/components\/settings\/KeyCaps\.jsx <Icon /,
  ];

  it("are 16 or 12 px with the line of index.css, or larger with a line of 1.5", () => {
    const wrong = [];
    const sizes = new Set();
    let seen = 0;
    for (const [file, code] of sources) {
      const names = importsOf(code);
      for (const [tag, name, attrs] of code.matchAll(/<([A-Z]\w*)\b([^>]*)/g)) {
        if (!names.has(name) && name !== "Icon") continue; // <Icon>: one that was handed in
        seen += 1;
        const px = Number(/\bsize=\{(\d+)\}/.exec(attrs)?.[1] ?? NaN);
        const unit = /\bh-(\d+(?:\.5)?)(?=[\s"`])/.exec(attrs)?.[1];
        const size = px || (unit ? unit * 4 : null);
        const large = size > 16 || /\bh-(?:1\/3|\[\d+%\])/.test(attrs);
        const line = /stroke-\[([^\]]+)\]/.exec(attrs)?.[1];
        const said = `${file} ${tag}`;
        if (SMALL.some((allowed) => allowed.test(said))) continue;
        if (size) sizes.add(size);
        if (/strokeWidth/.test(attrs) || /\bh-\[\d+px\]/.test(attrs) || (size && size < 20 && size !== 16 && size !== 12)
          || (large ? line !== "1.5" : line && !(line === "1.5" && (name === "Check" || !size)))) wrong.push(said);
      }
    }
    expect(seen).toBeGreaterThan(400);
    expect(wrong).toEqual([]);
    // The design system page shows each of them, with its line.
    const classes = [...sizes].sort((a, b) => a - b).map((size) => `h-${size / 4} w-${size / 4}${size > 16 ? " stroke-[1.5]" : ""}`);
    expect(ICON_SIZES).toEqual(classes);
  });

  it("that index.css picks a path of still have a body there", () => {
    const css = fs.readFileSync(path.join(root, "src/index.css"), "utf8");
    const rule = css.slice(css.indexOf(':where(svg.lucide[fill="none"]'), css.indexOf("fill-opacity: 0.2;"));
    const byClass = new Map();
    for (const [, code] of sources) {
      for (const name of importsOf(code).values()) {
        const Icon = lucide[name];
        if (!Icon || name === "createLucideIcon") continue;
        for (const cls of /class="([^"]*)"/.exec(renderToStaticMarkup(createElement(Icon)))[1].split(" ")) byClass.set(`.${cls}`, Icon);
      }
    }
    const picks = [...rule.matchAll(/(?::is\(([^()]*)\)|(\.lucide-[\w-]+)) > path(:first-of-type|:nth-of-type\((\d)\))?(?=[,\n])/g)]
      .flatMap(([, list, one, , nth]) => (one ? [one] : list.split(",").map((cls) => cls.trim())).map((cls) => [cls, Number(nth ?? 1)]));
    expect(picks.length).toBeGreaterThan(20);
    for (const [cls, nth] of picks) {
      expect(byClass.has(cls), `${cls} is an icon in use`).toBe(true);
      const { d } = shapes(byClass.get(cls)).filter(({ tag }) => tag === "path")[nth - 1];
      // A body is curves; what is drawn on it (an arrow, a plus, a slash) is a few straight lines.
      if (!/pin-off|star-off/.test(cls)) expect(d, cls).toMatch(/[acq][^a-z]*/i);
      expect(d.length, cls).toBeGreaterThan(cls === ".lucide-pin-off" ? 5 : 40);
    }
  });

  it.each(Object.keys(washed))("%s is lucide's own drawing over its wash", (name) => {
    const [wash, ...lines] = shapes(washed[name]);
    expect(wash.attrs).toContain('stroke="none"');
    expect(wash.d).toMatch(/Z$/);
    expect(lines.map(({ tag, d }) => [tag, d])).toEqual(shapes(lucide[name]).map(({ tag, d }) => [tag, d]));
    // Lucide's is not used beside it: it has no wash.
    expect(sources.filter(([, code]) => [...importsOf(code).values()].includes(name)).map(([file]) => file)).toEqual([]);
  });
});
