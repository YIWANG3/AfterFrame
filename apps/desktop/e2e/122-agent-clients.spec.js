// Settings → Integrations: add AfterFrame to Claude Code and Codex in one
// click. Add writes the MCP server into the client's own config (keeping the
// rest of the file) and installs the bundled skill; the address it writes
// answers an MCP handshake; Remove puts the files back as they were. A client
// that isn't installed gets no button. The home folder is a throwaway one
// (AFTERFRAME_AGENT_HOME), never the real ~/.claude.json.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards, waitForMcp } = require("./helpers/app");

const SKILL = fs.readFileSync(path.join(__dirname, "..", "electron", "mcp", "skill", "SKILL.md"), "utf8");
const CLAUDE_JSON = JSON.stringify({ numStartups: 12, mcpServers: { figma: { type: "http", url: "http://127.0.0.1:3845/mcp" } } }, null, 2);
const CODEX_TOML = 'model = "gpt-5"\n\n[mcp_servers.figma]\nurl = "http://127.0.0.1:3845/mcp"\n';

let ctx;
let home;
let name;

test.beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-agent-home-"));
  fs.writeFileSync(path.join(home, ".claude.json"), CLAUDE_JSON, { mode: 0o600 });
  fs.mkdirSync(path.join(home, ".codex"));
  fs.writeFileSync(path.join(home, ".codex", "config.toml"), CODEX_TOML);
  // No ~/.cursor: Cursor isn't installed here.
  ctx = await launchApp({ testName: "agent-clients", env: { AFTERFRAME_AGENT_HOME: home } });
  await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
  name = await ctx.app.evaluate(({ app }) => (app.isPackaged ? "afterframe" : "afterframe-dev"));
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (home) fs.rmSync(home, { recursive: true, force: true });
});

const row = (id) => ctx.window.locator(`[data-agent-client='${id}']`);

async function openIntegrations() {
  await ctx.window.keyboard.press("ControlOrMeta+,");
  await ctx.window.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Integrations" }).click();
  await expect(ctx.window.locator("[data-mcp-status='running']")).toBeVisible({ timeout: 10_000 });
}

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

test("Add writes Claude Code's config and skill, and the address it writes answers MCP", async () => {
  await row("claudeCode").getByRole("button", { name: "Add" }).click();
  await expect(row("claudeCode")).toHaveAttribute("data-agent-state", "added");
  await expect(row("claudeCode")).toContainText("Added. New sessions will have it.");
  await expect(row("claudeCode").getByRole("button", { name: "Remove" })).toBeVisible();

  const config = JSON.parse(fs.readFileSync(path.join(home, ".claude.json"), "utf8"));
  expect(config.numStartups).toBe(12);
  expect(Object.keys(config.mcpServers)).toEqual(["figma", name]);
  expect(config.mcpServers[name]).toEqual({ type: "http", url: `http://127.0.0.1:${ctx.mcpPort}/mcp` });
  if (process.platform !== "win32") expect(fs.statSync(path.join(home, ".claude.json")).mode & 0o777).toBe(0o600);
  expect(fs.readFileSync(path.join(home, ".claude", "skills", "afterframe", "SKILL.md"), "utf8")).toBe(SKILL);

  // What an agent would connect to: the written URL's port does the handshake.
  const port = Number(new URL(config.mcpServers[name].url).port);
  const init = await waitForMcp(port);
  expect(init.serverInfo.name).toBe("afterframe");
});

test("Add appends Codex's table and leaves the rest of config.toml as it was", async () => {
  await row("codex").getByRole("button", { name: "Add" }).click();
  await expect(row("codex")).toHaveAttribute("data-agent-state", "added");
  expect(fs.readFileSync(path.join(home, ".codex", "config.toml"), "utf8"))
    .toBe(`${CODEX_TOML}\n[mcp_servers.${name}]\nurl = "http://127.0.0.1:${ctx.mcpPort}/mcp"\n`);
  expect(fs.existsSync(path.join(home, ".codex", "skills", "afterframe", "SKILL.md"))).toBe(true);
});

test("the state is read from disk: reopening Settings shows what the files say", async () => {
  await ctx.window.keyboard.press("Escape");
  await expect(ctx.window.locator("[data-settings-overlay]")).toHaveCount(0);
  // Someone deletes the skill by hand: Claude Code is half set up now.
  fs.rmSync(path.join(home, ".claude", "skills", "afterframe"), { recursive: true });
  await openIntegrations();
  await expect(row("claudeCode")).toHaveAttribute("data-agent-state", "partial");
  await expect(row("claudeCode")).toContainText(`Connected as ${name}, without the skill`);
  await row("claudeCode").getByRole("button", { name: "Update" }).click();
  await expect(row("claudeCode")).toHaveAttribute("data-agent-state", "added");
  expect(fs.existsSync(path.join(home, ".claude", "skills", "afterframe", "SKILL.md"))).toBe(true);
});

test("Remove puts both files back as they were", async () => {
  await row("claudeCode").getByRole("button", { name: "Remove" }).click();
  await expect(row("claudeCode")).toHaveAttribute("data-agent-state", "absent");
  expect(JSON.parse(fs.readFileSync(path.join(home, ".claude.json"), "utf8"))).toEqual(JSON.parse(CLAUDE_JSON));
  expect(fs.existsSync(path.join(home, ".claude", "skills", "afterframe"))).toBe(false);

  await row("codex").getByRole("button", { name: "Remove" }).click();
  await expect(row("codex")).toHaveAttribute("data-agent-state", "absent");
  expect(fs.readFileSync(path.join(home, ".codex", "config.toml"), "utf8")).toBe(CODEX_TOML);
});
