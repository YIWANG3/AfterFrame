// Dragging over the app's labels must not leave a text selection that takes
// over Copy. A user can still select part of a recognition result or a field.
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");
const { sqlite } = require("./helpers/sqlite");

async function dragText(w, element) {
  await expect(element).toBeVisible();
  await element.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  const { left, right, y } = await element.evaluate((el) => {
    if (el.matches("input, textarea")) {
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      const y = el.matches("textarea")
        ? box.top + parseFloat(style.paddingTop) + parseFloat(style.lineHeight) / 2
        : box.top + box.height / 2;
      return { left: box.left + parseFloat(style.paddingLeft), right: box.right - 8, y };
    }
    const range = document.createRange();
    range.selectNodeContents(el);
    // Chromium can split a word into multiple font runs. Drag across the
    // line, even when its first text rectangle contains only one glyph.
    const box = range.getBoundingClientRect();
    return { left: box.left, right: Math.min(box.right, box.left + 90), y: box.top + box.height / 2 };
  });
  await w.mouse.move(left + 1, y);
  await w.mouse.down();
  await w.mouse.move(right - 1, y, { steps: 8 });
  await w.mouse.up();
  return element.evaluate((el) => el.matches("input, textarea")
    ? el.value.slice(el.selectionStart, el.selectionEnd)
    : window.getSelection().toString());
}

test("labels ignore drags while photo text and editable fields keep selection", async () => {
  const { app, window: w, userDataDir, catalogDir } = await launchApp({
    testName: "ui-text-selection",
    prepareCatalog(dir) {
      sqlite(path.join(dir, "catalog.sqlite3"), `
        UPDATE asset_ai_annotations SET detected_text='Central station'
          WHERE asset_id=(SELECT asset_id FROM assets WHERE stem='004-green');
      `);
    },
  });
  try {
    const photos = galleryCards(w);
    await photos.and(w.locator('[data-image-path*="002-orange"]')).click();
    // The app creates the OCR table when it upgrades the fixture.
    sqlite(path.join(catalogDir, "catalog.sqlite3"), `
      INSERT INTO asset_local_text (asset_id, text, engine, languages, fingerprint, file_size, modified_time)
        SELECT asset_id, 'Station entrance', 'fixture', 'en', fingerprint, file_size, modified_time
        FROM assets WHERE stem='004-green';
    `);
    await photos.and(w.locator('[data-image-path*="004-green"]')).click();
    const title = w.getByTestId("inspector-asset-title");
    await expect(title).toContainText("004-green");
    expect(await dragText(w, title)).toBe("");
    expect(await dragText(w, w.getByTestId("gallery-title"))).toBe("");
    const selected = await dragText(w, w.getByTestId("local-text-value"));
    expect(selected).toContain("Station");
    // Exercise Edit > Copy without touching the user's clipboard.
    await app.evaluate(({ clipboard, Menu }) => {
      clipboard.writeText = (text) => { globalThis.copiedText = text; };
      const items = Menu.getApplicationMenu().items.flatMap((menu) => menu.submenu?.items || []);
      items.find((item) => item.accelerator === "CmdOrCtrl+C").click();
    });
    await expect.poll(() => app.evaluate(() => globalThis.copiedText)).toBe(selected);
    expect(await dragText(w, w.getByTestId("annotation-detected-text"))).toContain("Central");

    await w.getByTestId("inspector-description").getByRole("button").first().click();
    const description = w.getByTestId("description-input");
    await description.fill("Afternoon");
    expect(await dragText(w, description)).toBe("Afternoon");
    await description.press("Escape");

    const search = w.locator("[data-toolbar-search]");
    await search.fill("red");
    expect(await dragText(w, search)).toBe("red");
    await search.press("Escape");

    await w.keyboard.press("ControlOrMeta+,");
    await w.getByRole("button", { name: "Integrations" }).click();
    await w.getByRole("button", { name: "Set up by hand" }).click();
    expect(await dragText(w, w.locator("[data-mcp-snippet='claudeCode']"))).toContain("claude mcp");
  } finally {
    await closeApp(app, userDataDir);
  }
});
