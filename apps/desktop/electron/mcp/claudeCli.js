// Finding and running the `claude` command, for one-click setup of Claude
// Code (../ipc/agentClients.js). Claude Code rewrites ~/.claude.json all the
// time, from every open session; an outside program editing that file could
// put back what a session wrote a moment before. `claude mcp add` and
// `claude mcp remove` change it the way Claude Code itself does, so AfterFrame
// asks the command to, and only reads the file.
//
// A GUI app's PATH is the bare system one, so the usual install places come
// first (the native installer, Homebrew, npm's and bun's), then the user's
// login shell, which knows about nvm, volta and the like.

const { execFile } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

function knownPlaces(home, platform, env) {
  if (platform === "win32") {
    return [
      path.join(home, ".local", "bin", "claude.exe"),
      env.APPDATA && path.join(env.APPDATA, "npm", "claude.cmd"),
    ].filter(Boolean);
  }
  return [
    path.join(home, ".local", "bin", "claude"),
    path.join(home, ".claude", "local", "claude"),
    "/opt/homebrew/bin/claude",
    "/usr/local/bin/claude",
    path.join(home, ".npm-global", "bin", "claude"),
    path.join(home, ".bun", "bin", "claude"),
  ];
}

async function isFile(file) {
  try {
    return (await fs.stat(file)).isFile();
  } catch {
    return false;
  }
}

function run(file, args, options) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: 30_000, windowsHide: true, maxBuffer: 1024 * 1024, ...options }, (err, stdout, stderr) => {
      if (err) {
        err.stdout = stdout;
        err.stderr = stderr;
        reject(err);
      } else {
        resolve({ stdout, stderr });
      }
    });
  });
}

// The last line of output that is an existing absolute path: an interactive
// shell can print its own greeting before the answer.
async function lastPath(output) {
  const lines = String(output || "").split(/\r?\n/).map((l) => l.trim()).filter((l) => path.isAbsolute(l));
  for (const line of lines.reverse()) if (await isFile(line)) return line;
  return null;
}

async function askShell(env, platform) {
  try {
    if (platform === "win32") return await lastPath((await run("where", ["claude"], { timeout: 5_000 })).stdout);
    const shell = env.SHELL || (platform === "darwin" ? "/bin/zsh" : "/bin/sh");
    return await lastPath((await run(shell, ["-ilc", "command -v claude"], { timeout: 5_000, env: { ...process.env, ...env } })).stdout);
  } catch {
    return null;
  }
}

// Found: kept until it stops working. Not found: asked again after a while,
// in case the user installs it with Settings open.
let cache = null;
const MISS_TTL_MS = 30_000;

// AFTERFRAME_CLAUDE_CLI names the command outright ("none": there isn't
// one); the specs use it so a test never runs the real `claude`.
async function findClaudeCli(env = process.env, platform = process.platform) {
  if (env.AFTERFRAME_CLAUDE_CLI !== undefined) {
    return env.AFTERFRAME_CLAUDE_CLI && env.AFTERFRAME_CLAUDE_CLI !== "none" ? env.AFTERFRAME_CLAUDE_CLI : null;
  }
  if (cache?.path && await isFile(cache.path)) return cache.path;
  if (cache && !cache.path && Date.now() - cache.at < MISS_TTL_MS) return null;
  let found = null;
  for (const place of knownPlaces(os.homedir(), platform, env)) {
    if (await isFile(place)) { found = place; break; }
  }
  if (!found) found = await askShell(env, platform);
  cache = { path: found, at: Date.now() };
  return found;
}

// Runs `claude <args>`. Under AFTERFRAME_AGENT_HOME (the specs) the command
// sees that folder as home, so even a real `claude` would write there.
async function runClaude(cli, args, env = process.env) {
  const childEnv = { ...process.env, ...env };
  childEnv.PATH = [path.dirname(cli), childEnv.PATH, "/opt/homebrew/bin", "/usr/local/bin"].filter(Boolean).join(path.delimiter);
  if (env.AFTERFRAME_AGENT_HOME) {
    childEnv.HOME = env.AFTERFRAME_AGENT_HOME;
    childEnv.USERPROFILE = env.AFTERFRAME_AGENT_HOME;
    delete childEnv.CLAUDE_CONFIG_DIR;
  }
  // npm's claude.cmd only runs through cmd.exe. Every argument here is ours
  // (a server name, a 127.0.0.1 URL), none with cmd's special characters.
  const viaCmd = /\.(cmd|bat)$/i.test(cli);
  const file = viaCmd ? "cmd.exe" : cli;
  const argv = viaCmd ? ["/d", "/s", "/c", `"${[cli, ...args].map((a) => `"${a}"`).join(" ")}"`] : args;
  try {
    return await run(file, argv, { env: childEnv, windowsVerbatimArguments: viaCmd });
  } catch (err) {
    if (cache?.path === cli) cache = null;
    const detail = String(err.stderr || err.stdout || "").trim().split(/\r?\n/).pop() || err.message;
    throw new Error(`claude ${args.slice(0, 2).join(" ")}: ${detail}`, { cause: err });
  }
}

// What the user runs in a terminal when AfterFrame can't find the command.
const shellWord = (word) => (/^[\w.:/@-]+$/.test(word) ? word : `'${word.replace(/'/g, "'\\''")}'`);
const addCommand = ({ name, url }) => `claude mcp add --scope user --transport http ${shellWord(name)} ${shellWord(url)}`;
const removeCommand = (name) => `claude mcp remove --scope user ${shellWord(name)}`;

module.exports = { findClaudeCli, runClaude, addCommand, removeCommand, knownPlaces };
