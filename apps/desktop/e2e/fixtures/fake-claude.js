#!/usr/bin/env node
// Stands in for the `claude` command in tests of one-click agent setup
// (electron/ipc/agentClients.test.js, e2e/122): `mcp add` and `mcp remove`
// change $HOME/.claude.json the way the real command's user scope does, and
// every call is logged to $HOME/claude-calls.log. Copied into a temp folder
// and made executable by the test; never runs the real command.
const fs = require("node:fs");
const path = require("node:path");

const home = process.env.HOME;
const argv = process.argv.slice(2);
fs.appendFileSync(path.join(home, "claude-calls.log"), `${JSON.stringify(argv)}\n`);

const [command, sub, ...rest] = argv;
const positional = [];
for (let i = 0; i < rest.length; i += 1) {
  if (rest[i].startsWith("--")) i += 1; // --scope user, --transport http
  else positional.push(rest[i]);
}
if (command !== "mcp" || !["add", "remove"].includes(sub)) {
  console.error(`fake claude: unexpected ${argv.join(" ")}`);
  process.exit(2);
}

const file = path.join(home, ".claude.json");
const data = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
const [name, url] = positional;
data.mcpServers = data.mcpServers || {};
if (sub === "add") {
  if (data.mcpServers[name]) {
    console.error(`MCP server ${name} already exists in user config`);
    process.exit(1);
  }
  data.mcpServers[name] = { type: "http", url };
} else {
  if (!data.mcpServers[name]) {
    console.error(`No user-scoped MCP server found with name: ${name}`);
    process.exit(1);
  }
  delete data.mcpServers[name];
}
fs.writeFileSync(file, JSON.stringify(data, null, 2));
