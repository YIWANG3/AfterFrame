// One-click agent setup against a throwaway home folder: which clients show,
// what Add and Remove write, and what they refuse to touch.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { listAgentClients, setAgentClient } = require("./agentClients");

const TARGET = { name: "afterframe", url: "http://127.0.0.1:41706/mcp" };
const SKILL = fs.readFileSync(path.join(__dirname, "..", "mcp", "skill", "SKILL.md"), "utf8");

function makeHome(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-agent-home-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return { home, env: { AFTERFRAME_AGENT_HOME: home } };
}

const byId = (list) => Object.fromEntries(list.map((c) => [c.id, c]));

test("nothing to set up while the server isn't running", async (t) => {
  const { env } = makeHome(t);
  assert.deepEqual(await listAgentClients(null, env), []);
});

test("a client that isn't installed shows as missing and can't be added", async (t) => {
  const { home, env } = makeHome(t);
  const list = byId(await listAgentClients(TARGET, env));
  assert.deepEqual(Object.keys(list), ["claudeCode", "codex", "cursor"]);
  for (const client of Object.values(list)) assert.equal(client.state, "missing");
  await setAgentClient("cursor", true, TARGET, env);
  assert.ok(!fs.existsSync(path.join(home, ".cursor")));
});

test("add writes the server and the skill, remove takes both out", async (t) => {
  const { home, env } = makeHome(t);
  fs.mkdirSync(path.join(home, ".codex"));
  fs.writeFileSync(path.join(home, ".codex", "config.toml"), 'model = "gpt-5"\n');
  fs.mkdirSync(path.join(home, ".cursor"));

  assert.equal(byId(await listAgentClients(TARGET, env)).codex.state, "absent");
  const after = byId(await setAgentClient("codex", true, TARGET, env));
  assert.equal(after.codex.state, "added");
  assert.equal(after.codex.configPath, path.join("~", ".codex", "config.toml"));
  assert.equal(after.cursor.state, "absent", "only the client clicked changes");
  assert.equal(
    fs.readFileSync(path.join(home, ".codex", "config.toml"), "utf8"),
    `model = "gpt-5"\n\n[mcp_servers.afterframe]\nurl = "${TARGET.url}"\n`,
  );
  assert.equal(fs.readFileSync(path.join(home, ".codex", "skills", "afterframe", "SKILL.md"), "utf8"), SKILL);

  const removed = byId(await setAgentClient("codex", false, TARGET, env));
  assert.equal(removed.codex.state, "absent");
  assert.equal(fs.readFileSync(path.join(home, ".codex", "config.toml"), "utf8"), 'model = "gpt-5"\n');
  assert.ok(!fs.existsSync(path.join(home, ".codex", "skills", "afterframe")));
});

test("Claude Code's config keeps its permissions and stays a symlink", { skip: process.platform === "win32" }, async (t) => {
  const { home, env } = makeHome(t);
  const real = path.join(home, "dotfiles", "claude.json");
  fs.mkdirSync(path.dirname(real));
  fs.writeFileSync(real, JSON.stringify({ numStartups: 7 }, null, 2), { mode: 0o600 });
  fs.symlinkSync(real, path.join(home, ".claude.json"));

  assert.equal(byId(await setAgentClient("claudeCode", true, TARGET, env)).claudeCode.state, "added");
  assert.ok(fs.lstatSync(path.join(home, ".claude.json")).isSymbolicLink());
  assert.equal(fs.statSync(real).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(fs.readFileSync(real, "utf8")), {
    numStartups: 7,
    mcpServers: { afterframe: { type: "http", url: TARGET.url } },
  });
  assert.deepEqual(fs.readdirSync(path.dirname(real)), ["claude.json"], "no temporary file left behind");
});

test("a server set up by hand is kept; Update only adds the skill", async (t) => {
  const { home, env } = makeHome(t);
  const config = path.join(home, ".claude.json");
  const text = JSON.stringify({ mcpServers: { "afterframe-prod": { type: "http", url: TARGET.url } } }, null, 2);
  fs.writeFileSync(config, text);

  const before = byId(await listAgentClients(TARGET, env)).claudeCode;
  assert.deepEqual([before.state, before.mcp, before.skill, before.entry], ["partial", "added", "absent", "afterframe-prod"]);
  assert.equal(byId(await setAgentClient("claudeCode", true, TARGET, env)).claudeCode.state, "added");
  assert.equal(fs.readFileSync(config, "utf8"), text);
  assert.ok(fs.existsSync(path.join(home, ".claude", "skills", "afterframe", "SKILL.md")));
});

test("a skill that differs from this version's is outdated", async (t) => {
  const { home, env } = makeHome(t);
  await fs.promises.mkdir(path.join(home, ".cursor"));
  await setAgentClient("cursor", true, TARGET, env);
  fs.writeFileSync(path.join(home, ".cursor", "skills", "afterframe", "SKILL.md"), "old");
  const client = byId(await listAgentClients(TARGET, env)).cursor;
  assert.deepEqual([client.state, client.mcp, client.skill], ["partial", "added", "outdated"]);
});

test("remove leaves the user's own files in the skill folder", async (t) => {
  const { home, env } = makeHome(t);
  fs.mkdirSync(path.join(home, ".cursor"));
  await setAgentClient("cursor", true, TARGET, env);
  const extra = path.join(home, ".cursor", "skills", "afterframe", "notes.md");
  fs.writeFileSync(extra, "mine");
  await setAgentClient("cursor", false, TARGET, env);
  assert.ok(fs.existsSync(extra));
  assert.ok(!fs.existsSync(path.join(path.dirname(extra), "SKILL.md")));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, ".cursor", "mcp.json"), "utf8")), { mcpServers: {} });
});

test("a config it can't read is reported and left alone", async (t) => {
  const { home, env } = makeHome(t);
  fs.mkdirSync(path.join(home, ".cursor"));
  const config = path.join(home, ".cursor", "mcp.json");
  fs.writeFileSync(config, "{ // my servers\n}");
  const client = byId(await setAgentClient("cursor", true, TARGET, env)).cursor;
  assert.deepEqual([client.state, client.error], ["error", "invalid"]);
  assert.equal(fs.readFileSync(config, "utf8"), "{ // my servers\n}");
  assert.ok(!fs.existsSync(path.join(home, ".cursor", "skills")));
});

test("two clicks at once both land", async (t) => {
  const { home, env } = makeHome(t);
  fs.mkdirSync(path.join(home, ".codex"));
  fs.mkdirSync(path.join(home, ".cursor"));
  await Promise.all([setAgentClient("codex", true, TARGET, env), setAgentClient("cursor", true, TARGET, env)]);
  const list = byId(await listAgentClients(TARGET, env));
  assert.equal(list.codex.state, "added");
  assert.equal(list.cursor.state, "added");
});
