// The scrim edit_asset's inputSchema declares (electron/mcp/tools/render.js) is
// the wash of the document the handler saves (renderBridge handleEdit,
// doc/agentRecipe.js), read with normalizeScrim. What the schema lists, and the
// defaults it states, are what that reads. electron/mcp/editAssetScrim.test.js
// checks that the server passes the scrim on unchanged.
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { docFromAgentRecipe } from "../components/editor/doc/agentRecipe";
import { normalizeScrim, OVERLAY_EDGES } from "../components/editor/render/canvasHelpers";

const require = createRequire(import.meta.url);
const renderTools = require("../../electron/mcp/tools/render.js");
const editAsset = renderTools({}).find((tool) => tool.name === "edit_asset");
const scrim = editAsset.inputSchema.properties.canvas.properties.scrim;

describe("edit_asset's canvas.scrim", () => {
  it("lists the edges and modes the editor draws, and takes no other edge", () => {
    expect(scrim.properties.edge.enum).toEqual(OVERLAY_EDGES);
    for (const edge of scrim.properties.edge.enum) expect(normalizeScrim({ edge }).edge).toBe(edge);
    for (const mode of scrim.properties.mode.enum) expect(normalizeScrim({ mode }).mode).toBe(mode);
    // One the schema does not list is drawn at the bottom, as it always was.
    expect(normalizeScrim({ edge: "middle" }).edge).toBe("bottom");
  });

  it("is read by every property it declares", () => {
    const stops = [{ pos: 0, color: "#102030", opacity: 0.2 }, { pos: 1, color: "#405060", opacity: 0.9 }];
    const given = { mode: "solid", color: "#102030", opacity: 40, edge: "left", coverage: 0.5, gradient: { angle: 90, stops } };
    expect(Object.keys(scrim.properties).sort()).toEqual(Object.keys(given).sort());
    const read = normalizeScrim(given);
    expect(read).toMatchObject({ mode: "solid", color: "#102030", opacity: 40, edge: "left", coverage: 0.5 });
    expect(read.gradient).toMatchObject({ angle: 90, stops });
    // The document's wash, under everything on the photo, is what it reads.
    const doc = docFromAgentRecipe({ canvas: { scrim: given } }, { s1: { w: 1200, h: 800 }, measure: () => 0 });
    const [wash] = doc.artboards[0].children[0].children;
    expect(wash).toMatchObject({ id: "scrim", ...read });
  });

  it("has the defaults its descriptions state", () => {
    const read = normalizeScrim({});
    expect(read).toMatchObject({
      mode: "gradient", color: "#000000", opacity: 100, edge: "bottom", coverage: 1,
      gradient: { angle: 180, stops: [{ pos: 0, color: "#000000", opacity: 0 }, { pos: 1, color: "#000000", opacity: 0.7 }] },
    });
    const stopOpacity = normalizeScrim({ gradient: { stops: [{ pos: 0, color: "#000000" }, { pos: 1, color: "#000000" }] } })
      .gradient.stops.map((stop) => stop.opacity);
    expect(stopOpacity).toEqual([1, 1]);

    // What the descriptions an agent reads say: the defaults above, word for word.
    const p = scrim.properties;
    const { angle, stops: [from, to] } = read.gradient;
    expectDefault(p.mode.description, read.mode);
    expectDefault(p.color.description, read.color);
    expectDefault(p.opacity.description, read.opacity);
    expectDefault(p.edge.description, read.edge);
    expectDefault(p.coverage.description, read.coverage);
    expectDefault(p.gradient.properties.angle.description, angle);
    expectDefault(p.gradient.properties.stops.items.properties.opacity.description, stopOpacity[0]);
    expect(to.color).toBe(from.color);
    expect(p.gradient.description).toContain(`Default: ${from.color} from opacity ${from.opacity} at the band's top to ${to.opacity} at its bottom`);
  });
});

// `description` says "default <value>", and not a longer number that starts with it.
function expectDefault(description, value) {
  const escaped = String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  expect(description).toMatch(new RegExp(`\\bdefault ${escaped}(?![\\w.])`, "i"));
}
