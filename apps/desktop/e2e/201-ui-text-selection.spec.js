// Dragging over the app's labels must not leave a text selection that takes
// over Copy. A user can still select part of a recognition result or a field.
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");
const { sqlite } = require("./helpers/sqlite");

// Cross the drag threshold, then go straight to the end of the text.
// On parallel Mac runs long drags can stop at an intermediate glyph.
// Let Chromium paint the selection before releasing the button.
async function dragTo(w, x, y, steps = 2) {
  await w.mouse.down();
  try {
    await w.mouse.move(x, y, { steps });
    await w.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  } finally {
    await w.mouse.up();
  }
}

async function dragText(w, element) {
  await expect(element).toBeVisible();
  await element.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  const { left, right, y, steps } = await element.evaluate((el) => {
    if (el.matches("input, textarea")) {
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      const y = el.matches("textarea")
        ? box.top + parseFloat(style.paddingTop) + parseFloat(style.lineHeight) / 2
        : box.top + box.height / 2;
      return { left: box.left + parseFloat(style.paddingLeft), right: box.right - 8, y, steps: 8 };
    }
    const range = document.createRange();
    range.selectNodeContents(el);
    // Chromium can split a word into multiple font runs. Drag across the
    // line, even when its first text rectangle contains only one glyph.
    const box = range.getBoundingClientRect();
    return { left: box.left, right: Math.min(box.right, box.left + 90), y: box.top + box.height / 2 };
  });
  await w.mouse.move(left + 1, y);
  await dragTo(w, right - 1, y, steps);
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
    expect(await dragText(w, w.getByTestId("gallery-title"))).toBe("");
    const panel = w.locator('[data-inspector-variant="panel"]');
    expect(await dragText(w, panel.getByText("Dimensions", { exact: true }))).toBe("");
    expect(await dragText(w, title)).toBe("004-green.jpg");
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

    const tag = panel.locator('[data-tag="city"] button').first();
    expect(await dragText(w, tag)).toBe("city");
    const caption = w.getByTestId("inspector-description").getByRole("button").first();
    expect(await dragText(w, caption)).toContain("Harbour");
    await expect(w.getByTestId("description-input")).toHaveCount(0);
    await caption.click();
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

test("details copy as text in both panels, with normal clicks and photo copy preserved", async () => {
  const { app, window: w, userDataDir } = await launchApp({
    testName: "detail-text-selection",
    prepareCatalog(dir) {
      sqlite(path.join(dir, "catalog.sqlite3"), `
        UPDATE assets SET metadata_json=json_set(metadata_json, '$.camera_model', 'Nikon Z8')
          WHERE stem='001-red';
      `);
    },
  });
  try {
    // Capture the actual Copy and Reveal destinations without touching Finder
    // or the system clipboard, including if a drag accidentally becomes a click.
    await app.evaluate(({ clipboard, ipcMain }) => {
      clipboard.writeText = (text) => { globalThis.copied = text; };
      ipcMain.removeHandler("app:copy-files");
      ipcMain.handle("app:copy-files", (_, files) => {
        globalThis.copied = files;
        return { copied: files, missing: [] };
      });
      globalThis.reveals = [];
      ipcMain.removeHandler("workspace:reveal");
      ipcMain.handle("workspace:reveal", (_, file) => { globalThis.reveals.push(file); });
    });
    const card = galleryCards(w).and(w.locator('[data-image-path*="001-red"]'));
    await card.click();
    const panel = w.locator('[data-inspector-variant="panel"]');
    const title = panel.getByTestId("inspector-asset-title");
    await expect(title).toHaveText("001-red.jpg");
    expect(await dragText(w, title)).toBe("001-red.jpg");
    await w.keyboard.press("ControlOrMeta+c");
    const copied = () => app.evaluate(() => globalThis.copied);
    await expect.poll(copied).toBe("001-red.jpg");
    expect(await dragText(w, panel.getByText("600 × 400", { exact: true }))).toBe("600 × 400");
    expect(await dragText(w, panel.getByTestId("inspector-imported"))).toMatch(/\d/);
    expect(await dragText(w, panel.getByRole("button", { name: /48\.8566/ }))).toContain("48.8566");
    await expect(w.getByTestId("photo-map")).toHaveCount(0);
    const source = panel.getByTestId("inspector-source-path");
    const file = await source.getAttribute("data-path");
    const folder = panel.getByTestId("inspector-folder");
    await source.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
    const from = await folder.boundingBox();
    const to = await source.boundingBox();
    await w.mouse.move(from.x + 2, from.y + from.height / 2);
    await dragTo(w, to.x + to.width - 2, to.y + to.height / 2, 12);
    const selectedText = () => w.evaluate(() => window.getSelection().toString());
    expect(await selectedText()).toContain(await folder.innerText());
    expect(await selectedText()).toContain("001-red.jpg");
    expect((await dragText(w, source)).length).toBeGreaterThan(0);
    const reveals = () => app.evaluate(() => globalThis.reveals);
    expect(await reveals()).toEqual([]);
    await source.click();
    await expect.poll(reveals).toEqual([file]);
    expect(await dragText(w, panel.getByText("Nikon Z8", { exact: true }))).toBe("Nikon Z8");
    await card.click();
    await w.keyboard.press("ControlOrMeta+c");
    await expect.poll(copied).toEqual([file]);

    expect(await dragText(w, title)).toBe("001-red.jpg");
    await w.keyboard.press("Space");
    await expect(w.locator("[data-layer='lightbox']")).toBeVisible();
    await expect.poll(selectedText).toBe("");
    await w.keyboard.press("i");
    const info = w.getByTestId("lightbox-info");
    await expect(info).toBeVisible();
    expect(await dragText(w, info.getByTestId("inspector-asset-title"))).toBe("001-red.jpg");
    expect(await dragText(w, info.getByText("Nikon Z8", { exact: true }))).toBe("Nikon Z8");
    await w.keyboard.press("ControlOrMeta+c");
    await expect.poll(copied).toBe("Nikon Z8");
    await w.keyboard.press("i");
    await expect(info).toHaveCount(0);
    await expect.poll(selectedText).toBe("");
    await w.keyboard.press("ControlOrMeta+c");
    await expect.poll(copied).toEqual([file]);
    await w.keyboard.press("i");
    await expect(info).toBeVisible();
    // Dimensions often stay the same across adjacent photos. The selection
    // still belongs to the old one, even when React can reuse its text node.
    expect(await dragText(w, info.getByText("600 × 400", { exact: true }))).toBe("600 × 400");
    const first = await galleryCards(w).first().getAttribute("data-image-path");
    await w.keyboard.press(first === file ? "ArrowRight" : "ArrowLeft");
    await expect(info.getByTestId("inspector-asset-title")).not.toHaveText("001-red.jpg");
    await expect.poll(selectedText).toBe("");
  } finally {
    await closeApp(app, userDataDir);
  }
});
