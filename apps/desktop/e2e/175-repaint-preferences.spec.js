// Settings can sit above an open editor. A new provider, a deleted provider
// and a model choice must survive a delayed model refresh and reopening the
// editor. A session that never uses AI shouldn't initialize providers at all.
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, waitForEditor, galleryCards, insertText, pickTool } = require("./helpers/app");
const { fakeRepaintProvider, addRepaintProvider } = require("./helpers/repaint");

async function openPhoto(w) {
  await w.evaluate(async () => {
    const rows = await window.mediaWorkspace.browseImages({ status: "all", limit: 20 });
    window.__afterframeTest.openEditor(rows.find((r) => r.asset_type !== "video"));
  });
  await waitForEditor(w, { preview: true });
}

test("AI starts on first use and keeps Settings changes across a late model list", async () => {
  const { app, window: w, userDataDir } = await launchApp({ testName: "repaint-preferences" });
  try {
    await expect(galleryCards(w).first()).toBeVisible({ timeout: 15_000 });
    // A key from before instance ids. Do not make any network requests.
    await w.evaluate(() => window.mediaWorkspace.setAiProviderToken("openai", "legacy-test-token"));
    await app.evaluate(({ ipcMain }) => {
      globalThis.modelLists = [];
      ipcMain.removeHandler("workspace:list-ai-models");
      ipcMain.handle("workspace:list-ai-models", (_event, id) => {
        globalThis.modelLists.push(id);
        if (id !== "p_migrated_openai") return [{ id: "new-model", name: "New model" }];
        return new Promise((resolve) => {
          globalThis.finishFirstList = () => resolve([
            { id: "gpt-image-2", name: "Updated 2" }, { id: "gpt-image-2.6-flare", name: "Updated Flare" },
          ]);
        });
      });
    });
    const lists = () => app.evaluate(() => globalThis.modelLists);
    const prefs = () => w.evaluate(() => window.mediaWorkspace.getAiPreferences());
    const panel = w.locator('[data-editor-panel="repaint"]');
    const provider = panel.getByRole("combobox").nth(0);
    const model = panel.getByRole("combobox").nth(1);
    const prompt = panel.getByPlaceholder("Enter a one-time prompt...");
    const settings = w.locator("[data-settings-overlay]");
    const openSettings = async () => {
      await w.keyboard.press("ControlOrMeta+,");
      await settings.getByRole("navigation").getByRole("button", { name: "AI Repaint" }).click();
    };
    const closeSettings = async () => {
      await w.keyboard.press("Escape");
      await expect(settings).toHaveCount(0);
    };

    await openPhoto(w);
    // Neither the photo's panel nor the rail, whose button opens Repaint, asks for a provider yet.
    await pickTool(w, "photo");
    const button = w.getByTestId("tool-repaint");
    await expect(button).toHaveAttribute("aria-pressed", "false");
    await expect(w.getByPlaceholder("Enter a one-time prompt...")).toHaveCount(0);
    expect(await prefs()).toEqual({});
    expect(await lists()).toEqual([]);

    await pickTool(w, "repaint");
    await expect(provider).toHaveValue("p_migrated_openai");
    await expect.poll(lists).toEqual(["p_migrated_openai"]);
    await prompt.fill("keep this draft");
    await panel.getByTestId("panel-done").click();
    await expect(panel).toHaveCount(0);
    await pickTool(w, "repaint");
    await expect(prompt).toHaveValue("keep this draft");

    await openSettings();
    await settings.getByRole("button", { name: "Add provider" }).click();
    await w.getByPlaceholder("Provider name").fill("Second provider");
    await w.getByPlaceholder("nb_live_xxx...").fill("second-test-token");
    await w.getByRole("button", { name: "Create", exact: true }).click();
    await expect(settings.getByText("Second provider", { exact: true })).toBeVisible();
    await expect(settings.getByRole("combobox").nth(1)).toHaveValue("new-model");
    await settings.getByTitle("Make active").click();
    const second = (await prefs()).providers[1].id;
    await expect(provider).toHaveValue(second);
    await closeSettings();
    await expect(model).toHaveValue("new-model");

    await provider.selectOption("p_migrated_openai");
    await expect(provider).toHaveValue("p_migrated_openai");
    await model.selectOption("gpt-image-2.6-flare");
    await expect(model).toHaveValue("gpt-image-2.6-flare");
    await app.evaluate(() => globalThis.finishFirstList());
    await expect(model.locator("option:checked")).toHaveText("Updated Flare");
    expect(await lists()).toEqual(["p_migrated_openai", second]);
    expect((await prefs()).selectedModels).toEqual({ p_migrated_openai: "gpt-image-2.6-flare", [second]: "new-model" });

    await openSettings();
    await expect(settings.getByText("Second provider", { exact: true })).toBeVisible();
    await settings.getByTitle("Remove provider").first().click();
    await expect(settings.getByTitle("Remove provider")).toHaveCount(1);
    await closeSettings();
    await expect(provider).toHaveValue(second);
    await expect(provider.locator("option")).toHaveCount(1);
    await w.evaluate(() => window.__afterframeTest.closeEditor());
    await expect(panel).toHaveCount(0);

    await openPhoto(w);
    await expect(w.getByPlaceholder("Enter a one-time prompt...")).toHaveCount(0);
    await pickTool(w, "repaint");
    await expect(provider).toHaveValue(second);
    await expect(model).toHaveValue("new-model");
    await expect(prompt).toHaveValue("");
    const saved = await prefs();
    expect(saved.providers.map((p) => p.id)).toEqual([second]);
    expect(Object.keys(saved.modelsCache)).toEqual([second]);
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("handwriting can migrate a legacy key without opening AI Repaint or listing models", async () => {
  const { app, window: w, userDataDir } = await launchApp({ testName: "handwriting-preferences" });
  try {
    await app.evaluate(({ ipcMain }) => {
      globalThis.listed = false;
      ipcMain.removeHandler("workspace:list-ai-models");
      ipcMain.handle("workspace:list-ai-models", () => {
        globalThis.listed = true;
        return [];
      });
    });
    await expect(galleryCards(w).first()).toBeVisible({ timeout: 15_000 });
    await w.evaluate(async () => {
      await window.mediaWorkspace.setAiProviderToken("openai", "legacy-test-token");
    });
    await openPhoto(w);
    await insertText(w);
    await w.getByTestId("text-handwriting").click();
    await expect(w.getByTestId("handwriting-provider-select")).toHaveValue("p_migrated_openai");
    expect(await w.evaluate(async () => (await window.mediaWorkspace.getAiProviderToken("p_migrated_openai")).token))
      .toBe("legacy-test-token");
    expect(await app.evaluate(() => globalThis.listed)).toBe(false);
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("Generate waits for the provider key check", async () => {
  const { app, window: w, userDataDir } = await launchApp({ testName: "repaint-checking-key" });
  try {
    await expect(galleryCards(w).first()).toBeVisible({ timeout: 15_000 });
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler("workspace:get-ai-provider-token");
      ipcMain.handle("workspace:get-ai-provider-token", () => new Promise((resolve) => {
        globalThis.finishKeyCheck = () => resolve({ token: "test-token" });
      }));
      ipcMain.removeHandler("workspace:list-ai-models");
      ipcMain.handle("workspace:list-ai-models", () => []);
    });
    await w.evaluate(async () => {
      await window.mediaWorkspace.updateAiPreferences({
        kind: "add", provider: { id: "p_test", type: "openai", name: "First" },
      });
    });
    await openPhoto(w);
    await pickTool(w, "repaint");
    const generate = w.getByRole("button", { name: "Generate", exact: true });
    await expect(generate).toBeDisabled();
    await expect(w.locator('[data-editor-panel="repaint"] option[value="p_test"]')).toHaveText("First");
    await expect.poll(() => app.evaluate(() => typeof globalThis.finishKeyCheck)).toBe("function");
    await app.evaluate(() => globalThis.finishKeyCheck());
    await expect(generate).toBeEnabled();
  } finally {
    await closeApp(app, userDataDir);
  }
});

const REFRESH = "Refresh model list (also verifies credentials)";
const openRepaintSettings = async (w) => {
  await w.keyboard.press("ControlOrMeta+,");
  const settings = w.locator("[data-settings-overlay]");
  await settings.getByRole("navigation").getByRole("button", { name: "AI Repaint" }).click();
  return settings;
};

/** The service of helpers/repaint.js, added in Settings. `typed`: the model typed in, if any. */
async function addProvider(w, settings, provider, name, typed = "") {
  await settings.getByRole("button", { name: "Add provider" }).click();
  await w.getByRole("combobox", { name: "Type" }).selectOption({ label: "OpenAI Compatible" });
  await w.getByPlaceholder("Provider name").fill(name);
  await w.getByPlaceholder("https://your-server.com/v1").fill(provider.baseUrl);
  await w.getByPlaceholder("API Key", { exact: true }).fill("e2e");
  await w.getByRole("textbox", { name: "Model" }).fill(typed);
  await w.getByRole("button", { name: "Create", exact: true }).click();
  await expect(settings.getByText(name, { exact: true })).toBeVisible();
}

test("the models offered are the provider's, and stay with the one picked while it can't be asked, and why is said", async () => {
  const provider = await fakeRepaintProvider();
  provider.models(["gpt-6-luna", "gpt-image-2.6-flare", "Qwen/Qwen-Image-Edit"]);
  const { app, window: w, userDataDir } = await launchApp({ testName: "repaint-model-list" });
  try {
    await expect(galleryCards(w).first()).toBeVisible({ timeout: 15_000 });
    await addRepaintProvider(w, provider);
    await openPhoto(w);
    await pickTool(w, "repaint");
    const panel = w.locator('[data-editor-panel="repaint"]');
    const model = panel.getByRole("combobox", { name: "Model" });
    // All of them, as nothing says which draw pictures. The ones known to are first, and the first is in use.
    await expect(model.locator("option")).toHaveText(["gpt-image-2.6-flare", "Qwen/Qwen-Image-Edit", "gpt-6-luna"]);
    await expect(model).toHaveValue("gpt-image-2.6-flare");
    await model.selectOption("Qwen/Qwen-Image-Edit");
    await expect(model).toHaveValue("Qwen/Qwen-Image-Edit");
    const prefs = () => w.evaluate(() => window.mediaWorkspace.getAiPreferences());
    await expect.poll(async () => (await prefs()).selectedModels).toEqual({ p_fake: "Qwen/Qwen-Image-Edit" });
    const before = await prefs();

    provider.models({ status: 401, message: "Incorrect API key provided." });
    const asked = provider.listings();
    const settings = await openRepaintSettings(w);
    const refresh = settings.getByTitle(REFRESH);
    const why = "The model list couldn't be updated and stays as it was. Reason: invalid key (401)";
    await expect(settings.getByRole("status")).toHaveCount(0);
    await refresh.click();
    await expect(settings.getByRole("status")).toHaveText(why);
    expect(provider.listings()).toBe(asked + 1); // asked for once
    await expect(settings.getByRole("combobox").locator("option:checked")).toHaveText("Qwen/Qwen-Image-Edit");
    expect(await prefs()).toEqual(before);
    await w.keyboard.press("Escape");
    await expect(settings).toHaveCount(0);
    await expect(panel.getByRole("status")).toHaveText(why);
    await expect(model).toHaveValue("Qwen/Qwen-Image-Edit");

    provider.models(["a-new-image-model"]);
    await openRepaintSettings(w);
    await refresh.click();
    await expect(settings.getByRole("combobox").locator("option")).toHaveText(["a-new-image-model"]);
    await expect(refresh).toBeEnabled();
    await expect(settings.getByRole("status")).toHaveCount(0);
    await w.keyboard.press("Escape");
    await expect(panel.getByRole("status")).toHaveCount(0);
    await expect(model.locator("option")).toHaveText(["a-new-image-model"]);
  } finally {
    provider.close();
    await closeApp(app, userDataDir);
  }
});

test("a compatible service is asked for its models once it is added, and takes one it doesn't list", async () => {
  const provider = await fakeRepaintProvider();
  provider.models(["flux-2-pro"]);
  const { app, window: w, userDataDir } = await launchApp({ testName: "repaint-model-typed" });
  try {
    await expect(galleryCards(w).first()).toBeVisible({ timeout: 15_000 });
    const settings = await openRepaintSettings(w);
    const model = (index) => settings.getByRole("combobox").nth(index);
    await addProvider(w, settings, provider, "Listed");
    await expect(model(0).locator("option")).toHaveText(["flux-2-pro"]);
    await expect(model(0)).toHaveValue("flux-2-pro");
    expect(provider.listings()).toBe(1);

    await addProvider(w, settings, provider, "Typed", "my/own-model");
    await expect(model(1).locator("option")).toHaveText(["flux-2-pro", "my/own-model"]);
    await expect(model(1)).toHaveValue("my/own-model");
    expect(provider.listings()).toBe(2);

    // It can be typed in later, and taken out again.
    const change = async (from, to) => {
      const asked = provider.listings();
      await settings.getByTitle("Edit name / credentials").nth(0).click();
      const field = w.getByRole("textbox", { name: "Model" });
      await expect(field).toHaveValue(from);
      await expect(w.getByPlaceholder("API Key", { exact: true })).not.toHaveValue(""); // the saved key is in
      await field.fill(to);
      await w.getByRole("button", { name: "Save", exact: true }).click();
      await expect.poll(provider.listings).toBe(asked + 1);
      await expect(settings.getByTitle(REFRESH).nth(0)).toBeEnabled(); // the answer is in
    };
    await change("", "another");
    await expect(model(0)).toHaveValue("another");
    await change("another", "");
    await expect(model(0)).toHaveValue("flux-2-pro");
    await expect(model(0).locator("option")).toHaveText(["flux-2-pro"]);

    // What was entered for one provider doesn't go to another.
    await settings.getByRole("button", { name: "Add provider" }).click();
    const type = w.getByRole("combobox", { name: "Type" });
    const fields = [
      w.getByPlaceholder("https://your-server.com/v1"), w.getByPlaceholder("API Key", { exact: true }), w.getByRole("textbox", { name: "Model" }),
    ];
    await type.selectOption({ label: "OpenAI Compatible" });
    for (const field of fields) await field.fill("entered");
    await type.selectOption({ label: "OpenAI (GPT Image)" });
    await expect(w.getByPlaceholder("sk-xxx...")).toHaveValue("");
    await type.selectOption({ label: "OpenAI Compatible" });
    for (const field of fields) await expect(field).toHaveValue("");
    await w.getByRole("button", { name: "Cancel", exact: true }).click();
    await w.keyboard.press("Escape");
    await expect(settings).toHaveCount(0);

    // Handwriting has it too, and a choice of its own. In a list saved by an older version, its name can be another model's.
    await w.evaluate(async () => {
      const { providers } = await window.mediaWorkspace.getAiPreferences();
      const lists = {
        Typed: [{ id: "z-image", name: "my/own-model" }],
        Listed: [{ id: "flux-2-pro", name: "flux-2-pro" }, { id: "gpt-image-2", name: "GPT Image 2" }],
      };
      for (const { id, name } of providers) {
        await window.mediaWorkspace.updateAiPreferences({ kind: "models", id, models: lists[name] });
      }
      // As one brought along by a settings transfer, which has no lists.
      await window.mediaWorkspace.updateAiPreferences({ kind: "add", provider: { id: "p_unlisted", type: "openai_compatible", name: "Unlisted" } });
      // The list can also be from an address it had before.
      await window.mediaWorkspace.updateAiPreferences({ kind: "add", provider: { id: "p_moved", type: "openai_compatible", name: "Moved" } });
      await window.mediaWorkspace.updateAiPreferences({ kind: "models", id: "p_moved", models: [{ id: "flux-2-pro", name: "flux-2-pro" }] });
    });
    await openPhoto(w);
    await insertText(w);
    await w.getByTestId("text-handwriting").click();
    const provided = w.getByTestId("handwriting-provider-select");
    await provided.selectOption({ label: "Typed" });
    const written = w.getByRole("combobox").filter({ has: w.locator('option[value="my/own-model"]') });
    await expect(written).toHaveValue("gpt-image-2.6-sunburst");
    await written.selectOption({ value: "my/own-model" }); // a string would match the other's name
    await expect(written).toHaveValue("my/own-model");
    // A service that only has the model before the one Handwriting starts with keeps it.
    await provided.selectOption({ label: "Listed" });
    await expect(w.getByRole("combobox").filter({ has: w.locator('option[value="gpt-image-2"]') })).toHaveValue("gpt-image-2");
    await expect(w.locator('option[value="gpt-image-2.6-sunburst"]')).toHaveCount(0);
    // While its list isn't known, either can be picked.
    await provided.selectOption({ label: "Unlisted" });
    const either = w.getByRole("combobox").filter({ has: w.locator('option[value="gpt-image-2"]') });
    await expect(either.locator("option")).toHaveText(["gpt-image-2.6-sunburst", "gpt-image-2"]);
    await expect(either).toHaveValue("gpt-image-2.6-sunburst");
    await either.selectOption("gpt-image-2");
    await expect(either).toHaveValue("gpt-image-2");
    await provided.selectOption({ label: "Moved" });
    await expect(either.locator("option")).toHaveText(["gpt-image-2.6-sunburst", "gpt-image-2", "flux-2-pro"]);
  } finally {
    provider.close();
    await closeApp(app, userDataDir);
  }
});

test("a provider added before a catalog is opened is asked for its models", async () => {
  const provider = await fakeRepaintProvider();
  provider.models(["flux-2-pro"]);
  const { app, window: w, userDataDir } = await launchApp({ testName: "repaint-no-catalog", noCatalog: true });
  try {
    await expect(w.getByText("Welcome to AfterFrame")).toBeVisible();
    const settings = await openRepaintSettings(w);
    await addProvider(w, settings, provider, "Early");
    await expect(settings.getByRole("combobox").locator("option")).toHaveText(["flux-2-pro"]);
    await expect(settings.getByRole("status")).toHaveCount(0);
  } finally {
    provider.close();
    await closeApp(app, userDataDir);
  }
});

test("a saved preview is shown and sent as it is, until the list has the model it became", async () => {
  const { app, window: w, userDataDir } = await launchApp({ testName: "repaint-saved-preview" });
  try {
    await expect(galleryCards(w).first()).toBeVisible({ timeout: 15_000 });
    await app.evaluate(({ ipcMain }) => {
      globalThis.repaints = [];
      ipcMain.removeHandler("workspace:list-ai-models");
      ipcMain.handle("workspace:list-ai-models", () => new Promise((resolve) => { globalThis.list = resolve; }));
      ipcMain.removeHandler("workspace:ai-repaint-start"); // no request leaves the machine
      ipcMain.handle("workspace:ai-repaint-start", (_event, options) => {
        globalThis.repaints.push(options.model);
        throw new Error("not in this test");
      });
    });
    // As an import leaves them: the model that was picked, and no list.
    await w.evaluate(async () => {
      await window.mediaWorkspace.setAiProviderToken("p_gem", "test-token");
      await window.mediaWorkspace.updateAiPreferences({ kind: "add", provider: { id: "p_gem", type: "nanobanana", name: "Gemini" } });
      await window.mediaWorkspace.updateAiPreferences({ kind: "select", id: "p_gem", model: "gemini-3.1-flash-image-preview" });
    });
    await openPhoto(w);
    await pickTool(w, "repaint");
    const panel = w.locator('[data-editor-panel="repaint"]');
    const model = panel.getByRole("combobox", { name: "Model" });
    const generate = panel.getByRole("button", { name: "Generate", exact: true });
    const repaints = () => app.evaluate(() => globalThis.repaints);
    await panel.getByPlaceholder("Enter a one-time prompt...").fill("make it blue");
    await expect.poll(() => app.evaluate(() => typeof globalThis.list)).toBe("function");
    await expect(model.locator("option:checked")).toHaveText("gemini-3.1-flash-image-preview");
    await generate.click();
    await expect.poll(repaints).toEqual(["gemini-3.1-flash-image-preview"]);

    await app.evaluate(() => globalThis.list([
      { id: "gemini-3-pro-image", name: "Nano Banana Pro" }, { id: "gemini-3.1-flash-image", name: "Nano Banana 2" },
    ]));
    await expect(model.locator("option")).toHaveText(["Nano Banana Pro", "Nano Banana 2"]);
    await expect(model.locator("option:checked")).toHaveText("Nano Banana 2");
    await expect(generate).toBeEnabled();
    await generate.click();
    await expect.poll(repaints).toEqual(["gemini-3.1-flash-image-preview", "gemini-3.1-flash-image"]);
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("4K is offered, and asked for, where Ark's model has it", async () => {
  const { app, window: w, userDataDir } = await launchApp({ testName: "repaint-ark-4k" });
  try {
    await expect(galleryCards(w).first()).toBeVisible({ timeout: 15_000 });
    await app.evaluate(({ ipcMain }) => {
      globalThis.repaints = [];
      ipcMain.removeHandler("workspace:list-ai-models");
      ipcMain.handle("workspace:list-ai-models", () => [
        { id: "doubao-seedream-5-5-261028", name: "Seedream 5.5" }, { id: "doubao-seedream-4-0-260415", name: "Seedream 4.0" },
      ]);
      ipcMain.removeHandler("workspace:ai-repaint-start"); // no request leaves the machine
      ipcMain.handle("workspace:ai-repaint-start", (_event, options) => {
        globalThis.repaints.push([options.model, options.resolution]);
        throw new Error("not in this test");
      });
    });
    await w.evaluate(async () => {
      await window.mediaWorkspace.setAiProviderToken("p_ark", "test-token");
      await window.mediaWorkspace.updateAiPreferences({ kind: "add", provider: { id: "p_ark", type: "ark", name: "Ark" } });
    });
    await openPhoto(w);
    await pickTool(w, "repaint");
    const panel = w.locator('[data-editor-panel="repaint"]');
    const model = panel.getByRole("combobox", { name: "Model" });
    const resolution = panel.getByRole("combobox", { name: "Resolution" });
    const repaints = () => app.evaluate(() => globalThis.repaints);
    const generate = panel.getByRole("button", { name: "Generate", exact: true });
    await panel.getByPlaceholder("Enter a one-time prompt...").fill("make it blue");

    await expect(model).toHaveValue("doubao-seedream-5-5-261028");
    await expect(resolution.locator("option")).toHaveText(["1K", "2K"]);
    await expect(resolution).toHaveValue("2k");
    await generate.click();
    await expect.poll(repaints).toEqual([["doubao-seedream-5-5-261028", "2k"]]);

    // The 4K that is the panel's own default was never given up.
    await model.selectOption("doubao-seedream-4-0-260415");
    await expect(resolution.locator("option")).toHaveText(["1K", "2K", "4K"]);
    await expect(resolution).toHaveValue("4k");
    await expect(generate).toBeEnabled();
    await generate.click();
    await expect.poll(repaints).toEqual([["doubao-seedream-5-5-261028", "2k"], ["doubao-seedream-4-0-260415", "4k"]]);
  } finally {
    await closeApp(app, userDataDir);
  }
});
