// Settings → Integrations: add AfterFrame to Claude Code, Codex and Cursor in
// one click. Adding writes the MCP server into the client's own config file
// and puts AfterFrame's skill (../mcp/skill/SKILL.md) in the client's skills
// folder; removing takes both out again. The text edits are in
// ../mcp/clientConfigs.js; this file finds the files, reads and writes them.
//
// Writes go to a temporary file beside the target and are renamed over it, so
// a client reading at the same moment sees the old file or the new one, never
// half of one. The target keeps its permissions (~/.claude.json is 0600) and a
// symlinked dotfile stays a symlink: the file it points at is what changes.

const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { ConfigError, mcpState, addServer, removeServer } = require("../mcp/clientConfigs");

const SKILL_DIR_NAME = "afterframe";
const SKILL_SOURCE = path.join(__dirname, "..", "mcp", "skill", "SKILL.md");

// Paths are relative to the home folder. `detect`: any of these existing means
// the client is installed. A GUI app doesn't see CLAUDE_CONFIG_DIR or
// CODEX_HOME from the user's shell, so the default locations are the ones used.
const CLIENTS = [
  {
    id: "claudeCode",
    label: "Claude Code",
    detect: [".claude.json", ".claude"],
    config: ".claude.json",
    format: "json",
    entry: (url) => ({ type: "http", url }),
    skills: path.join(".claude", "skills"),
  },
  {
    id: "codex",
    label: "Codex",
    detect: [".codex"],
    config: path.join(".codex", "config.toml"),
    format: "toml",
    skills: path.join(".codex", "skills"),
  },
  {
    id: "cursor",
    label: "Cursor",
    detect: [".cursor"],
    config: path.join(".cursor", "mcp.json"),
    format: "json",
    entry: (url) => ({ url }),
    skills: path.join(".cursor", "skills"),
  },
];

// AFTERFRAME_AGENT_HOME stands in for the home folder in the e2e specs, so
// they never touch the real ~/.claude.json.
function homeDir(env = process.env) {
  return env.AFTERFRAME_AGENT_HOME || os.homedir();
}

async function exists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

async function readText(file) {
  try {
    return await fs.readFile(file, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

// Windows refuses to rename over a file another process has open; that
// passes in a moment.
async function renameWithRetry(from, to, attempts = 5) {
  for (let i = 1; ; i += 1) {
    try {
      return await fs.rename(from, to);
    } catch (err) {
      if (i >= attempts || !["EPERM", "EBUSY", "EACCES"].includes(err.code)) throw err;
      await new Promise((resolve) => setTimeout(resolve, 100 * i));
    }
  }
}

async function writeFileAtomic(file, text) {
  let target = file;
  try { target = await fs.realpath(file); } catch { /* new file */ }
  await fs.mkdir(path.dirname(target), { recursive: true });
  let mode = 0o600;
  try { mode = (await fs.stat(target)).mode & 0o777; } catch { /* new file: owner only */ }
  const temp = `${target}.afterframe-${process.pid}-${Date.now()}.tmp`;
  try {
    await fs.writeFile(temp, text, { mode });
    await fs.chmod(temp, mode);
    await renameWithRetry(temp, target);
  } catch (err) {
    await fs.rm(temp, { force: true });
    throw err;
  }
}

let bundledSkill = null;
async function readBundledSkill() {
  if (bundledSkill == null) bundledSkill = await fs.readFile(SKILL_SOURCE, "utf8");
  return bundledSkill;
}

// "~/.claude.json" for the hint under each row.
function displayPath(file, home) {
  const relative = path.relative(home, file);
  return relative.startsWith("..") || path.isAbsolute(relative) ? file : path.join("~", relative);
}

async function describe(client, target, env) {
  const home = homeDir(env);
  const configPath = path.join(home, client.config);
  const skillFile = path.join(home, client.skills, SKILL_DIR_NAME, "SKILL.md");
  const row = {
    id: client.id,
    label: client.label,
    configPath: displayPath(configPath, home),
    skillPath: displayPath(path.dirname(skillFile), home),
  };
  let detected = false;
  for (const name of client.detect) detected = detected || await exists(path.join(home, name));
  if (!detected) return { ...row, state: "missing" };

  let mcp;
  try {
    mcp = mcpState(client.format, await readText(configPath), target);
  } catch (err) {
    return { ...row, state: "error", error: err instanceof ConfigError ? err.code : "unreadable" };
  }
  const installed = await readText(skillFile);
  const skill = installed == null ? "absent" : installed === await readBundledSkill() ? "added" : "outdated";

  let state = "partial";
  if (mcp.state === "added" && skill === "added") state = "added";
  else if (mcp.state === "absent" && skill === "absent") state = "absent";
  return { ...row, state, mcp: mcp.state, skill, entry: mcp.entry };
}

async function listAgentClients(target, env = process.env) {
  if (!target) return [];
  return Promise.all(CLIENTS.map((client) => describe(client, target, env)));
}

async function addTo(client, target, env) {
  const home = homeDir(env);
  const configPath = path.join(home, client.config);
  const next = addServer(client.format, await readText(configPath), { ...target, entry: client.entry?.(target.url) });
  if (next != null) await writeFileAtomic(configPath, next);
  const skillFile = path.join(home, client.skills, SKILL_DIR_NAME, "SKILL.md");
  await writeFileAtomic(skillFile, await readBundledSkill());
}

async function removeFrom(client, target, env) {
  const home = homeDir(env);
  const configPath = path.join(home, client.config);
  const next = removeServer(client.format, await readText(configPath), target);
  if (next != null) await writeFileAtomic(configPath, next);
  // Only our own file; the folder goes only if that leaves it empty.
  const skillDir = path.join(home, client.skills, SKILL_DIR_NAME);
  await fs.rm(path.join(skillDir, "SKILL.md"), { force: true });
  try { await fs.rmdir(skillDir); } catch { /* absent, or holds the user's own files */ }
}

// One edit at a time: two quick clicks must not both read the file before
// either has written it.
let queue = Promise.resolve();

function setAgentClient(id, enabled, target, env = process.env) {
  const run = async () => {
    const client = CLIENTS.find((c) => c.id === id);
    if (!client) throw new Error(`Unknown agent client: ${id}`);
    if (!target) throw new Error("The MCP server is not running");
    const row = await describe(client, target, env);
    if (row.state === "missing" || row.state === "error") return listAgentClients(target, env);
    if (enabled) await addTo(client, target, env);
    else await removeFrom(client, target, env);
    return listAgentClients(target, env);
  };
  const result = queue.then(run, run);
  queue = result.catch(() => {});
  return result;
}

function register({ ipcMain, services }) {
  // Where the running server is and what agents call it; nothing to set up
  // while it isn't listening.
  const target = () => {
    const status = services.mcp?.getStatus();
    return status?.status === "running" ? { name: status.name, url: status.url } : null;
  };
  ipcMain.handle("app:agent-clients", () => listAgentClients(target()));
  ipcMain.handle("app:agent-client-set", (_event, id, enabled) => setAgentClient(String(id), Boolean(enabled), target()));
}

module.exports = { register, listAgentClients, setAgentClient, CLIENTS };
