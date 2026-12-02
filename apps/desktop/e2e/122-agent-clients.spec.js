// Settings → Integrations: add AfterFrame to Claude Code and Codex in one
// click. Codex's config.toml is edited in place (a backup beside it, the rest
// of the file kept); Claude Code goes through `claude mcp add / remove`, here a
// fake command (fixtures/fake-claude.js), and without the command the button
// copies it for a terminal. Each Add installs the bundled skill; the address
// written answers an MCP handshake; Remove puts the files back. A client that
// isn't installed gets no button. The home folder is a throwaway one
// (AFTERFRAME_AGENT_HOME), never the real ~/.claude.json.

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards, waitForMcp } = require("./helpers/app");

const SKILL = fs.readFileSync(path.join(__dirname, "..", "electron", "mcp", "skill", "SKILL.md"), "utf8");
const CLAUDE_JSON = JSON.stringify({ numStartups: 12, mcpServers: { figma: { type: "http", url: "http://127.0.0.1:3845/mcp" } } }, null, 2);
const CODEX_TOML = 'model = "gpt-5"\n\n[mcp_servers.figma]\nurl = "http://127.0.0.1:3845/mcp"\n';
// The fake runs as a script with a shebang: not on Windows, where the
// fallback test below covers Claude Code.
const FAKE_CLI = process.platform !== "win32";

let ctx;
let home;
let name;

function makeHome() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-agent-home-"));
  fs.writeFileSync(path.join(dir, ".claude.json"), CLAUDE_JSON, { mode: 0o600 });
  fs.mkdirSync(path.join(dir, ".codex"));
  fs.writeFileSync(path.join(dir, ".codex", "config.toml"), CODEX_TOML);
  // No ~/.cursor: Cursor isn't installed here.
  return dir;
}

function fakeClaude(dir) {
  const cli = path.join(dir, "bin", "claude");
  fs.mkdirSync(path.dirname(cli));
  fs.copyFileSync(path.join(__dirname, "fixtures", "fake-claude.js"), cli);
  fs.chmodSync(cli, 0o755);
  return cli;
}

const claudeCalls = () => fs.readFileSync(path.join(home, "claude-calls.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
const row = (id) => ctx.window.locator(`[data-agent-client='${id}']`);

async function openIntegrations() {
  await ctx.window.keyboard.press("ControlOrMeta+,");
  await ctx.window.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Integrations" }).click();
  await expect(ctx.window.locator("[data-mcp-status='running']")).toBeVisible({ timeout: 10_000 });
}

async function closeSettings() {
  await ctx.window.keyboard.press("Escape");
  await expect(ctx.window.locator("[data-settings-overlay]")).toHaveCount(0);
}

test.describe("with the claude command", () => {
  test.skip(!FAKE_CLI, "the fake claude is a script with a shebang");

  test.beforeAll(async () => {
    home = makeHome();
    ctx = await launchApp({ testName: "agent-clients", env: { AFTERFRAME_AGENT_HOME: home, AFTERFRAME_CLAUDE_CLI: fakeClaude(home) } });
    await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
    name = await ctx.app.evaluate(({ app }) => (app.isPackaged ? "afterframe" : "afterframe-dev"));
  });

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    if (home) fs.rmSync(home, { recursive: true, force: true });
    ctx = null;
  });

  test("each client shows whether it can be added, and Cursor, not installed, has no button", async () => {
    await openIntegrations();
    const claude = row("claudeCode");
    await expect(claude).toHaveAttribute("data-agent-state", "absent");
    await expect(claude).toContainText(`Writes ${path.join("~", ".claude.json")} and ${path.join("~", ".claude", "skills", "afterframe")}`);
    await expect(row("codex")).toHaveAttribute("data-agent-state", "absent");
    await expect(row("cursor")).toHaveAttribute("data-agent-state", "missing");
    await expect(row("cursor")).toContainText("Not installed");
    await expect(row("cursor").getByRole("button")).toHaveCount(0);
  });

  test("Add for Claude Code runs `claude mcp add`, installs the skill, and the address answers MCP", async () => {
    await row("claudeCode").getByRole("button", { name: "Add" }).click();
    await expect(row("claudeCode")).toHaveAttribute("data-agent-state", "added");
    await expect(row("claudeCode")).toContainText("Added. New sessions will have it.");
    await expect(row("claudeCode").getByRole("button", { name: "Remove" })).toBeVisible();

    const url = `http://127.0.0.1:${ctx.mcpPort}/mcp`;
    expect(claudeCalls()).toEqual([["mcp", "add", "--scope", "user", "--transport", "http", name, url]]);
    const config = JSON.parse(fs.readFileSync(path.join(home, ".claude.json"), "utf8"));
    expect(config.numStartups).toBe(12);
    expect(config.mcpServers[name]).toEqual({ type: "http", url });
    expect(fs.existsSync(path.join(home, ".claude.json.afterframe-backup"))).toBe(false);
    const skillDir = path.join(home, ".claude", "skills", "afterframe");
    expect(fs.readFileSync(path.join(skillDir, "SKILL.md"), "utf8")).toBe(SKILL);
    expect(JSON.parse(fs.readFileSync(path.join(skillDir, ".afterframe-skill"), "utf8")).app).toBe("AfterFrame");

    // What an agent would connect to: the registered URL's port does the handshake.
    const init = await waitForMcp(Number(new URL(config.mcpServers[name].url).port));
    expect(init.serverInfo.name).toBe("afterframe");
  });

  test("Add for Codex appends its table, keeps a backup and leaves the rest of config.toml", async () => {
    await row("codex").getByRole("button", { name: "Add" }).click();
    await expect(row("codex")).toHaveAttribute("data-agent-state", "added");
    const config = path.join(home, ".codex", "config.toml");
    expect(fs.readFileSync(config, "utf8")).toBe(`${CODEX_TOML}\n[mcp_servers.${name}]\nurl = "http://127.0.0.1:${ctx.mcpPort}/mcp"\n`);
    expect(fs.readFileSync(`${config}.afterframe-backup`, "utf8")).toBe(CODEX_TOML);
    expect(fs.existsSync(path.join(home, ".codex", "skills", "afterframe", "SKILL.md"))).toBe(true);
  });

  test("the state is read from disk: a skill changed by hand offers Update, which keeps a copy", async () => {
    await closeSettings();
    const skillFile = path.join(home, ".codex", "skills", "afterframe", "SKILL.md");
    fs.writeFileSync(skillFile, `${SKILL}\nMy own rule.\n`);
    await openIntegrations();
    await expect(row("codex")).toHaveAttribute("data-agent-state", "partial");
    await expect(row("codex")).toContainText("The skill was changed here");
    await row("codex").getByRole("button", { name: "Update" }).click();
    await expect(row("codex")).toHaveAttribute("data-agent-state", "added");
    expect(fs.readFileSync(skillFile, "utf8")).toBe(SKILL);
    const backup = path.join(ctx.userDataDir, "agent-skill-backups", "codex", "SKILL.md");
    expect(fs.readFileSync(backup, "utf8")).toBe(`${SKILL}\nMy own rule.\n`);
  });

  test("Remove puts both clients back as they were", async () => {
    await row("claudeCode").getByRole("button", { name: "Remove" }).click();
    await expect(row("claudeCode")).toHaveAttribute("data-agent-state", "absent");
    expect(claudeCalls().at(-1)).toEqual(["mcp", "remove", "--scope", "user", name]);
    expect(JSON.parse(fs.readFileSync(path.join(home, ".claude.json"), "utf8"))).toEqual(JSON.parse(CLAUDE_JSON));
    expect(fs.existsSync(path.join(home, ".claude", "skills", "afterframe"))).toBe(false);

    await row("codex").getByRole("button", { name: "Remove" }).click();
    await expect(row("codex")).toHaveAttribute("data-agent-state", "absent");
    expect(fs.readFileSync(path.join(home, ".codex", "config.toml"), "utf8")).toBe(CODEX_TOML);
  });
});

test.describe("without the claude command", () => {
  test.beforeAll(async () => {
    home = makeHome();
    ctx = await launchApp({ testName: "agent-clients-nocli", env: { AFTERFRAME_AGENT_HOME: home, AFTERFRAME_CLAUDE_CLI: "none" } });
    await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
    name = await ctx.app.evaluate(({ app }) => (app.isPackaged ? "afterframe" : "afterframe-dev"));
  });

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    if (home) fs.rmSync(home, { recursive: true, force: true });
    ctx = null;
  });

  test("the button copies the command, the skill goes in, and coming back shows it added", async () => {
    await openIntegrations();
    const claude = row("claudeCode");
    await expect(claude).toContainText("Couldn't find the claude command");
    await claude.getByRole("button", { name: "Copy command" }).click();
    await expect(claude).toContainText("Copied. Run it in a terminal.");

    const url = `http://127.0.0.1:${ctx.mcpPort}/mcp`;
    expect(await ctx.app.evaluate(({ clipboard }) => clipboard.readText()))
      .toBe(`claude mcp add --scope user --transport http ${name} ${url}`);
    expect(fs.readFileSync(path.join(home, ".claude.json"), "utf8")).toBe(CLAUDE_JSON);
    expect(fs.existsSync(path.join(home, ".claude", "skills", "afterframe", "SKILL.md"))).toBe(true);
    await expect(claude).toHaveAttribute("data-agent-state", "partial");

    // The user runs it in a terminal and comes back to the window.
    const config = JSON.parse(CLAUDE_JSON);
    config.mcpServers[name] = { type: "http", url };
    fs.writeFileSync(path.join(home, ".claude.json"), JSON.stringify(config, null, 2));
    await ctx.window.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(claude).toHaveAttribute("data-agent-state", "added");
  });
});

test.describe("at launch", () => {
  let skills;

  test.beforeAll(async () => {
    home = makeHome();
    const install = (client, text, markerText = text) => {
      const dir = path.join(home, client, "skills", "afterframe");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "SKILL.md"), text);
      const sha256 = crypto.createHash("sha256").update(markerText).digest("hex");
      fs.writeFileSync(path.join(dir, ".afterframe-skill"), JSON.stringify({ app: "AfterFrame", version: "0.0.1", sha256 }));
      return path.join(dir, "SKILL.md");
    };
    skills = { untouched: install(".codex", "an older skill"), edited: install(".claude", "an older skill, edited", "an older skill") };
    // A dev build doesn't update skills by itself; the variable makes this one.
    ctx = await launchApp({ testName: "agent-skill-update", env: { AFTERFRAME_AGENT_HOME: home, AFTERFRAME_SKILL_AUTO_UPDATE: "1" } });
  });

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    if (home) fs.rmSync(home, { recursive: true, force: true });
    ctx = null;
  });

  test("an older skill nobody touched becomes this version's; an edited one stays", async () => {
    await expect.poll(() => fs.readFileSync(skills.untouched, "utf8"), { timeout: 10_000 }).toBe(SKILL);
    expect(fs.readFileSync(path.join(ctx.userDataDir, "agent-skill-backups", "codex", "SKILL.md"), "utf8")).toBe("an older skill");
    expect(fs.readFileSync(skills.edited, "utf8")).toBe("an older skill, edited");
  });
});
