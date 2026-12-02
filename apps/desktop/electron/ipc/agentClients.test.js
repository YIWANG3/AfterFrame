// One-click agent setup against a throwaway home folder: which clients show,
// what Add and Remove write, what they back up, and what they refuse to touch.
// Claude Code goes through a fake `claude` (e2e/fixtures/fake-claude.js) or,
// with AFTERFRAME_CLAUDE_CLI=none, through the copy-a-command fallback.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { listAgentClients, setAgentClient, updateInstalledSkills } = require("./agentClients");

const TARGET = { name: "afterframe", url: "http://127.0.0.1:41706/mcp" };
const SKILL = fs.readFileSync(path.join(__dirname, "..", "mcp", "skill", "SKILL.md"), "utf8");
const FAKE_CLAUDE = path.join(__dirname, "..", "..", "e2e", "fixtures", "fake-claude.js");
const sha256 = (text) => crypto.createHash("sha256").update(text).digest("hex");

function makeHome(t, { cli = false } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-agent-home-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  let claude = "none";
  if (cli) {
    claude = path.join(home, "bin", "claude");
    fs.mkdirSync(path.dirname(claude));
    fs.copyFileSync(FAKE_CLAUDE, claude);
    fs.chmodSync(claude, 0o755);
  }
  const backupDir = path.join(home, "app-data", "agent-skill-backups");
  const env = { AFTERFRAME_AGENT_HOME: home, AFTERFRAME_CLAUDE_CLI: claude };
  return { home, env, opts: { env, backupDir }, backupDir };
}

const byId = (list) => Object.fromEntries(list.map((c) => [c.id, c]));
const calls = (home) => fs.readFileSync(path.join(home, "claude-calls.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l));

test("nothing to set up while the server isn't running", async (t) => {
  const { env } = makeHome(t);
  assert.deepEqual(await listAgentClients(null, env), []);
});

test("a client that isn't installed shows as missing and can't be added", async (t) => {
  const { home, env, opts } = makeHome(t);
  const list = byId(await listAgentClients(TARGET, env));
  assert.deepEqual(Object.keys(list), ["claudeCode", "codex", "cursor"]);
  for (const client of Object.values(list)) assert.equal(client.state, "missing");
  await setAgentClient("cursor", true, TARGET, opts);
  assert.ok(!fs.existsSync(path.join(home, ".cursor")));
});

test("Codex: add writes the server, a backup and the skill; remove takes them out", async (t) => {
  const { home, env, opts } = makeHome(t);
  const config = path.join(home, ".codex", "config.toml");
  fs.mkdirSync(path.dirname(config));
  fs.writeFileSync(config, 'model = "gpt-5"\n');
  fs.mkdirSync(path.join(home, ".cursor"));

  assert.equal(byId(await listAgentClients(TARGET, env)).codex.state, "absent");
  const after = byId(await setAgentClient("codex", true, TARGET, opts));
  assert.equal(after.codex.state, "added");
  assert.equal(after.codex.configPath, path.join("~", ".codex", "config.toml"));
  assert.equal(after.cursor.state, "absent", "only the client clicked changes");
  assert.equal(fs.readFileSync(config, "utf8"), `model = "gpt-5"\n\n[mcp_servers.afterframe]\nurl = "${TARGET.url}"\n`);
  assert.equal(fs.readFileSync(`${config}.afterframe-backup`, "utf8"), 'model = "gpt-5"\n');
  const skillDir = path.join(home, ".codex", "skills", "afterframe");
  assert.equal(fs.readFileSync(path.join(skillDir, "SKILL.md"), "utf8"), SKILL);
  const marker = JSON.parse(fs.readFileSync(path.join(skillDir, ".afterframe-skill"), "utf8"));
  assert.equal(marker.app, "AfterFrame");
  assert.equal(marker.sha256, sha256(SKILL));

  const removed = byId(await setAgentClient("codex", false, TARGET, opts));
  assert.equal(removed.codex.state, "absent");
  assert.equal(fs.readFileSync(config, "utf8"), 'model = "gpt-5"\n');
  assert.ok(!fs.existsSync(skillDir));
});

test("Cursor's config keeps its permissions and stays a symlink", { skip: process.platform === "win32" }, async (t) => {
  const { home, opts } = makeHome(t);
  const real = path.join(home, "dotfiles", "cursor-mcp.json");
  fs.mkdirSync(path.dirname(real));
  fs.writeFileSync(real, JSON.stringify({ mcpServers: { figma: { url: "http://127.0.0.1:3845/mcp" } } }, null, 2), { mode: 0o600 });
  fs.mkdirSync(path.join(home, ".cursor"));
  fs.symlinkSync(real, path.join(home, ".cursor", "mcp.json"));

  assert.equal(byId(await setAgentClient("cursor", true, TARGET, opts)).cursor.state, "added");
  assert.ok(fs.lstatSync(path.join(home, ".cursor", "mcp.json")).isSymbolicLink());
  assert.equal(fs.statSync(real).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(fs.readFileSync(real, "utf8")).mcpServers, {
    figma: { url: "http://127.0.0.1:3845/mcp" },
    afterframe: { url: TARGET.url },
  });
  // The backup sits beside the real file, as private as it.
  assert.deepEqual(fs.readdirSync(path.dirname(real)).sort(), ["cursor-mcp.json", "cursor-mcp.json.afterframe-backup"]);
  assert.equal(fs.statSync(`${real}.afterframe-backup`).mode & 0o777, 0o600);
});

test("Claude Code goes through `claude mcp add / remove`, never writing ~/.claude.json itself", { skip: process.platform === "win32" }, async (t) => {
  const { home, env, opts } = makeHome(t, { cli: true });
  const config = path.join(home, ".claude.json");
  fs.writeFileSync(config, JSON.stringify({ numStartups: 4, mcpServers: { "afterframe-prod": { type: "http", url: "http://127.0.0.1:9/mcp" } } }, null, 2));

  const before = byId(await listAgentClients(TARGET, env)).claudeCode;
  assert.equal(before.cli, true);
  assert.equal(before.state, "absent");
  const after = byId(await setAgentClient("claudeCode", true, TARGET, opts)).claudeCode;
  assert.equal(after.state, "added");
  assert.deepEqual(calls(home), [["mcp", "add", "--scope", "user", "--transport", "http", "afterframe", TARGET.url]]);
  assert.ok(!fs.existsSync(`${config}.afterframe-backup`), "the command changed the file, not AfterFrame");
  assert.ok(fs.existsSync(path.join(home, ".claude", "skills", "afterframe", "SKILL.md")));

  // An entry at our URL under another name is ours too: Remove asks for both.
  const data = JSON.parse(fs.readFileSync(config, "utf8"));
  data.mcpServers.mine = { type: "http", url: TARGET.url };
  fs.writeFileSync(config, JSON.stringify(data, null, 2));
  const removed = byId(await setAgentClient("claudeCode", false, TARGET, opts)).claudeCode;
  assert.equal(removed.state, "absent");
  assert.deepEqual(calls(home).slice(1), [["mcp", "remove", "--scope", "user", "afterframe"], ["mcp", "remove", "--scope", "user", "mine"]]);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(config, "utf8")).mcpServers), ["afterframe-prod"]);
});

test("Claude Code at an old address: remove, then add", { skip: process.platform === "win32" }, async (t) => {
  const { home, opts } = makeHome(t, { cli: true });
  fs.writeFileSync(path.join(home, ".claude.json"), JSON.stringify({ mcpServers: { afterframe: { type: "http", url: "http://127.0.0.1:9/mcp" } } }));
  assert.equal(byId(await setAgentClient("claudeCode", true, TARGET, opts)).claudeCode.state, "added");
  assert.deepEqual(calls(home).map((c) => c[1]), ["remove", "add"]);
});

test("Claude Code without the command: the row carries it to copy, and the skill still goes in", async (t) => {
  const { home, env, opts } = makeHome(t);
  const config = path.join(home, ".claude.json");
  const text = JSON.stringify({ numStartups: 4 }, null, 2);
  fs.writeFileSync(config, text);

  const row = byId(await listAgentClients(TARGET, env)).claudeCode;
  assert.equal(row.cli, false);
  assert.equal(row.command, `claude mcp add --scope user --transport http afterframe ${TARGET.url}`);
  const after = byId(await setAgentClient("claudeCode", true, TARGET, opts)).claudeCode;
  assert.deepEqual([after.state, after.mcp, after.skill], ["partial", "absent", "added"]);
  assert.equal(fs.readFileSync(config, "utf8"), text);

  // The user ran it; now Remove hands over the remove command and takes the skill out.
  fs.writeFileSync(config, JSON.stringify({ mcpServers: { afterframe: { type: "http", url: TARGET.url } } }));
  const added = byId(await listAgentClients(TARGET, env)).claudeCode;
  assert.equal(added.state, "added");
  assert.equal(added.removeCommand, "claude mcp remove --scope user afterframe");
  const removed = byId(await setAgentClient("claudeCode", false, TARGET, opts)).claudeCode;
  assert.deepEqual([removed.mcp, removed.skill], ["added", "absent"]);
});

test("a server set up by hand is kept; Update only adds the skill", async (t) => {
  const { home, env, opts } = makeHome(t);
  const config = path.join(home, ".claude.json");
  const text = JSON.stringify({ mcpServers: { "afterframe-prod": { type: "http", url: TARGET.url } } }, null, 2);
  fs.writeFileSync(config, text);

  const before = byId(await listAgentClients(TARGET, env)).claudeCode;
  assert.deepEqual([before.state, before.mcp, before.skill, before.entry], ["partial", "added", "absent", "afterframe-prod"]);
  assert.equal(before.command, undefined, "nothing to copy: the server is there");
  assert.equal(byId(await setAgentClient("claudeCode", true, TARGET, opts)).claudeCode.state, "added");
  assert.equal(fs.readFileSync(config, "utf8"), text);
});

test("a skill changed by hand is modified: Update and Remove keep a copy of it", async (t) => {
  const { home, env, opts, backupDir } = makeHome(t);
  fs.mkdirSync(path.join(home, ".cursor"));
  await setAgentClient("cursor", true, TARGET, opts);
  const skillFile = path.join(home, ".cursor", "skills", "afterframe", "SKILL.md");
  fs.writeFileSync(skillFile, `${SKILL}\nMy own rule.\n`);
  const client = byId(await listAgentClients(TARGET, env)).cursor;
  assert.deepEqual([client.state, client.skill], ["partial", "modified"]);

  await setAgentClient("cursor", true, TARGET, opts);
  assert.equal(fs.readFileSync(skillFile, "utf8"), SKILL);
  assert.equal(fs.readFileSync(path.join(backupDir, "cursor", "SKILL.md"), "utf8"), `${SKILL}\nMy own rule.\n`);

  fs.writeFileSync(skillFile, "mine again");
  await setAgentClient("cursor", false, TARGET, opts);
  assert.ok(!fs.existsSync(skillFile));
  assert.equal(fs.readFileSync(path.join(backupDir, "cursor", "SKILL.md"), "utf8"), "mine again");
});

test("at launch, an older skill nobody touched becomes this version's; a changed one stays", async (t) => {
  const { home, env, opts, backupDir } = makeHome(t);
  const install = (client, text, markerText = text) => {
    const dir = path.join(home, client, "skills", "afterframe");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "SKILL.md"), text);
    fs.writeFileSync(path.join(dir, ".afterframe-skill"), JSON.stringify({ app: "AfterFrame", version: "0.0.1", sha256: sha256(markerText) }));
    return path.join(dir, "SKILL.md");
  };
  fs.mkdirSync(path.join(home, ".codex"));
  fs.mkdirSync(path.join(home, ".cursor"));
  const old = install(".codex", "the old skill");
  const changed = install(".cursor", "the old skill, edited", "the old skill");

  const before = byId(await listAgentClients(TARGET, env));
  assert.equal(before.codex.skill, "outdated");
  assert.equal(before.cursor.skill, "modified");
  assert.deepEqual(await updateInstalledSkills(opts), ["codex"]);
  assert.equal(fs.readFileSync(old, "utf8"), SKILL);
  assert.equal(fs.readFileSync(path.join(backupDir, "codex", "SKILL.md"), "utf8"), "the old skill");
  assert.equal(fs.readFileSync(changed, "utf8"), "the old skill, edited");
});

test("remove leaves the user's own files in the skill folder", async (t) => {
  const { home, opts } = makeHome(t);
  fs.mkdirSync(path.join(home, ".cursor"));
  await setAgentClient("cursor", true, TARGET, opts);
  const extra = path.join(home, ".cursor", "skills", "afterframe", "notes.md");
  fs.writeFileSync(extra, "mine");
  await setAgentClient("cursor", false, TARGET, opts);
  assert.deepEqual(fs.readdirSync(path.dirname(extra)), ["notes.md"]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, ".cursor", "mcp.json"), "utf8")), { mcpServers: {} });
});

test("a config it can't read is reported and left alone", async (t) => {
  const { home, opts } = makeHome(t);
  fs.mkdirSync(path.join(home, ".cursor"));
  const config = path.join(home, ".cursor", "mcp.json");
  fs.writeFileSync(config, "{ // my servers\n}");
  const client = byId(await setAgentClient("cursor", true, TARGET, opts)).cursor;
  assert.deepEqual([client.state, client.error], ["error", "invalid"]);
  assert.equal(fs.readFileSync(config, "utf8"), "{ // my servers\n}");
  assert.ok(!fs.existsSync(path.join(home, ".cursor", "skills")));
});

test("two clicks at once both land", async (t) => {
  const { home, env, opts } = makeHome(t);
  fs.mkdirSync(path.join(home, ".codex"));
  fs.mkdirSync(path.join(home, ".cursor"));
  await Promise.all([setAgentClient("codex", true, TARGET, opts), setAgentClient("cursor", true, TARGET, opts)]);
  const list = byId(await listAgentClients(TARGET, env));
  assert.equal(list.codex.state, "added");
  assert.equal(list.cursor.state, "added");
});
