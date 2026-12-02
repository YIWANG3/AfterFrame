// The config edits behind one-click agent setup. The rule they all hold to:
// AfterFrame's entry goes in or comes out, and every other byte of the
// user's file stays as it was.
const test = require("node:test");
const assert = require("node:assert/strict");
const { ConfigError, mcpState, addServer, removeServer } = require("./clientConfigs");

const URL = "http://127.0.0.1:41706/mcp";
const TARGET = { name: "afterframe", url: URL };
const CLAUDE_ENTRY = { type: "http", url: URL };

// ── JSON (Claude Code, Cursor) ──

test("json: adds the server to a missing or empty file", () => {
  for (const text of [null, "", "{}\n"]) {
    const next = addServer("json", text, { ...TARGET, entry: CLAUDE_ENTRY });
    assert.deepEqual(JSON.parse(next), { mcpServers: { afterframe: CLAUDE_ENTRY } });
    assert.ok(next.endsWith("\n"));
  }
});

test("json: keeps the rest of the file and the other servers, in order", () => {
  const text = JSON.stringify({ numStartups: 3, mcpServers: { other: { command: "x" } }, projects: { "/a": {} } }, null, 2);
  const next = addServer("json", text, { ...TARGET, entry: CLAUDE_ENTRY });
  const data = JSON.parse(next);
  assert.deepEqual(Object.keys(data), ["numStartups", "mcpServers", "projects"]);
  assert.deepEqual(Object.keys(data.mcpServers), ["other", "afterframe"]);
  assert.deepEqual(data.projects, { "/a": {} });
  // The file had no trailing newline; it still hasn't.
  assert.ok(!next.endsWith("\n"));
});

test("json: a server already pointing at our URL under another name counts, and nothing is written", () => {
  const text = JSON.stringify({ mcpServers: { "afterframe-prod": { type: "http", url: URL } } });
  assert.deepEqual(mcpState("json", text, TARGET), { state: "added", entry: "afterframe-prod" });
  assert.equal(addServer("json", text, { ...TARGET, entry: CLAUDE_ENTRY }), null);
});

test("json: our name at another address is outdated, and adding replaces it", () => {
  const text = JSON.stringify({ mcpServers: { afterframe: { type: "http", url: "http://127.0.0.1:9/mcp" } } });
  assert.equal(mcpState("json", text, TARGET).state, "outdated");
  assert.deepEqual(JSON.parse(addServer("json", text, { ...TARGET, entry: CLAUDE_ENTRY })).mcpServers, { afterframe: CLAUDE_ENTRY });
});

test("json: remove takes out our name and anything at our URL, nothing else", () => {
  const text = JSON.stringify({
    mcpServers: { afterframe: CLAUDE_ENTRY, "afterframe-prod": { url: URL }, figma: { url: "http://127.0.0.1:3845/mcp" } },
  }, null, 2);
  assert.deepEqual(JSON.parse(removeServer("json", text, TARGET)).mcpServers, { figma: { url: "http://127.0.0.1:3845/mcp" } });
  assert.equal(removeServer("json", JSON.stringify({ mcpServers: { figma: {} } }), TARGET), null);
  assert.equal(removeServer("json", null, TARGET), null);
});

test("json: a file that isn't a JSON object is reported, not overwritten", () => {
  for (const text of ["{ // comment\n}", "[1]", JSON.stringify({ mcpServers: [] })]) {
    assert.throws(() => addServer("json", text, { ...TARGET, entry: CLAUDE_ENTRY }), (err) => err instanceof ConfigError && err.code === "invalid");
  }
});

// ── TOML (Codex) ──

const CODEX = `model = "gpt-5"
developer_instructions = """
Keep it short.
[not_a_table]
"""

[mcp_servers]

[mcp_servers.node_repl]
command = "node"
args = [
  ["a", "b"],
  [1, 2]
]

[mcp_servers.node_repl.env]
NODE_PATH = "/x" # the path

# Projects Codex trusts
[projects."/Users/me/code"]
trust_level = "trusted"
`;

test("toml: appends a table and leaves every existing line alone", () => {
  assert.equal(mcpState("toml", CODEX, TARGET).state, "absent");
  const next = addServer("toml", CODEX, TARGET);
  assert.equal(next, `${CODEX}\n[mcp_servers.afterframe]\nurl = "${URL}"\n`);
  assert.equal(mcpState("toml", next, TARGET).state, "added");
  // Adding again changes nothing.
  assert.equal(addServer("toml", next, TARGET), null);
});

test("toml: a new file gets just the table", () => {
  assert.equal(addServer("toml", null, TARGET), `[mcp_servers.afterframe]\nurl = "${URL}"\n`);
});

test("toml: a server at our URL under another name or a quoted name counts", () => {
  const prod = `${CODEX}\n[mcp_servers.afterframe-prod]\nurl = "${URL}"\n`;
  assert.deepEqual(mcpState("toml", prod, TARGET), { state: "added", entry: "afterframe-prod" });
  const quoted = `[mcp_servers."afterframe"]\nurl = 'http://127.0.0.1:1/mcp'\n`;
  assert.deepEqual(mcpState("toml", quoted, TARGET), { state: "outdated", entry: "afterframe" });
});

test("toml: updating an outdated entry takes its sub-tables too and keeps the next table's comment", () => {
  const text = `[mcp_servers.afterframe]
url = "http://127.0.0.1:9/mcp"
enabled = true

# Projects Codex trusts
[projects."/a"]
trust_level = "trusted"

[mcp_servers.afterframe.env]
X = "1"
`;
  assert.equal(addServer("toml", text, TARGET), `# Projects Codex trusts
[projects."/a"]
trust_level = "trusted"

[mcp_servers.afterframe]
url = "${URL}"
`);
});

test("toml: remove gives back the file as it was before adding", () => {
  const added = addServer("toml", CODEX, TARGET);
  assert.equal(removeServer("toml", added, TARGET), CODEX);
  // From the middle of a file, too.
  const middle = `a = 1\n\n[mcp_servers.afterframe]\nurl = "${URL}"\n\n[b]\nc = 2\n`;
  assert.equal(removeServer("toml", middle, TARGET), "a = 1\n\n[b]\nc = 2\n");
  assert.equal(removeServer("toml", CODEX, TARGET), null);
});

test("toml: the server defined inline or by dotted keys is reported, not edited", () => {
  const inline = `[mcp_servers]\nafterframe = { url = "${URL}" }\n`;
  const dotted = `mcp_servers.afterframe.url = "${URL}"\n`;
  const whole = `mcp_servers = { }\n`;
  for (const text of [inline, dotted, whole]) {
    assert.throws(() => mcpState("toml", text, TARGET), (err) => err instanceof ConfigError && err.code === "unsupported");
  }
  // Someone else's server defined inline doesn't stop us.
  assert.equal(mcpState("toml", `[mcp_servers]\nother = { url = "x" }\n`, TARGET).state, "absent");
});

test("toml: a file with Windows line endings gets Windows line endings", () => {
  const next = addServer("toml", 'model = "gpt-5"\r\n', TARGET);
  assert.equal(next, `model = "gpt-5"\r\n\r\n[mcp_servers.afterframe]\r\nurl = "${URL}"\r\n`);
});
