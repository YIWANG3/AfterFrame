// A catalog can bind an existing tag to a key. The key adds just that
// tag to the selection or the displayed photo, without disturbing old tags.
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, collectCoverage, galleryCards } = require("./helpers/app");
const { lightbox } = require("./helpers/lightbox");

const photos = (w) => galleryCards(w).and(w.locator('[data-asset-type="image"]'));
const row = (w, tag) => w.locator(`[data-shortcut-tag="${tag}"]`);
const recorder = (w) => w.locator("[data-shortcut-recorder]");
const tagsOf = (w, id) => w.evaluate(async (assetId) =>
  (await window.mediaWorkspace.getAssetTags(assetId)).tags, id);

async function settings(w) {
  await w.keyboard.press("ControlOrMeta+Slash");
  await expect(w.getByTestId("add-tag-shortcut")).toBeVisible();
}

async function choose(w, tag, query = tag) {
  await w.getByTestId("add-tag-shortcut").click();
  await w.getByTestId("shortcut-tag-search").fill(query);
  await w.locator(`[data-shortcut-pick="${tag}"]`).click();
  await expect(recorder(w)).toBeFocused();
}

async function bind(w) {
  await expect(photos(w).first()).toBeVisible();
  await settings(w);
  await choose(w, "seeded-tag");
  await w.keyboard.press("j");
  await expect(row(w, "seeded-tag").locator('[data-shortcut-key="KeyJ"]')).toBeVisible();
  await w.keyboard.press("Escape");
  await expect(w.getByTestId("shortcuts-settings")).toHaveCount(0);
}

test("conflicts include T, rating advance, reserved keys, other tags and app rebindings", async () => {
  const { app, window: w, userDataDir } = await launchApp({ testName: "tag-shortcut-keys" });
  try {
    await bind(w);
    await settings(w);
    await choose(w, "city", "城市");
    const warning = row(w, "city").getByRole("alert");
    await w.keyboard.press("t");
    await expect(warning).toContainText("Add Tags");
    await w.keyboard.press("Shift+3");
    await expect(warning).toContainText("already used");
    await w.keyboard.press("ControlOrMeta+c");
    await expect(warning).toContainText("system key");
    await w.keyboard.press("j");
    await expect(warning).toContainText("seeded-tag");
    await w.keyboard.press("k");
    await expect(row(w, "city").locator('[data-shortcut-key="KeyK"]')).toBeVisible();
    const pick = w.locator('[data-shortcut-row="flag.pick"]');
    await pick.locator("[data-shortcut-key]").click();
    await w.keyboard.press("j");
    await expect(pick.locator('[data-shortcut-notice="tag"]')).toContainText("seeded-tag");
    await expect(pick.locator('[data-shortcut-key="KeyP"]')).toBeVisible();
    await row(w, "city").locator("[data-shortcut-key]").click();
    await w.keyboard.press("Escape");
    await expect(row(w, "city").locator('[data-shortcut-key="KeyK"]')).toBeVisible();
    await row(w, "city").getByRole("button", { name: /Remove/ }).click();
    await expect(row(w, "city")).toHaveCount(0);
    await w.keyboard.press("Escape");
    await photos(w).first().click();
    await w.keyboard.press("t");
    await expect(w.getByTestId("tag-batch-dialog")).toBeVisible();
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("restoring an app key leaves the catalog binding visible but inactive", async () => {
  const { app, window: w, userDataDir } = await launchApp({ testName: "tag-shortcut-restore" });
  try {
    await expect(photos(w).first()).toBeVisible();
    await settings(w);
    const pick = w.locator('[data-shortcut-row="flag.pick"]');
    await pick.locator('[data-shortcut-key="KeyP"]').click();
    await w.keyboard.press("k");
    await expect(pick.locator('[data-shortcut-key="KeyK"]')).toBeVisible();
    await choose(w, "seeded-tag");
    await w.keyboard.press("p");
    const tag = row(w, "seeded-tag");
    await expect(tag.locator('[data-shortcut-key="KeyP"]')).toBeVisible();
    await w.getByRole("button", { name: "Restore Defaults" }).click();
    await w.getByRole("button", { name: "Restore Defaults" }).last().click();
    await expect(pick.locator('[data-shortcut-key="KeyP"]')).toBeVisible();
    await expect(tag.getByRole("alert")).toContainText("Flag as Pick");
    await w.keyboard.press("Escape");
    const card = photos(w).first();
    const id = await card.getAttribute("data-asset-id");
    await w.evaluate((assetId) => window.mediaWorkspace.removeAssetTags([assetId], ["seeded-tag"]), id);
    await card.click();
    await w.keyboard.press("p");
    await expect(card).toHaveAttribute("data-flag", "pick");
    expect(await tagsOf(w, id)).not.toContain("seeded-tag");
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("batch Undo leaves pre-existing tags alone and the lightbox tags only the displayed photo", async () => {
  const { app, window: w, userDataDir } = await launchApp({ testName: "tag-shortcut-selection" });
  try {
    await bind(w);
    const a = photos(w).first(), b = photos(w).nth(1);
    const first = await a.getAttribute("data-asset-id"), second = await b.getAttribute("data-asset-id");
    await w.evaluate(async ([a, b]) => {
      await window.mediaWorkspace.addAssetTags([a], ["seeded-tag"]);
      await window.mediaWorkspace.removeAssetTags([b], ["seeded-tag"]);
    }, [first, second]);
    await a.click();
    await b.click({ modifiers: ["ControlOrMeta"] });
    await expect(a).toHaveAttribute("data-selected", "true");
    await w.keyboard.press("j");
    const toast = w.getByTestId("toast-card").filter({ hasText: "seeded-tag" });
    await expect(toast).toContainText("to 1 photo");
    await expect.poll(() => tagsOf(w, second)).toContain("seeded-tag");
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect.poll(() => tagsOf(w, second)).not.toContain("seeded-tag");
    expect(await tagsOf(w, first)).toContain("seeded-tag");
    await w.evaluate((id) => window.mediaWorkspace.removeAssetTags([id], ["seeded-tag"]), first);
    await w.keyboard.press("Space");
    await expect(lightbox(w)).toBeVisible();
    await expect(a).toHaveAttribute("data-selected", "true");
    await expect(b).toHaveAttribute("data-selected", "true");
    await w.keyboard.press("j");
    await expect(toast).toContainText("to 1 photo");
    await expect.poll(() => tagsOf(w, second)).toContain("seeded-tag");
    expect(await tagsOf(w, first)).not.toContain("seeded-tag");
    await w.keyboard.press("j");
    await expect(w.getByText(/already on the selection/)).toBeVisible();
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("typing, composition, repeats and a stale catalog cannot trigger a shortcut", async () => {
  const { app, window: w, userDataDir } = await launchApp({ testName: "tag-shortcut-input" });
  try {
    await bind(w);
    const card = photos(w).first();
    const id = await card.getAttribute("data-asset-id");
    await w.evaluate((assetId) => window.mediaWorkspace.removeAssetTags([assetId], ["seeded-tag"]), id);
    await card.click();
    await w.keyboard.press("t");
    const input = w.getByTestId("tag-batch-input");
    await input.pressSequentially("jj");
    await expect(input).toHaveValue("jj");
    await w.keyboard.press("Escape");
    await expect(w.getByTestId("tag-batch-dialog")).toHaveCount(0);
    await w.evaluate(() => {
      for (const flags of [{ isComposing: true }, { repeat: true }]) {
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "j", code: "KeyJ", bubbles: true, ...flags }));
      }
    });
    const stale = await w.evaluate((assetId) => window.mediaWorkspace.applyTagShortcut({
      catalogPath: "another-catalog", assetIds: [assetId], tag: "seeded-tag", binding: "KeyJ",
    }), id);
    expect(stale).toBeNull();
    expect(await tagsOf(w, id)).not.toContain("seeded-tag");
    await w.keyboard.press("j");
    await expect(w.getByTestId("inspector-tags").locator('[data-tag="seeded-tag"]')).toBeVisible();
    await w.getByTestId("toast-card").getByRole("button", { name: "Undo" }).click();
    await expect(w.getByTestId("inspector-tags").locator('[data-tag="seeded-tag"]')).toHaveCount(0);
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("bindings persist, follow a rename and disappear with a deleted tag", async () => {
  const ctx = await launchApp({ testName: "tag-shortcut-life" });
  try {
    await bind(ctx.window);
    await collectCoverage(ctx.app);
    await ctx.app.close();
    Object.assign(ctx, await launchApp({ testName: "tag-shortcut-life", reuseUserDataDir: ctx.userDataDir, keepCatalog: true }));
    const w = ctx.window;
    await expect(photos(w).first()).toBeVisible();
    await w.getByTestId("sidebar-tags").click();
    const page = w.getByTestId("tags-view");
    await page.locator('[data-tag-row="seeded-tag"]').hover();
    await page.locator('[data-tag-menu="seeded-tag"]').click();
    await w.locator("[data-tag-menu-rename]").click();
    const input = page.locator('[data-tag-row="seeded-tag"] input');
    await input.fill("journey");
    await input.press("Enter");
    await expect(page.locator('[data-tag-row="journey"]')).toBeVisible();
    await settings(w);
    await expect(row(w, "journey").locator('[data-shortcut-key="KeyJ"]')).toBeVisible();
    await w.keyboard.press("Escape");
    await page.locator('[data-tag-row="journey"]').hover();
    await page.locator('[data-tag-menu="journey"]').click();
    await w.locator("[data-tag-menu-delete]").click();
    await w.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.locator('[data-tag-row="journey"]')).toHaveCount(0);
    await settings(w);
    await expect(row(w, "journey")).toHaveCount(0);
    await w.keyboard.press("Escape");
    await w.getByRole("button", { name: /^All Assets/ }).click();
    await photos(w).first().click();
    await w.keyboard.press("j");
    await w.getByTestId("sidebar-tags").click();
    await expect(page.locator('[data-tag-row="city"]')).toBeVisible();
    await expect(page.locator('[data-tag-row="journey"]')).toHaveCount(0);
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
  }
});
