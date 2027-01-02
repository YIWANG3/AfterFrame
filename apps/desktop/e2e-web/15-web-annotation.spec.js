// The browser keeps provider settings and BYOK credentials under separate
// keys. A failed write must leave both the page and a reload using the old
// provider. All requests go to a Playwright route.
const { test, expect } = require("@playwright/test");

test("annotation drafts, failed writes and retries keep the browser key and provider together", async ({ page }) => {
  const requests = [];
  await page.route("https://annotation.invalid/v1/models", (route) => {
    const auth = route.request().headers().authorization;
    requests.push(!auth ? "empty" : auth === "Bearer first-draft" ? "first" : auth === "Bearer second-draft" ? "second" : "unexpected");
    return route.fulfill({ json: { data: [{ id: "vision" }] } });
  });
  await page.addInitScript(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === window.refuseWrite) throw new DOMException("Test quota", "QuotaExceededError");
      return setItem.call(this, key, value);
    };
  });
  const editor = page.getByRole("dialog", { name: /^(New|Edit) Provider$/ });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const key = editor.getByLabel("API key");
  const name = editor.getByLabel("Display name");
  const save = button("Save and use");
  const openSettings = async () => {
    await page.goto("/web.html");
    await expect(button("Browse Sample Library")).toBeVisible();
    await page.keyboard.press("ControlOrMeta+,");
    await page.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "AI Annotation" }).click();
  };
  const probe = async (expected) => {
    await button("Test connection").click();
    await expect(editor.getByText("Connected, 1 model")).toBeVisible();
    expect(requests.at(-1)).toBe(expected);
  };
  await openSettings();
  await button("Add new provider").click();
  await editor.getByLabel("Type").selectOption("openai_compatible");
  await editor.getByLabel("Host URL").fill("https://annotation.invalid/v1");
  await editor.getByLabel("Model").fill("vision");
  await name.fill("Original");
  await key.fill("first-draft");
  await probe("first");
  expect(await page.evaluate(() => localStorage.getItem("afterframe.aiTokens") === null)).toBe(true);
  await page.evaluate(() => { window.refuseWrite = "afterframe.aiTokens"; });
  await save.click();
  await expect(editor.getByRole("alert")).toContainText("Try again");
  expect(await page.evaluate(() => localStorage.getItem("afterframe.annotationSettings"))).toBeNull();
  await page.evaluate(() => { window.refuseWrite = null; });
  await save.click();
  await expect(editor).toHaveCount(0);

  await openSettings();
  await button("Edit").click();
  await expect(key).toHaveAttribute("placeholder", /Key saved/);
  await probe("first");
  await key.fill("second-draft");
  await probe("second");
  await button("Clear key").click();
  await probe("empty");
  await button("Cancel").click();
  await button("Edit").click();
  await probe("first");
  await name.fill("Updated");
  await key.fill("second-draft");
  for (const field of ["afterframe.annotationSettings", "afterframe.aiTokens"]) {
    await page.evaluate((value) => { window.refuseWrite = value; }, field);
    await save.click();
    await expect(editor.getByRole("alert")).toContainText("Try again");
    await expect(name).toHaveValue("Updated");
    expect(await page.evaluate(() => {
      const settings = JSON.parse(localStorage.getItem("afterframe.annotationSettings"));
      const tokens = JSON.parse(localStorage.getItem("afterframe.aiTokens"));
      return settings.providers.length === 1 && settings.providers[0].name === "Original"
        && tokens["annotation:" + settings.activeProviderId].token === "first-draft";
    })).toBe(true);
  }
  await button("Cancel").click();
  await button("Edit").click();
  await expect(name).toHaveValue("Original");
  await probe("first");
  await page.evaluate(() => { window.refuseWrite = null; });
  await name.fill("Updated");
  await key.fill("second-draft");
  await save.click();
  await expect(editor).toHaveCount(0);
  await openSettings();
  await button("Edit").click();
  await expect(name).toHaveValue("Updated");
  await probe("second");
  await button("Clear key").click();
  await save.click();
  await expect(editor).toHaveCount(0);
  await openSettings();
  await button("Edit").click();
  await probe("empty");
  await expect(button("Clear key")).toHaveCount(0);
});

test("unreadable browser data stays intact and the legacy local provider can be edited after retry", async ({ page }) => {
  await page.goto("/web.html");
  await expect(page.getByRole("button", { name: "Browse Sample Library" })).toBeVisible();
  await page.evaluate(() => localStorage.setItem("afterframe.annotationSettings", "{broken"));
  await page.keyboard.press("ControlOrMeta+,");
  await page.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "AI Annotation" }).click();
  const button = (name) => page.getByRole("button", { name, exact: true });
  await expect(page.getByText("Couldn’t read annotation settings.")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("afterframe.annotationSettings"))).toBe("{broken");
  await page.evaluate(() => {
    localStorage.setItem("afterframe.annotationSettings", JSON.stringify({ provider: "ollama" }));
    localStorage.setItem("afterframe.aiTokens", "[]");
  });
  await button("Retry").click();
  await button("Edit").click();
  const editor = page.getByRole("dialog", { name: "Edit Provider" });
  await expect(editor.getByLabel("Type")).toHaveValue("ollama");
  await expect(editor.getByLabel("Type").locator("option[value=ollama]")).toHaveCount(1);
  await expect(editor.getByRole("alert")).toContainText("Couldn’t check the saved key");
  await expect(button("Save and use")).toBeDisabled();
  expect(await page.evaluate(() => localStorage.getItem("afterframe.aiTokens"))).toBe("[]");
  await page.evaluate(() => localStorage.setItem("afterframe.aiTokens", "{}"));
  await button("Retry").click();
  await editor.getByLabel("Display name").fill("Local");
  await button("Save and use").click();
  await expect(editor).toHaveCount(0);
  await expect(page.getByText("Local", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("afterframe.aiTokens"))).toBe("{}");
});

test("a legacy cloud provider missing its key opens for repair and can be deactivated again", async ({ page }) => {
  await page.goto("/web.html");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await expect(button("Browse Sample Library")).toBeVisible();
  await page.evaluate(() => {
    localStorage.setItem("afterframe.annotationSettings", JSON.stringify({
      providers: [
        { id: "local", type: "ollama", name: "Local", model: "local" },
        { id: "cloud", type: "anthropic", name: "Cloud", model: "vision" },
      ],
      activeProviderId: "local",
    }));
  });
  await page.keyboard.press("ControlOrMeta+,");
  await page.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "AI Annotation" }).click();
  const radios = page.getByRole("radio");
  const editor = page.getByRole("dialog", { name: "Edit Provider" });
  await radios.nth(1).click();
  await expect(editor.getByLabel("Display name")).toHaveValue("Cloud");
  await button("Cancel").click();
  await expect(radios.first()).toBeChecked();
  await radios.nth(1).click();
  await editor.getByLabel("API key").fill("first-draft");
  await button("Save and use").click();
  await expect(radios.nth(1)).toBeChecked();
  await button("Edit").nth(1).click();
  await button("Clear key").click();
  await button("Save and deactivate").click();
  await expect(page.getByText("API key required")).toBeVisible();
  await expect(radios.first()).not.toBeChecked();
  await expect(radios.nth(1)).not.toBeChecked();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("afterframe.annotationSettings")).activeProviderId)).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem("afterframe.aiTokens"))).toBe("{}");
});

test("the browser blocks missing cloud keys, preserves the active provider on failure and never sends its key to a new address", async ({ page }) => {
  let anonymous = false;
  await page.route("https://new.invalid/v1/models", (route) => {
    const headers = route.request().headers();
    anonymous = !headers.authorization && !headers["x-api-key"];
    return route.fulfill({ json: { data: [] } });
  });
  await page.goto("/web.html");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await expect(button("Browse Sample Library")).toBeVisible();
  await page.evaluate(() => {
    localStorage.setItem("afterframe.annotationSettings", JSON.stringify({
      providers: [
        { id: "first", type: "anthropic", name: "First", model: "vision" },
        { id: "second", type: "ollama", name: "Second", model: "local" },
      ],
      activeProviderId: "first",
    }));
    // A credential saved after the page opened, as in another tab.
    localStorage.setItem("afterframe.aiTokens", JSON.stringify({ "annotation:first": { token: "first-draft" } }));
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (window.refuseWrite === key) throw new DOMException("Test quota", "QuotaExceededError");
      return setItem.call(this, key, value);
    };
    window.providerChanges = 0;
    window.addEventListener("annotation-settings:changed", () => window.providerChanges++);
  });
  await page.keyboard.press("ControlOrMeta+,");
  await page.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "AI Annotation" }).click();
  await button("Add new provider").click();
  await button("Save and use").click();
  await expect(page.getByText(/Enter an API key for this provider/)).toBeVisible();
  await button("Cancel").click();
  await button("Edit").first().click();
  const editor = page.getByRole("dialog", { name: "Edit Provider" });
  await expect(editor.getByLabel("API key")).toHaveAttribute("placeholder", /Key saved/);
  await editor.getByLabel("Type").selectOption("openai_compatible");
  await editor.getByLabel("Host URL").fill("https://new.invalid/v1");
  await button("Test connection").click();
  await expect(editor.getByText("Connected, 0 models")).toBeVisible();
  expect(anonymous).toBe(true);
  await expect(button("Save and use")).toBeDisabled();
  await button("Cancel").click();
  await page.evaluate(() => { window.refuseWrite = "afterframe.annotationSettings"; });
  const radios = page.getByRole("radio");
  await radios.nth(1).click();
  await expect(page.getByText(/Couldn’t save annotation settings/)).toBeVisible();
  await expect(radios.first()).toBeChecked();
  await page.evaluate(() => { window.refuseWrite = "afterframe.aiTokens"; });
  const deleteFirst = async () => {
    await button("Delete").first().click();
    await page.locator("[data-layer='confirm']").getByRole("button", { name: "Delete", exact: true }).click();
  };
  await deleteFirst();
  await expect(page.getByText(/Couldn’t delete the provider/)).toBeVisible();
  await expect(radios.first()).toBeChecked();
  expect(await page.evaluate(() => window.providerChanges)).toBe(0);
  await page.evaluate(() => { window.refuseWrite = null; });
  await deleteFirst();
  await expect(radios).toHaveCount(1);
  await expect(radios.first()).toBeChecked();
  expect(await page.evaluate(() => localStorage.getItem("afterframe.aiTokens"))).toBe("{}");
});
