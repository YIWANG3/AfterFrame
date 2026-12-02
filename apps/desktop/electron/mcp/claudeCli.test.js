// Finding the `claude` command and the commands handed to a terminal when it
// can't be found.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { findClaudeCli, addCommand, removeCommand, knownPlaces } = require("./claudeCli");

test("AFTERFRAME_CLAUDE_CLI names the command outright, or that there is none", async () => {
  assert.equal(await findClaudeCli({ AFTERFRAME_CLAUDE_CLI: "/x/claude" }), "/x/claude");
  assert.equal(await findClaudeCli({ AFTERFRAME_CLAUDE_CLI: "none" }), null);
  assert.equal(await findClaudeCli({ AFTERFRAME_CLAUDE_CLI: "" }), null);
});

test("the usual install places: native installer first, then Homebrew and the package managers", () => {
  const mac = knownPlaces("/Users/me", "darwin", {});
  assert.equal(mac[0], path.join("/Users/me", ".local", "bin", "claude"));
  assert.ok(mac.includes("/opt/homebrew/bin/claude"));
  const win = knownPlaces("C:\\Users\\me", "win32", { APPDATA: "C:\\Users\\me\\AppData\\Roaming" });
  assert.equal(win[0], path.join("C:\\Users\\me", ".local", "bin", "claude.exe"));
  assert.equal(win[1], path.join("C:\\Users\\me\\AppData\\Roaming", "npm", "claude.cmd"));
});

test("the copied commands use the user scope and quote what a shell would split", () => {
  assert.equal(
    addCommand({ name: "afterframe-dev", url: "http://127.0.0.1:41707/mcp" }),
    "claude mcp add --scope user --transport http afterframe-dev http://127.0.0.1:41707/mcp",
  );
  assert.equal(removeCommand("afterframe"), "claude mcp remove --scope user afterframe");
  assert.equal(removeCommand("my server's"), "claude mcp remove --scope user 'my server'\\''s'");
});
