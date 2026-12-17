const test = require("node:test");
const assert = require("node:assert/strict");
const { createTools, describeTool } = require("./tools");

test("each registered tool declares its effect and has both titles", () => {
  const tools = createTools({ deps: {}, commands: {} });
  const names = tools.map((t) => t.name).sort();
  for (const titles of [
    require("../../src/i18n/locales/en/mcp.json"),
    require("../../src/i18n/locales/zh-CN/mcp.json"),
  ]) {
    assert.deepEqual(Object.keys(titles).sort(), names);
  }
  for (const tool of tools) {
    assert.ok(["read", "add", "modify"].includes(tool.effect), tool.name);
    for (const locale of ["en", "zh-CN"]) {
      const { title } = describeTool(tool, locale);
      assert.ok(title.trim() && title !== tool.name, tool.name);
    }
  }
});

test("only search can reconcile missing originals while browsing", async () => {
  let sweeps = 0;
  const tools = createTools({
    requireCatalog: () => "test",
    commands: {
      verifyAssets: async () => { sweeps++; },
      browseImages: async () => [],
      browseMapPoints: async () => [],
      catalogStats: async () => ({}),
      findByKeywords: async () => ({}),
    },
  });
  for (const [name, args] of [
    ["browse_map", {}],
    ["get_library_stats", { filters: { missing: true } }],
    ["find_by_list", { keywords: ["123"], status: "missing" }],
    ["search_assets", { missing: true }],
  ]) {
    const tool = tools.find((t) => t.name === name);
    await tool.handler(args);
    const checksDisk = name === "search_assets";
    assert.equal(sweeps, checksDisk ? 1 : 0, name);
    const { annotations } = describeTool(tool);
    assert.equal(annotations.readOnlyHint, !checksDisk, name);
    assert.equal(annotations.destructiveHint, checksDisk, name);
  }
});

test("unknown effects default to a possible destructive change and stay private", () => {
  const tool = { name: "future_tool", description: "Example", inputSchema: { type: "object" } };
  for (const effect of [undefined, "unexpected"]) {
    const listed = describeTool({ ...tool, effect, handler: () => {} });
    assert.deepEqual(listed, {
      ...tool,
      title: tool.name,
      annotations: { title: tool.name, readOnlyHint: false, destructiveHint: true },
    });
  }
});
