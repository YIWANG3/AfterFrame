const test = require("node:test");
const assert = require("node:assert/strict");
const { createTools, describeTool } = require("./tools");

test("each registered tool declares its effect and has both titles", () => {
  const tools = createTools({ deps: {}, commands: {} });
  for (const tool of tools) {
    assert.ok(["read", "add", "modify"].includes(tool.effect), tool.name);
    for (const locale of ["en", "zh-CN"]) {
      const { title } = describeTool(tool, locale);
      assert.ok(title.trim() && title !== tool.name, tool.name);
    }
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
