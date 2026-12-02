// Settings → Integrations: add AfterFrame to Claude Code, Codex and Cursor in
// one click. Adding puts the MCP server in the client's configuration and
// AfterFrame's skill (../mcp/skill/SKILL.md) in the client's skills folder;
// removing takes both out again.
//
// Claude Code is changed through its own `claude mcp add / remove`
// (../mcp/claudeCli.js) and its ~/.claude.json only read: Claude Code
// rewrites that file from every open session. Without the command the user
// gets it to copy into a terminal. Codex's and Cursor's files are edited here
// (../mcp/clientConfigs.js holds the text edits): a copy of the file goes to
// <file>.afterframe-backup first, then the new text is written to a temporary
// file and renamed over the old one, so a client reading at that moment sees
// one whole file or the other. The file keeps its permissions, and a symlinked
// dotfile stays a symlink: the file it points at is what changes.
//
// The skill folder gets a marker (.afterframe-skill) with the hash of the
// SKILL.md AfterFrame wrote. That tells three cases apart: this version's
// skill, an older one AfterFrame wrote and nobody touched (replaced at launch
// by a packaged build, see updateInstalledSkills), and one the user changed or
// AfterFrame didn't write, which is never replaced or removed without a copy
// going to the app's data folder first.

const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { ConfigError, mcpState, addServer, removeServer } = require("../mcp/clientConfigs");
const { findClaudeCli, runClaude, addCommand, removeCommand } = require("../mcp/claudeCli");

const SKILL_DIR_NAME = "afterframe";
const SKILL_MARKER = ".afterframe-skill";
const SKILL_SOURCE = path.join(__dirname, "..", "mcp", "skill", "SKILL.md");
const APP_VERSION = require("../../package.json").version;

// AFTERFRAME_AGENT_HOME stands in for the home folder in the specs, so they
// never touch the real ~/.claude.json. Outside them, CLAUDE_CONFIG_DIR and
// CODEX_HOME move those clients' files, as they do for the clients (a GUI app
// launched from Finder rarely has either).
function locations(client, env) {
  const home = env.AFTERFRAME_AGENT_HOME || os.homedir();
  const moved = !env.AFTERFRAME_AGENT_HOME && client.movedBy && env[client.movedBy];
  return {
    home,
    detect: moved ? [moved] : client.detect.map((name) => path.join(home, name)),
    config: moved ? path.join(moved, path.basename(client.config)) : path.join(home, client.config),
    skillDir: path.join(moved || path.join(home, path.dirname(client.skills)), path.basename(client.skills), SKILL_DIR_NAME),
  };
}

const CLIENTS = [
  {
    id: "claudeCode",
    label: "Claude Code",
    detect: [".claude.json", ".claude"],
    config: ".claude.json",
    format: "json",
    viaCli: true,
    movedBy: "CLAUDE_CONFIG_DIR",
    skills: path.join(".claude", "skills"),
  },
  {
    id: "codex",
    label: "Codex",
    detect: [".codex"],
    config: path.join(".codex", "config.toml"),
    format: "toml",
    movedBy: "CODEX_HOME",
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

// backup: copy what is there to <file>.afterframe-backup first (copyFile
// keeps its permissions). newMode: the permissions of a file that didn't exist.
async function writeFileAtomic(file, text, { backup = false, newMode = 0o600 } = {}) {
  let target = file;
  try { target = await fs.realpath(file); } catch { /* new file */ }
  await fs.mkdir(path.dirname(target), { recursive: true });
  let mode = newMode;
  try {
    mode = (await fs.stat(target)).mode & 0o777;
    if (backup) await fs.copyFile(target, `${target}.afterframe-backup`);
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
  }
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

// "~/.claude.json" for the hint under each row.
function displayPath(file, home) {
  const relative = path.relative(home, file);
  return relative.startsWith("..") || path.isAbsolute(relative) ? file : path.join("~", relative);
}

// ── The skill ──

let bundledSkill = null;
async function readBundledSkill() {
  if (bundledSkill == null) bundledSkill = await fs.readFile(SKILL_SOURCE, "utf8");
  return bundledSkill;
}

const sha256 = (text) => crypto.createHash("sha256").update(text).digest("hex");

// "absent", "added" (this version's), "outdated" (an older one AfterFrame
// wrote, untouched) or "modified" (changed by the user, or not AfterFrame's).
async function skillState(skillDir) {
  const installed = await readText(path.join(skillDir, "SKILL.md"));
  if (installed == null) return "absent";
  if (installed === await readBundledSkill()) return "added";
  let marker = null;
  try { marker = JSON.parse(await readText(path.join(skillDir, SKILL_MARKER))); } catch { /* none, or not ours */ }
  return marker?.sha256 === sha256(installed) ? "outdated" : "modified";
}

// Before replacing or removing a skill that isn't this version's, its
// SKILL.md goes to <app data>/agent-skill-backups/<client>/.
async function backUpSkill(client, skillDir, backupDir) {
  const installed = await readText(path.join(skillDir, "SKILL.md"));
  if (installed == null || !backupDir || installed === await readBundledSkill()) return;
  const dir = path.join(backupDir, client.id);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "SKILL.md"), installed);
}

async function installSkill(client, skillDir, backupDir) {
  const skill = await readBundledSkill();
  await backUpSkill(client, skillDir, backupDir);
  await writeFileAtomic(path.join(skillDir, "SKILL.md"), skill, { newMode: 0o644 });
  const marker = { app: "AfterFrame", version: APP_VERSION, sha256: sha256(skill) };
  await writeFileAtomic(path.join(skillDir, SKILL_MARKER), `${JSON.stringify(marker)}\n`, { newMode: 0o644 });
}

async function removeSkill(client, skillDir, backupDir) {
  await backUpSkill(client, skillDir, backupDir);
  await fs.rm(path.join(skillDir, "SKILL.md"), { force: true });
  await fs.rm(path.join(skillDir, SKILL_MARKER), { force: true });
  // The folder goes only if that leaves it empty.
  try { await fs.rmdir(skillDir); } catch { /* absent, or holds the user's own files */ }
}

// ── Rows ──

async function describe(client, target, env) {
  const where = locations(client, env);
  const row = {
    id: client.id,
    label: client.label,
    configPath: displayPath(where.config, where.home),
    skillPath: displayPath(where.skillDir, where.home),
  };
  let detected = false;
  for (const place of where.detect) detected = detected || await exists(place);
  if (!detected) return { ...row, state: "missing" };

  let mcp;
  let text;
  try {
    text = await readText(where.config);
    mcp = mcpState(client.format, text, target);
  } catch (err) {
    return { ...row, state: "error", error: err instanceof ConfigError ? err.code : "unreadable" };
  }
  const skill = await skillState(where.skillDir);

  let state = "partial";
  if (mcp.state === "added" && skill === "added") state = "added";
  else if (mcp.state === "absent" && skill === "absent") state = "absent";
  const out = { ...row, state, mcp: mcp.state, skill, entry: mcp.entry };

  if (client.viaCli) {
    // Without the command, the renderer copies these for a terminal.
    out.cli = Boolean(await findClaudeCli(env));
    if (mcp.state === "absent") out.command = addCommand(target);
    if (mcp.state === "outdated") out.command = `${removeCommand(target.name)} && ${addCommand(target)}`;
    const names = ownEntries(client, text, target);
    if (names.length) out.removeCommand = names.map(removeCommand).join(" && ");
  }
  return out;
}

// The config's entries that are AfterFrame's: our name, or our URL.
function ownEntries(client, text, target) {
  const next = removeServer(client.format, text, target);
  if (next == null) return [];
  const before = JSON.parse(text).mcpServers || {};
  const after = JSON.parse(next).mcpServers || {};
  return Object.keys(before).filter((name) => !(name in after));
}

async function listAgentClients(target, env = process.env) {
  if (!target) return [];
  return Promise.all(CLIENTS.map((client) => describe(client, target, env)));
}

async function addTo(client, target, env, backupDir) {
  const where = locations(client, env);
  const text = await readText(where.config);
  if (client.viaCli) {
    const { state } = mcpState(client.format, text, target);
    const cli = state === "added" ? null : await findClaudeCli(env);
    if (cli) {
      if (state === "outdated") await runClaude(cli, ["mcp", "remove", "--scope", "user", target.name], env);
      await runClaude(cli, ["mcp", "add", "--scope", "user", "--transport", "http", target.name, target.url], env);
    }
  } else {
    const next = addServer(client.format, text, { ...target, entry: client.entry?.(target.url) });
    if (next != null) await writeFileAtomic(where.config, next, { backup: true });
  }
  await installSkill(client, where.skillDir, backupDir);
}

async function removeFrom(client, target, env, backupDir) {
  const where = locations(client, env);
  const text = await readText(where.config);
  if (client.viaCli) {
    const cli = await findClaudeCli(env);
    if (cli) {
      for (const name of ownEntries(client, text, target)) await runClaude(cli, ["mcp", "remove", "--scope", "user", name], env);
    }
  } else {
    const next = removeServer(client.format, text, target);
    if (next != null) await writeFileAtomic(where.config, next, { backup: true });
  }
  await removeSkill(client, where.skillDir, backupDir);
}

// One edit at a time: two quick clicks must not both read the file before
// either has written it.
let queue = Promise.resolve();
function serially(run) {
  const result = queue.then(run, run);
  queue = result.catch(() => {});
  return result;
}

function setAgentClient(id, enabled, target, { env = process.env, backupDir = null } = {}) {
  return serially(async () => {
    const client = CLIENTS.find((c) => c.id === id);
    if (!client) throw new Error(`Unknown agent client: ${id}`);
    if (!target) throw new Error("The MCP server is not running");
    const row = await describe(client, target, env);
    if (row.state === "missing" || row.state === "error") return listAgentClients(target, env);
    if (enabled) await addTo(client, target, env, backupDir);
    else await removeFrom(client, target, env, backupDir);
    return listAgentClients(target, env);
  });
}

// At launch: a skill an older AfterFrame installed, and nobody changed since,
// becomes this version's. One the user changed stays; Settings offers Update.
function updateInstalledSkills({ env = process.env, backupDir = null } = {}) {
  return serially(async () => {
    const updated = [];
    for (const client of CLIENTS) {
      const { skillDir } = locations(client, env);
      if (await skillState(skillDir) !== "outdated") continue;
      await installSkill(client, skillDir, backupDir);
      updated.push(client.id);
    }
    return updated;
  });
}

function register({ ipcMain, services, getUserDataPath, isPackaged }) {
  const backupDir = () => path.join(getUserDataPath(), "agent-skill-backups");
  // Where the running server is and what agents call it; nothing to set up
  // while it isn't listening.
  const target = () => {
    const status = services.mcp?.getStatus();
    return status?.status === "running" ? { name: status.name, url: status.url } : null;
  };
  ipcMain.handle("app:agent-clients", () => listAgentClients(target()));
  ipcMain.handle("app:agent-client-set", (_event, id, enabled) => (
    setAgentClient(String(id), Boolean(enabled), target(), { backupDir: backupDir() })
  ));
  // A dev build and the release would each put their own copy back, so only
  // a packaged build updates skills by itself (and the specs, which ask).
  if (isPackaged || process.env.AFTERFRAME_SKILL_AUTO_UPDATE === "1") {
    updateInstalledSkills({ backupDir: backupDir() })
      .then((updated) => { if (updated.length) console.log(`[agents] updated the AfterFrame skill for ${updated.join(", ")}`); })
      .catch((err) => console.warn("[agents] skill update failed:", err.message));
  }
}

module.exports = { register, listAgentClients, setAgentClient, updateInstalledSkills, CLIENTS };
