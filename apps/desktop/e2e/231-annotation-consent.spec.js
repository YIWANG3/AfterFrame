// Connecting a service sends nothing. The approval is for this recipient and
// these photos only. A one-item test must leave the rest for another decision.
const { test, expect } = require("@playwright/test");
const http = require("node:http");
const path = require("node:path");
const fs = require("node:fs");
const { sqlite } = require("./helpers/sqlite");
const { launchApp, closeApp, callTool, galleryCards } = require("./helpers/app");

test("connect from a photo, cancel, try one of two, and approve the remaining photo separately", async () => {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (data) => { body += data; });
    req.on("end", () => {
      requests.push(JSON.parse(body));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ caption: "Test photo", tags: ["garden"] }) } }] }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  let ctx;
  try {
    ctx = await launchApp({ testName: "annotation-consent" });
    const w = ctx.window;
    const cards = galleryCards(w).and(w.locator('[data-asset-id^="image_"]'));
    await cards.first().click();
    const dialog = w.getByTestId("annotation-consent");
    await w.getByRole("button", { name: "Annotate with AI", exact: true }).first().click();
    await expect(dialog).toContainText("Connecting won’t send photos");
    await dialog.getByRole("button", { name: "Use ChatGPT account" }).click();
    await expect(w.getByRole("button", { name: "Continue with ChatGPT" })).toBeVisible();
    await w.getByRole("button", { name: "Cancel", exact: true }).last().click();
    await expect(dialog).toBeVisible();
    await expect(w.locator("[data-settings-overlay]")).toHaveCount(0);
    await dialog.getByRole("button", { name: "Connect another service…" }).click();
    await expect(w.getByText("Auto-annotation providers")).toBeVisible();
    const editor = w.locator('[data-layer="overlayTop"]').filter({ hasText: "New Provider" }).last();
    await editor.getByRole("combobox").first().selectOption("openai_compatible");
    await editor.getByRole("textbox").first().fill("Studio");
    await editor.getByPlaceholder("https://openrouter.ai/api/v1").fill("http://127.0.0.1:" + server.address().port + "/v1");
    await editor.getByPlaceholder("model-id").fill("fixture");
    // The photo flow must stay in the editor until a save actually succeeds.
    await ctx.app.evaluate(({ ipcMain }) => {
      const channel = "workspace:update-annotation-provider";
      const commit = ipcMain._invokeHandlers.get(channel);
      ipcMain.removeHandler(channel);
      ipcMain.handleOnce(channel, () => {
        ipcMain.handle(channel, commit);
        throw new Error("Failed to save provider");
      });
    });
    const save = editor.getByRole("button", { name: "Save and use", exact: true });
    await save.click();
    await expect(editor.getByRole("alert")).toContainText("Try again");
    await expect(editor.getByRole("textbox").first()).toHaveValue("Studio");
    expect(requests).toHaveLength(0);
    await save.click();
    await expect(w.locator("[data-settings-overlay]")).toHaveCount(0);
    await expect(dialog).toContainText("127.0.0.1");
    await expect(dialog).toContainText("Studio");
    await expect(dialog).toContainText("GPS");
    await expect(dialog).toContainText("512 px");
    await expect(dialog).toContainText("may charge");
    expect(requests).toHaveLength(0);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await cards.nth(1).click({ modifiers: ["Shift"] });
    await cards.nth(1).click({ button: "right" });
    const menu = w.getByTestId("gallery-context-menu");
    await menu.getByText("Annotate with AI", { exact: true }).hover();
    await menu.getByText("Annotate 2 (skip done)", { exact: true }).click();
    await expect(dialog).toContainText("2 items");
    expect(requests).toHaveLength(0);
    if (process.env.AF_LABEL_SHOTS) {
      await w.evaluate(() => window.__afterframeTest.setLocale("zh-CN"));
      await expect(dialog).toContainText("本次发送不会开启自动标注");
      for (const theme of ["light", "dark"]) {
        await w.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
        await w.screenshot({ path: path.join(process.env.AF_LABEL_SHOTS, "labels-" + theme + ".png"), animations: "disabled" });
      }
      await w.evaluate(() => window.__afterframeTest.setLocale("en"));
    }
    await dialog.getByRole("button", { name: "Try 1 item" }).click();
    await expect(dialog.getByTestId("annotation-sample")).toContainText("garden", { timeout: 15_000 });
    expect(requests).toHaveLength(1);
    await expect(dialog.getByRole("button", { name: "Try 1 item" })).toHaveCount(0);
    await dialog.getByRole("button", { name: "Send 1 preview" }).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => requests.length).toBe(2);
    expect((await w.evaluate(() => window.mediaWorkspace.getAnnotationSettings())).autoOnImport).toBeFalsy();
    expect(requests[0].messages).not.toEqual(requests[1].messages);
  } finally {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    server.close();
  }
});

test("a service switch after review requires a fresh decision and never calls the replacement", async () => {
  const { app, window: w, userDataDir } = await launchApp({ testName: "annotation-recipient" });
  try {
    const switchTo = (id) => w.evaluate((name) => window.mediaWorkspace.saveAnnotationSettings({
      activeProviderId: name, providers: [{ id: name, name, type: "openai_compatible", baseUrl: "http://127.0.0.1:1/v1", model: "fixture" }],
    }), id);
    await switchTo("First");
    await galleryCards(w).first().click();
    await w.locator(".app-toolbar button").first().click();
    await w.getByRole("button", { name: "Re-annotate All" }).click();
    const modal = w.getByTestId("annotation-consent");
    await expect(modal).toContainText("First");
    await switchTo("Second");
    await modal.getByRole("button", { name: /^Send/ }).click();
    await expect(modal.getByRole("alert")).toContainText("Couldn’t confirm");
    expect((await w.evaluate(() => window.mediaWorkspace.getAnnotationJobStatus())).jobId).toBeNull();
    await modal.getByRole("button", { name: "Check again" }).click();
    await expect(modal).toContainText("Second");
    await w.keyboard.press("Escape");
    await w.evaluate(() => window.mediaWorkspace.saveAnnotationSettings({ activeProviderId: null }));
    await w.locator(".app-toolbar button").first().click();
    await w.getByRole("button", { name: "Re-annotate All" }).click();
    await expect(modal).toContainText("Choose a saved service");
    await expect(modal.getByRole("button", { name: /^Send/ })).toHaveCount(0);
    await w.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("an invalid service can be changed, and opening a different library drops the old request", async () => {
  const { app, window: w, catalogDir, userDataDir } = await launchApp({ testName: "annotation-switch" });
  try {
    await w.evaluate(() => window.mediaWorkspace.saveAnnotationSettings({
      activeProviderId: "bad", providers: [{ id: "bad", name: "Old", type: "google", model: "fixture" }],
    }));
    await galleryCards(w).first().click();
    await w.getByRole("button", { name: "Annotate with AI", exact: true }).first().click();
    const dialog = w.getByTestId("annotation-consent");
    await expect(dialog.getByRole("alert")).toContainText("Couldn’t confirm");
    await expect(dialog.getByRole("button", { name: /^Send/ })).toHaveCount(0);
    await dialog.getByRole("button", { name: "Change service…" }).click();
    await expect(w.getByText("Auto-annotation providers")).toBeVisible();
    const other = path.join(userDataDir, "Other.afcatalog");
    fs.mkdirSync(other);
    sqlite(path.join(catalogDir, "catalog.sqlite3"), `VACUUM INTO '${path.join(other, "catalog.sqlite3").replaceAll("'", "''")}'`);
    await app.evaluate(({ ipcMain, BrowserWindow }, other) => {
      ipcMain.removeHandler("workspace:pick-catalog");
      ipcMain.handle("workspace:pick-catalog", () => other);
      BrowserWindow.getAllWindows()[0].webContents.send("workspace:menu-action", "catalog:open");
    }, other);
    await expect.poll(() => w.evaluate(async () => (await window.mediaWorkspace.getInfo()).catalogPath)).toBe(other);
    await w.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    expect((await w.evaluate(() => window.mediaWorkspace.getAnnotationJobStatus())).jobId).toBeNull();
  } finally {
    await closeApp(app, userDataDir);
  }
});

// Each collection was a request of its own, and a new one takes the place of the last: only
// the photos of the one clicked last were ever asked about.
test("several collections annotated at once are one request, for the photos of all of them", async () => {
  const sent = [];
  const server = http.createServer((req, res) => {
    req.resume().on("end", () => {
      sent.push(req.url);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ caption: "Test photo", tags: ["garden"] }) } }] }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { app, window: w, mcpPort, userDataDir } = await launchApp({ testName: "annotation-collections" });
  try {
    await w.evaluate((baseUrl) => window.mediaWorkspace.saveAnnotationSettings({
      activeProviderId: "Studio", providers: [{ id: "Studio", name: "Studio", type: "openai_compatible", baseUrl, model: "fixture" }],
    }), "http://127.0.0.1:" + server.address().port + "/v1");
    await expect(galleryCards(w).first()).toBeVisible({ timeout: 15_000 });
    const { assets } = await callTool(mcpPort, "search_assets", { limit: 3 });
    // The second photo is in both collections, and goes once.
    for (const [name, from, to] of [["Tokyo", 0, 2], ["Kyoto", 1, 3]]) {
      const made = await callTool(mcpPort, "manage_collections", { action: "create", name });
      await callTool(mcpPort, "manage_collections", {
        action: "add_items", collection_id: made.collection_id, asset_ids: assets.slice(from, to).map((asset) => asset.asset_id),
      });
    }
    await w.getByTestId("sidebar-more-collections").click();
    await w.getByTestId("sidebar-manage-folders").click();
    const cards = w.getByTestId("folders-grid").locator("[data-folder-id]");
    await expect(cards).toHaveCount(2, { timeout: 20_000 });
    await cards.first().click();
    await cards.nth(1).click({ modifiers: ["ControlOrMeta"] });
    await w.getByRole("button", { name: "Annotate", exact: true }).click();
    const dialog = w.getByTestId("annotation-consent");
    await expect(dialog).toContainText("Send previews of 3 items");
    await expect(dialog).toContainText("The selected collections and their subcollections.");
    expect(sent).toHaveLength(0);
    await dialog.getByRole("button", { name: "Send 3 items" }).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(async () => (await w.evaluate(() => window.mediaWorkspace.getAnnotationJobStatus())).status, { timeout: 30_000 }).toBe("succeeded");
    expect(sent).toHaveLength(3);
  } finally {
    await closeApp(app, userDataDir);
    server.close();
  }
});
