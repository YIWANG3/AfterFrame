// A provider and its key are a single draft. Testing, cancelling or a
// failed save must leave the active provider usable. Only probes and the
// keychain are fakes: the settings queue and file are the app's own.
const fs = require("node:fs");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");

let ctx, page, editor, key, save;
const button = (name) => page.getByRole("button", { name, exact: true });
const settings = () => page.evaluate(() => window.mediaWorkspace.getAnnotationSettings());
const storedKeys = () => {
  const file = path.join(ctx.userDataDir, "afterframe", "settings.json");
  const providers = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")).aiProviders : {};
  return Object.keys(providers || {}).filter((name) => name.startsWith("annotation:"));
};
const matches = (id, expected) => page.evaluate(async ({ id, expected }) =>
  (await window.mediaWorkspace.getAnnotationKey(id)).token === expected, { id, expected });

async function openSettings() {
  await page.keyboard.press("ControlOrMeta+,");
  await page.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "AI Annotation" }).click();
  await expect(button("Add new provider")).toBeVisible();
}

async function holdProviderWrite() {
  await ctx.app.evaluate(({ ipcMain }) => {
    const channel = "workspace:update-annotation-provider";
    const commit = ipcMain._invokeHandlers.get(channel);
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, (...args) => new Promise((resolve) => {
      globalThis.finishSave = () => resolve(commit(...args));
    }));
  });
}

test.beforeEach(async () => {
  ctx = await launchApp({ testName: "annotation-provider" });
  page = ctx.window;
  editor = page.getByRole("dialog", { name: /^(New|Edit) Provider$/ });
  key = editor.getByLabel("API key");
  save = editor.getByRole("button", { name: "Save and use" });
  await expect(galleryCards(page).first()).toBeVisible({ timeout: 15_000 });
  await ctx.app.evaluate(({ ipcMain, safeStorage }) => {
    const values = new Map();
    safeStorage.isEncryptionAvailable = () => true;
    safeStorage.encryptString = (value) => {
      if (globalThis.rejectKey) throw new Error("Simulated keychain failure");
      const ref = "v10-" + values.size;
      values.set(ref, value);
      return Buffer.from(ref);
    };
    safeStorage.decryptString = (bytes) => {
      if (!values.has(bytes.toString())) throw new Error("Unknown test key");
      return values.get(bytes.toString());
    };
    ipcMain.removeHandler("workspace:test-annotation-connection");
    ipcMain.handle("workspace:test-annotation-connection", (_, { apiKey }) => ({
      ok: apiKey === "first-draft" || apiKey === "",
      count: apiKey === "" ? 0 : 1,
    }));
    ipcMain.removeHandler("workspace:list-annotation-models");
    ipcMain.handle("workspace:list-annotation-models", (_, { apiKey }) => ({
      ok: apiKey === "second-draft", models: [{ id: "vision", label: "Vision" }],
    }));
  });
  await page.evaluate(() => {
    window.providerChanges = 0;
    window.addEventListener("annotation-settings:changed", () => window.providerChanges++);
  });
});
test.afterEach(async () => { if (ctx) await closeApp(ctx.app, ctx.userDataDir); });

test("testing a new draft writes nothing, cancel discards it, and one save survives reopening", async () => {
  await openSettings();
  await button("Add new provider").click();
  await expect(button("Save key")).toHaveCount(0);
  await save.click();
  await expect(editor.getByRole("alert")).toContainText("Enter an API key");
  await key.fill("first-draft");
  await button("Test connection").click();
  await expect(editor.getByText("Connected, 1 model")).toBeVisible();
  await button("Cancel").click();
  await expect(page.getByText(/No providers yet/)).toBeVisible();
  expect(storedKeys()).toEqual([]);
  expect(await page.evaluate(() => window.providerChanges)).toBe(0);

  await button("Add new provider").click();
  await expect(key).toHaveValue("");
  await key.fill("first-draft");
  await button("Test connection").click();
  await expect(editor.getByText("Connected, 1 model")).toBeVisible();
  expect(storedKeys()).toEqual([]);
  await save.click();
  await expect(editor).toHaveCount(0);
  const { providers, activeProviderId } = await settings();
  expect(providers).toHaveLength(1);
  expect(activeProviderId).toBe(providers[0].id);
  expect(storedKeys()).toEqual([`annotation:${activeProviderId}`]);
  expect(await matches(activeProviderId, "first-draft")).toBe(true);
  expect(await page.evaluate(() => window.providerChanges)).toBe(1);
  await page.keyboard.press("Escape");
  await openSettings();
  await button("Edit").click();
  await expect(key).toHaveAttribute("placeholder", /Key saved/);
  await expect(key).toHaveValue("");
  await editor.getByLabel("Display name").fill("Renamed");
  await ctx.app.evaluate(() => { globalThis.rejectKey = true; });
  await save.click(); // A name-only edit must not rewrite the key.
  await expect(page.getByText("Renamed", { exact: true })).toBeVisible();
  expect(await matches(activeProviderId, "first-draft")).toBe(true);
});

test("a new provider starts with a model its service still has", async () => {
  await openSettings();
  await button("Add new provider").click();
  for (const [type, model] of [
    ["anthropic", "claude-sonnet-5-6"], ["openai", "gpt-6-luna"], ["google", "gemini-3.5-flash-lite"],
  ]) {
    await editor.getByLabel("Type").selectOption(type);
    await expect(editor.getByLabel("Model"), type).toHaveValue(model);
  }
});

test("the list of Claude models keeps the one in the settings and leaves out those shut down", async () => {
  const answerWith = (models) => ctx.app.evaluate(({ ipcMain }, ids) => {
    ipcMain.removeHandler("workspace:list-annotation-models");
    ipcMain.handle("workspace:list-annotation-models", () => ({ ok: true, models: ids.map((id) => ({ id, label: id })) }));
  }, models);
  await answerWith(["claude-fable-5-2", "claude-sonnet-5-6", "claude-opus-4-5-20251101", "claude-haiku-4-5-20251001"]);
  await openSettings();
  await button("Add new provider").click();
  const model = editor.getByLabel("Model");
  const list = editor.getByTitle("Fetch model list from endpoint");
  // By its short name, and listed by the dated one.
  await model.fill("claude-haiku-4-5");
  await list.click();
  await expect(model.locator("option")).toHaveText(["claude-fable-5-2", "claude-sonnet-5-6", "claude-haiku-4-5-20251001"]);
  await expect(model).toHaveValue("claude-haiku-4-5");
  await button("Cancel").click();

  // Also where it is typed while the list is on its way.
  await ctx.app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler("workspace:list-annotation-models");
    ipcMain.handle("workspace:list-annotation-models", () => new Promise((resolve) => { globalThis.answerModels = resolve; }));
  });
  await button("Add new provider").click();
  await list.click();
  await expect.poll(() => ctx.app.evaluate(() => !!globalThis.answerModels)).toBe(true);
  await model.fill("claude-haiku-4-5");
  await ctx.app.evaluate(() => globalThis.answerModels({
    ok: true, models: ["claude-sonnet-5-6", "claude-haiku-4-5-20251001"].map((id) => ({ id, label: id })),
  }));
  await expect(model.locator("option")).toHaveCount(2);
  await expect(model).toHaveValue("claude-haiku-4-5");
  await button("Cancel").click();

  // And the other way round: the built-in list, without an answer, has the short one.
  await answerWith(["claude-sonnet-5-6", "claude-haiku-4-5", "claude-opus-5-6"]);
  await button("Add new provider").click();
  await model.fill("claude-haiku-4-5-20251001");
  await list.click();
  await expect(model.locator("option")).toHaveCount(3);
  await expect(model).toHaveValue("claude-haiku-4-5-20251001");
  await button("Cancel").click();

  // A service of the user's own may have both, as two models, and the old ones.
  await answerWith(["claude-sonnet-4-5", "claude-haiku-4-5", "claude-haiku-4-5-20251001"]);
  await button("Add new provider").click();
  await editor.getByLabel("Type").selectOption("openai_compatible");
  await model.fill("claude-haiku-4-5");
  await list.click();
  await expect(model.locator("option")).toHaveText(["claude-sonnet-4-5", "claude-haiku-4-5", "claude-haiku-4-5-20251001"]);
  await model.selectOption("claude-haiku-4-5-20251001");
  await expect(model).toHaveValue("claude-haiku-4-5-20251001");
  await button("Cancel").click();

  // One that was shut down: the one in its place.
  await answerWith(["claude-fable-5-2", "claude-sonnet-5-6", "claude-opus-5-6"]);
  await button("Add new provider").click();
  await model.fill("claude-opus-4-5");
  await list.click();
  await expect(model).toHaveValue("claude-opus-5-6");
  await button("Cancel").click();

  // One it doesn't have: the default, not the first of them.
  await button("Add new provider").click();
  await model.fill("claude-of-my-own");
  await list.click();
  await expect(model).toHaveValue("claude-sonnet-5-6");
});

test("choosing the saved model again keeps the name it was saved by", async () => {
  await ctx.app.evaluate(({ ipcMain }) => {
    const models = ["claude-sonnet-5-6", "claude-haiku-4-5-20251001"].map((id) => ({ id, label: id }));
    ipcMain.removeHandler("workspace:list-annotation-models");
    ipcMain.handle("workspace:list-annotation-models", () => ({ ok: true, models }));
  });
  await page.evaluate(async () => {
    await window.mediaWorkspace.saveAnnotationSettings({ provider: "anthropic", model: "claude-haiku-4-5" });
    await window.mediaWorkspace.setAnnotationKey("anthropic", "first-draft");
  });
  await openSettings();
  await button("Edit").click();
  await button("Fetch model list from endpoint").click();
  const model = editor.getByLabel("Model");
  await expect(model.locator("option")).toHaveCount(2);
  await model.selectOption("claude-sonnet-5-6");
  await expect(model).toHaveValue("claude-sonnet-5-6");
  await model.selectOption({ label: "claude-haiku-4-5-20251001" });
  await expect(model).toHaveValue("claude-haiku-4-5");
  await save.click();
  await expect(editor).toHaveCount(0);
  expect((await settings()).providers[0].model).toBe("claude-haiku-4-5");
});

test("edits keep, replace or explicitly clear the legacy key only on save", async () => {
  await page.evaluate(async () => {
    await window.mediaWorkspace.saveAnnotationSettings({ provider: "anthropic", maxTags: 7 });
    await window.mediaWorkspace.setAnnotationKey("anthropic", "first-draft");
  });
  await openSettings();
  await button("Edit").click();
  await key.fill("second-draft");
  await button("Fetch model list from endpoint").click();
  await expect(editor.getByLabel("Model")).toHaveValue("vision");
  await button("Cancel").click();
  expect(await matches("anthropic", "first-draft")).toBe(true);
  await button("Edit").click();
  await button("Clear key").click();
  await button("Test connection").click();
  await expect(editor.getByText("Connected, 0 models")).toBeVisible();
  await page.keyboard.press("Escape");
  expect(await matches("anthropic", "first-draft")).toBe(true);
  expect(await page.evaluate(() => window.providerChanges)).toBe(0);
  await button("Edit").click();
  await key.fill("second-draft");
  await save.click();
  await expect(editor).toHaveCount(0);
  expect(await matches("anthropic", "second-draft")).toBe(true);
  expect(await settings()).toMatchObject({ maxTags: 7, activeProviderId: "anthropic", providers: [{ id: "anthropic" }] });
  await button("Edit").click();
  await button("Clear key").click();
  await expect(editor.getByText(/Saving will clear the key and deactivate/)).toBeVisible();
  await expect(save).toHaveCount(0);
  await button("Undo").click();
  await expect(key).toHaveAttribute("placeholder", /Key saved/);
  await expect(save).toBeEnabled();
  await button("Clear key").click();
  await button("Save and deactivate").click();
  await expect(editor).toHaveCount(0);
  expect(storedKeys()).toEqual([]);
  expect((await settings()).activeProviderId).toBeNull();
  await expect(page.getByText("API key required")).toBeVisible();
  await page.keyboard.press("Escape");
  await openSettings();
  await page.getByRole("radio", { name: "Enter a key to activate this provider" }).click();
  await save.click();
  await expect(editor.getByRole("alert")).toContainText("Enter an API key");
  await key.fill("first-draft");
  await save.click();
  await expect(editor).toHaveCount(0);
  expect((await settings()).activeProviderId).toBe("anthropic");
  await expect(page.getByText("API key required")).toHaveCount(0);
});

test("a key failure keeps the previous provider active and a retry adds exactly one entry", async () => {
  await openSettings();
  await button("Add new provider").click();
  await editor.getByLabel("Type").selectOption("openai_compatible");
  await editor.getByLabel("Host URL").fill("http://localhost:11434/v1");
  await editor.getByLabel("Model").fill("local");
  await save.click();
  await expect(editor).toHaveCount(0);
  const original = await settings();
  expect(original.providers).toHaveLength(1);
  expect(storedKeys()).toEqual([]);

  await button("Add new provider").click();
  await editor.getByLabel("Display name").fill("Cloud");
  await key.fill("first-draft");
  await ctx.app.evaluate(() => { globalThis.rejectKey = true; });
  await save.click();
  await expect(editor.getByRole("alert")).toContainText("Try again");
  await expect(editor.getByLabel("Display name")).toHaveValue("Cloud");
  expect(await settings()).toEqual(original);
  expect(storedKeys()).toEqual([]);
  expect(await page.evaluate(() => window.providerChanges)).toBe(1);

  await ctx.app.evaluate(() => { globalThis.rejectKey = false; });
  await holdProviderWrite();
  await save.click();
  await expect(button("Saving…")).toBeDisabled();
  await expect(button("Cancel")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(editor).toBeVisible();
  await ctx.app.evaluate(() => globalThis.finishSave());
  await expect(editor).toHaveCount(0);
  const { providers, activeProviderId } = await settings();
  expect(providers.map((p) => p.name)).toEqual(["Custom", "Cloud"]);
  expect(activeProviderId).toBe(providers[1].id);
  expect(await matches(activeProviderId, "first-draft")).toBe(true);
  expect(await page.evaluate(() => window.providerChanges)).toBe(2);
});

test("activating a legacy entry without its required key opens the editor without committing", async () => {
  await page.evaluate(() => window.mediaWorkspace.saveAnnotationSettings({
    providers: [
      { id: "local", name: "Local", type: "ollama", model: "vision" },
      { id: "cloud", name: "Cloud", type: "anthropic", model: "vision" },
    ],
    activeProviderId: "local",
  }));
  await openSettings();
  await page.getByRole("radio").nth(1).click();
  await expect(editor.getByLabel("Display name")).toHaveValue("Cloud");
  expect((await settings()).activeProviderId).toBe("local");
  expect(await page.evaluate(() => window.providerChanges)).toBe(0);
  await key.fill("first-draft");
  await save.click();
  await expect(editor).toHaveCount(0);
  expect((await settings()).activeProviderId).toBe("cloud");
  expect(await matches("cloud", "first-draft")).toBe(true);
});

test("legacy Ollama stays selectable once and cannot be reactivated during deletion", async () => {
  await page.evaluate(() => window.mediaWorkspace.saveAnnotationSettings({ provider: "ollama" }));
  await openSettings();
  await button("Edit").click();
  await expect(editor.getByLabel("Type")).toHaveValue("ollama");
  await expect(editor.locator("option[value=ollama]")).toHaveCount(1);
  await button("Cancel").click();
  await holdProviderWrite();
  await button("Delete").click();
  // The app's own dialog, over Settings: Escape is a no to it, and leaves Settings open.
  const question = page.locator("[data-layer='confirm']");
  await expect(question).toContainText("Delete provider");
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect(page.getByRole("radio")).toBeEnabled();
  await button("Delete").click();
  await question.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("radio")).toBeDisabled();
  await expect(button("Edit")).toBeDisabled();
  await expect(button("Delete")).toBeDisabled();
  await ctx.app.evaluate(() => globalThis.finishSave());
  await expect(page.getByText(/No providers yet/)).toBeVisible();
  expect((await settings()).activeProviderId).toBeNull();
  await page.keyboard.press("Escape");
  await openSettings();
  await expect(page.getByText(/No providers yet/)).toBeVisible();
});

test("a changed endpoint never inherits a key, even while its status is loading or after a failed edit", async () => {
  await page.evaluate(async () => {
    const provider = { id: "local", type: "openai_compatible", name: "Original", model: "vision", baseUrl: "https://old.invalid/v1" };
    await window.mediaWorkspace.saveAnnotationSettings({ providers: [provider], activeProviderId: provider.id });
    await window.mediaWorkspace.setAnnotationKey(provider.id, "first-draft");
  });
  await ctx.app.evaluate(({ ipcMain }) => {
    const channel = "workspace:has-annotation-key";
    const read = ipcMain._invokeHandlers.get(channel);
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, (...args) => new Promise((resolve) => {
      globalThis.finishRead = () => resolve(read(...args));
    }));
  });
  const original = await settings();
  await openSettings();
  await button("Edit").click();
  await editor.getByLabel("Host URL").fill("https://new.invalid/v1");
  await button("Test connection").click();
  await expect(editor.getByText("Connected, 0 models")).toBeVisible();
  await expect(save).toBeDisabled();
  await key.fill("second-draft");
  await expect(editor.getByText("Connected, 0 models")).toHaveCount(0);
  await ctx.app.evaluate(() => { globalThis.finishRead(); globalThis.rejectKey = true; });
  await expect(save).toBeEnabled();
  await save.click();
  await expect(editor.getByRole("alert")).toContainText("Try again");
  await button("Cancel").click();
  await expect(page.getByText(/old\.invalid/)).toBeVisible();
  expect(await settings()).toEqual(original);
  expect(await matches("local", "first-draft")).toBe(true);
  expect(await page.evaluate(() => window.providerChanges)).toBe(0);
});

test("switching a keyed provider to the signed-in account requires explicit key removal", async () => {
  await ctx.app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler("workspace:chatgpt-status");
    ipcMain.handle("workspace:chatgpt-status", () => ({ signedIn: true, planUsage: true, email: "plan@example.invalid" }));
    ipcMain.removeHandler("workspace:list-annotation-models");
    ipcMain.handle("workspace:list-annotation-models", (_, opts) => ({
      ok: opts.provider === "chatgpt" && !opts.apiKey, models: [{ id: "vision", label: "Vision" }],
    }));
  });
  await openSettings();
  await button("Add new provider").click();
  await key.fill("first-draft");
  await save.click();
  await expect(editor).toHaveCount(0);
  const original = await settings();
  const switchType = async () => {
    await button("Edit").click();
    await editor.getByLabel("Type").selectOption("chatgpt");
    await expect(editor.getByLabel("Model")).toHaveValue("vision");
    await expect(save).toBeDisabled();
    await button("Clear key").click();
    await expect(save).toBeEnabled();
  };
  await switchType();
  await button("Cancel").click();
  expect(await matches(original.activeProviderId, "first-draft")).toBe(true);
  await switchType();
  await save.click();
  await expect(editor).toHaveCount(0);
  expect(storedKeys()).toEqual([]);
  expect((await settings()).providers).toMatchObject([{ id: original.activeProviderId, type: "chatgpt", model: "vision" }]);
});
