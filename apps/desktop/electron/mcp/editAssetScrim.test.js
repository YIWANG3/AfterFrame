// edit_asset's canvas.scrim: the wash the editor draws over the photo
// (src/components/editor/render/canvasHelpers.js, normalizeScrim and
// drawScrim), which the tool hands to the renderer as it is given. Its
// inputSchema declares it with the values that code reads. The server checks
// no argument against a schema (server.js: tools/call hands the arguments to
// the handler), so declaring it changes no call: one off the schema is passed
// on as before, as a format off the schema is. Driven through the real
// JSON-RPC endpoint with a fake renderer; e2e 28-mcp-render checks the scrim in
// a saved file, and src/agent/editAssetScrim.test.js that the editor reads the
// values the schema lists.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createMcpServer } = require("./server");

// The scrim e2e 28-mcp-render saves, and a frame template's (frameTemplates.js),
// the other shape the editor reads.
const SCRIM = { mode: "solid", color: "#102030", opacity: 40, edge: "bottom", coverage: 0.5 };
const TEMPLATE_SCRIM = { edge: "top", from: "rgba(0,0,0,0)", to: "rgba(0,0,0,0.45)", height: 0.3 };
const GRADIENT = {
  mode: "gradient", opacity: 80, edge: "left", coverage: 0.4,
  gradient: { angle: 90, stops: [{ pos: 0, color: "#000000", opacity: 0.7 }, { pos: 1, color: "#000000", opacity: 0 }] },
};

// Why `value` does not fit `schema`, by the keywords these schemas use, or null.
function misfit(value, schema, at = "") {
  const kind = Array.isArray(value) ? "array" : typeof value;
  if (schema.type && schema.type !== kind) return `${at || "the value"}: ${kind}, not ${schema.type}`;
  if (schema.enum && !schema.enum.includes(value)) return `${at}: ${JSON.stringify(value)}, not one of ${schema.enum.join(", ")}`;
  if (kind === "array" && schema.items) {
    for (const [i, item] of value.entries()) {
      const off = misfit(item, schema.items, `${at}[${i}]`);
      if (off) return off;
    }
  }
  if (kind === "object" && schema.properties) {
    for (const [key, member] of Object.entries(value)) {
      const off = schema.properties[key] && misfit(member, schema.properties[key], `${at}.${key}`);
      if (off) return off;
    }
  }
  return null;
}

// A server with one photo, and the edits its renderer is asked for.
async function server(t) {
  const catalogPath = fs.mkdtempSync(path.join(os.tmpdir(), "af-mcp-scrim-"));
  const edits = [];
  const mcp = createMcpServer({
    catalog: { state: () => ({ currentCatalogPath: catalogPath, catalogHasDb: () => true }) },
    commands: {
      async assetDetail({ assetId }) {
        return { asset_id: assetId, image_path: path.join(catalogPath, "photo.jpg") };
      },
    },
    tasks: {},
    services: {},
    agentBridge: {
      requireWindow() {},
      async askRenderer(kind, payload) {
        edits.push({ kind, payload });
        return { asset: { asset_id: `edit${edits.length}` }, saved_path: payload.savePath };
      },
    },
  }, { port: 0 });
  await mcp.start();
  t.after(async () => {
    await new Promise((resolve) => mcp.server.close(resolve));
    fs.rmSync(catalogPath, { recursive: true, force: true });
  });
  async function rpc(method, params) {
    const res = await fetch(`http://127.0.0.1:${mcp.server.address().port}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    return (await res.json()).result;
  }
  // The edit the renderer was asked for.
  async function edit(args) {
    const result = await rpc("tools/call", { name: "edit_asset", arguments: { asset_id: "photo", ...args } });
    assert.equal(result.isError, false, result.content?.[0]?.text);
    return edits.at(-1).payload;
  }
  return { rpc, edit };
}

test("edit_asset declares canvas.scrim with the values the editor reads", async (t) => {
  const { rpc } = await server(t);
  const { tools } = await rpc("tools/list", {});
  const { inputSchema } = tools.find((tool) => tool.name === "edit_asset");
  const scrim = inputSchema.properties.canvas.properties.scrim;
  assert.equal(scrim.type, "object");
  assert.deepEqual(scrim.properties.edge.enum, ["bottom", "top", "left", "right"]);
  assert.deepEqual(scrim.properties.mode.enum, ["solid", "gradient"]);
  assert.deepEqual(Object.keys(scrim.properties.gradient.properties.stops.items.properties), ["pos", "color", "opacity"]);

  for (const value of [SCRIM, TEMPLATE_SCRIM, GRADIENT]) assert.equal(misfit(value, scrim), null);
  for (const edge of scrim.properties.edge.enum) assert.equal(misfit({ ...SCRIM, edge }, scrim), null);
  assert.equal(misfit({ ...SCRIM, mode: "gradient" }, scrim), null);
  // Off the schema as a format other than jpeg or png is.
  assert.match(misfit({ ...SCRIM, edge: "middle" }, scrim), /^\.edge: "middle", not one of/);
  assert.match(misfit({ ...SCRIM, opacity: "40" }, scrim), /^\.opacity: string, not number/);
  assert.match(misfit("webp", inputSchema.properties.format), /not one of jpeg, png/);
});

test("edit_asset hands the renderer the scrim as given, and none where none is given", async (t) => {
  const { edit } = await server(t);
  const pad = { top: 0.05, right: 0.05, bottom: 0.18, left: 0.05 };
  const text = [{ type: "text", text: "AFTERFRAME", x: 0.35, y: 0.8, size: 0.05 }];

  for (const scrim of [SCRIM, TEMPLATE_SCRIM, GRADIENT]) {
    const canvas = { pad, bg: "#ffffff", scrim };
    assert.deepEqual((await edit({ canvas, layers: text })).canvas, canvas);
  }
  assert.deepEqual((await edit({ canvas: { scrim: SCRIM } })).canvas, { scrim: SCRIM });
  assert.deepEqual((await edit({ canvas: { pad } })).canvas, { pad });
  assert.deepEqual((await edit({ layers: text })).canvas, {});

  // Not checked against the schema, as nothing is: passed on as before.
  const offSchema = { ...SCRIM, edge: "middle" };
  assert.deepEqual((await edit({ canvas: { scrim: offSchema } })).canvas, { scrim: offSchema });
  assert.equal(path.extname((await edit({ canvas: { scrim: SCRIM }, format: "webp" })).savePath), ".jpg");
});
