// The renderer draws a document's nodes. It imports nothing that turns them into the layers
// and the state there were before them, or those into nodes: no doc/legacy*.js, no function
// so named. Those of shared/ are about a picture's turns alone. Its executors are of it too;
// what is in testing/ is the tests', whose documents are made of such layers.

import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const FILES = [
  ...readdirSync(HERE, { recursive: true }).map((path) => path.split(sep).join("/"))
    .filter((path) => path.endsWith(".js") && !path.includes(".test.") && !path.startsWith("testing/")),
  "../state/useSplitPicture.js",
];
// What the layers are drawn from is still made of nodes there.
const STILL = { "drawables.js": ["../doc/legacyLayers"] };

const IMPORTS = /^(?:import|export)\s+(?:([^"';]*?)\s+from\s+)?"([^"]+)"/gm;
const OLD = /(?:^|\/)legacy\w*(?:\.js)?$/;
const OLD_NAME = /\b(?:legacy[A-Z]\w*|\w+(?:To|From)Legacy)\b/;

const oldImportsOf = (source) => [...source.matchAll(IMPORTS)]
  .filter(([, names = "", from]) => !from.includes("/shared/") && (OLD.test(from) || OLD_NAME.test(names)))
  .map(([, , from]) => from);

describe("the renderer", () => {
  it("takes nothing of the layers there were before the nodes", () => {
    expect(FILES.length).toBeGreaterThan(40);
    expect(FILES).toEqual(expect.arrayContaining(["renderPlan.js", "executors/canvas2d.js", "executors/index.js"]));
    const found = FILES.map((file) => [file, oldImportsOf(readFileSync(join(HERE, file), "utf8"))]).filter(([, from]) => from.length > 0);
    expect(Object.fromEntries(found)).toEqual(STILL);
  });

  it("would be seen to, by the file it is of or by the name", () => {
    expect(oldImportsOf('import { fillOf } from "../doc/legacy";\nimport {\n  a,\n  stateFromLegacy,\n} from "../doc/somewhere";\nexport { b } from "../doc/legacyLayers";')).toEqual(["../doc/legacy", "../doc/somewhere", "../doc/legacyLayers"]);
    expect(oldImportsOf('import { d4FromLegacy } from "../../../../shared/editGeometry.mjs";\nimport { editOf } from "./editOf";')).toEqual([]);
  });
});
