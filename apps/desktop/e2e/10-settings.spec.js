// Settings overlay: all four tabs switch and render their real content,
// Escape closes back to the gallery.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const { launchApp, closeApp, waitForEditor, galleryCards, lacks, openTool } = require("./helpers/app");

let ctx;

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "settings" });
  await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

test("opens with the settings shortcut on the General tab; AI Annotation is a click away", async () => {
  await ctx.window.keyboard.press("ControlOrMeta+,");
  await expect(ctx.window.getByText("Appearance")).toBeVisible({ timeout: 5_000 });
  await ctx.window.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "AI Annotation" }).click();
  await expect(ctx.window.getByText("Auto-annotation providers")).toBeVisible({ timeout: 5_000 });
  await ctx.window.getByRole("button", { name: "Add new provider" }).click();
  await expect(ctx.window.getByText("New Provider", { exact: true })).toBeVisible();
  // What goes to the service, where the photo was taken included.
  await expect(ctx.window.getByText(/Where your images go — when you annotate, .* GPS coordinates when available\./)).toBeVisible();
  await ctx.window.getByRole("button", { name: "Cancel" }).click();
});

test("General tab — theme selector flips the applied theme live", async () => {
  await ctx.window.getByRole("button", { name: "General" }).click();
  await expect(ctx.window.getByText("Appearance")).toBeVisible();
  // The 26px card comes from the settings-only styles in index.css (they
  // once keyed on the overlay's z-index and silently stopped matching when
  // #107 raised it); the filled, borderless pill is the Select primitive's
  // own chrome (src/ui/fields.jsx).
  const styles = await ctx.window.evaluate(() => {
    const root = document.querySelector("[data-settings-overlay]");
    const card = root.querySelector(":scope > .rounded-xl");
    const select = root.querySelector("select");
    return {
      card: getComputedStyle(card).borderRadius,
      select: getComputedStyle(select).borderRadius,
      selectBorder: getComputedStyle(select).borderTopWidth,
    };
  });
  expect(styles).toEqual({ card: "26px", select: "9999px", selectBorder: "0px" });
  // Three selects on this tab: language (0), theme (1), interface scale (2).
  const themeSelect = ctx.window.getByRole("combobox").nth(1);
  await themeSelect.selectOption("light");
  await expect
    .poll(() => ctx.window.evaluate(() => document.documentElement.dataset.theme))
    .toBe("light");
  // Revert so the rest of the suite / gallery see the default dark theme.
  await themeSelect.selectOption("dark");
  await expect
    .poll(() => ctx.window.evaluate(() => document.documentElement.dataset.theme))
    .toBe("dark");
});

test("the tabs in the list stand evenly", async () => {
  if (!await ctx.window.getByRole("button", { name: "General" }).isVisible()) {
    await ctx.window.keyboard.press("ControlOrMeta+,");
  }
  const list = ctx.window.getByRole("navigation", { name: "Settings" });
  await expect(list.getByRole("button", { name: "About" })).toBeVisible();
  const gaps = () => list.getByRole("button").evaluateAll((tabs) => {
    const boxes = tabs.map((tab) => tab.getBoundingClientRect());
    return [...new Set(boxes.slice(1).map((box, index) => Math.round(box.top - boxes[index].bottom)))];
  });
  // Polled: the panel may still be opening.
  await expect.poll(gaps).toEqual([2]);
});

// The tab list started 8 px under the header and the pane 24, and Photo
// Analysis had a line of small print above its first card.
test("a tab's first card starts level with the first tab in the list", async () => {
  if (!await ctx.window.getByRole("button", { name: "General" }).isVisible()) {
    await ctx.window.keyboard.press("ControlOrMeta+,");
  }
  const tabs = ctx.window.getByRole("navigation", { name: "Settings" });
  const topOf = async (locator) => (await locator.boundingBox()).y;
  for (const [name, title] of [["General", "Appearance"], ["Photo Analysis", "Analyzed on this computer only"], ["Export", "Export presets"]]) {
    await tabs.getByRole("button", { name, exact: true }).click();
    const card = ctx.window.locator("[data-settings-overlay] section").first();
    await expect(card, name).toContainText(title);
    // Polled: the panel may still be opening.
    await expect.poll(async () => Math.abs(await topOf(card) - await topOf(tabs.getByRole("button").first())), { message: name })
      .toBeLessThan(1);
  }
});

test("AI Repaint tab renders the provider list", async () => {
  await ctx.window.getByRole("button", { name: "AI Repaint" }).click();
  // Fresh test profile has no providers configured — the empty-state callout
  await expect(ctx.window.getByText(/No repaint provider configured/i)).toBeVisible({ timeout: 5_000 });
  await ctx.window.getByRole("button", { name: "Add provider" }).click();
  await expect(ctx.window.getByText("New Provider", { exact: true })).toBeVisible();
  await ctx.window.getByRole("button", { name: "Cancel" }).click();
});

test("Photo Analysis holds each feature's model beside its switch; without a face model it offers choosing one", async () => {
  // This test also runs independently via --grep, where the earlier test that
  // opens the shared Settings overlay is intentionally skipped.
  if (!await ctx.window.getByRole("button", { name: "General" }).isVisible()) {
    await ctx.window.keyboard.press("ControlOrMeta+,");
  }
  const tabs = ctx.window.getByRole("navigation", { name: "Settings" });
  await tabs.getByRole("button", { name: "Photo Analysis" }).click();
  // The two tabs it replaces are gone.
  await expect(tabs.getByRole("button", { name: /Local Models|People & Pets/ })).toHaveCount(0);
  const pane = ctx.window.locator("[data-settings-overlay]");
  await expect(pane.getByRole("switch", { name: "Colors: Auto" })).toBeVisible();
  // Nothing to open first: no row has a fold.
  await expect(pane.locator("[aria-expanded]")).toHaveCount(0);
  if (lacks("people")) {
    // A build without recognition keeps the rows and says what they need.
    for (const id of ["people-locked", "pets-locked"]) await expect(ctx.window.getByTestId(id)).toContainText(/macOS/);
    await expect(ctx.window.getByTestId("people-analysis")).toHaveCount(0);
    await expect(ctx.window.getByTestId("pet-model")).toHaveCount(0);
    return;
  }
  const face = ctx.window.getByTestId("people-analysis");
  const pet = ctx.window.getByTestId("pet-model");
  await expect(face).toContainText("Model file missing");
  // Nothing to switch on yet: the pet row offers its model instead.
  await expect(pet.getByRole("button", { name: "Download 40 MB" })).toBeVisible();
  await expect(pet.getByRole("switch")).toHaveCount(0);
  // One switch for people and pets on import. It is opt-in, and cannot be
  // switched on without a model.
  const autoIndex = pane.getByRole("switch", { name: "People: Auto" });
  await expect(autoIndex).toHaveCount(1);
  await expect(autoIndex).toHaveAttribute("aria-checked", "false");
  await expect(autoIndex).toBeDisabled();
  await expect(face.getByRole("button", { name: "Analyze", exact: true })).toBeDisabled();
  // Choosing one of your own is in view, as is importing the pets' download.
  await expect(face.getByRole("button", { name: "Import from file…" })).toBeEnabled();
  for (const name of ["View source", "Import from file…", "Use another…"]) await expect(pet.getByRole("button", { name })).toBeEnabled();
  await expect(face.getByRole("button", { name: /Download/ })).toHaveCount(0);
});

test("Library tab renders catalog/cache groups + HD preview toggle", async () => {
  // exact: the toolbar's "Remove from Library" (shown for the selection) is a button too.
  await ctx.window.getByRole("button", { name: "Library", exact: true }).click();
  await expect(ctx.window.getByText("Current catalog", { exact: true })).toBeVisible();
  await expect(ctx.window.getByText("Current Catalog", { exact: true }).first()).toBeVisible();
  // Catalog contents reflect the seeded fixture: 13 images + 1 video = 14.
  await expect(ctx.window.getByText("14 assets · 13 photos · 1 videos")).toBeVisible();
  await expect(ctx.window.getByText("Cache & storage")).toBeVisible();
  await expect(ctx.window.getByText(/up to 2 GB of video proxies, 1 GB of rendered photos/)).toBeVisible();
  await expect(ctx.window.getByText("Video hover frames", { exact: true })).toBeHidden();
  await ctx.window.getByText("Advanced cache options").click();
  // The caches that grow with use say what they keep (review 2026-11-27);
  // the hover filmstrips have a row of their own.
  await expect(ctx.window.getByText("Video hover frames", { exact: true })).toBeVisible();
  await expect(ctx.window.getByText(/across it in the grid\. Keeps the most recent 256 MB/)).toBeVisible();
  await expect(ctx.window.getByText(/10-bit HEVC.*Keeps the most recent 2 GB/)).toBeVisible();
  await expect(ctx.window.getByText(/depth-aware text\. Keeps the most recent 256 MB/)).toBeVisible();
  await expect(ctx.window.getByText("Synced folders", { exact: true })).toBeVisible();
  await expect(ctx.window.getByText("No synced folders in this catalog yet.")).toBeVisible();
  // HD previews are opt-in: the toggle exists and defaults off.
  const hdToggle = ctx.window.getByText("Generate HD previews (2000px)", { exact: true })
    .locator("xpath=ancestor::div[contains(@class,'justify-between')][1]").getByRole("switch");
  await expect(ctx.window.getByText("Generate HD previews (2000px)")).toBeVisible();
  await expect(hdToggle).toHaveAttribute("aria-checked", "false");
  // Colour analysis moved to Photo Analysis.
  await expect(ctx.window.getByRole("switch", { name: "Colors: Auto" })).toHaveCount(0);
});

test("a switch that is on shows its knob in both themes", async () => {
  if (!await ctx.window.getByRole("button", { name: "General" }).isVisible()) {
    await ctx.window.keyboard.press("ControlOrMeta+,");
  }
  await ctx.window.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Photo Analysis" }).click();
  // A switch that is on shows its knob against the track in both themes, at
  // the 3:1 WCAG asks of a control. The accent is monochrome (white in the
  // dark theme), and a white knob on it was 1.1:1.
  const colorsToggle = ctx.window.getByRole("switch", { name: "Colors: Auto" });
  await expect(colorsToggle).toHaveAttribute("aria-checked", "true");
  const contrast = (theme) => colorsToggle.evaluate((el, next) => {
    // The track and knob ease between colours: read them with that off, or a
    // read right after the switch gets the previous theme's colour.
    for (const node of [el, el.firstElementChild]) node.style.transition = "none";
    document.documentElement.dataset.theme = next;
    const luminance = (css) => {
      const [r, g, b] = css.match(/\d+(\.\d+)?/g).slice(0, 3).map((v) => {
        const c = Number(v) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [a, b] = [getComputedStyle(el).backgroundColor, getComputedStyle(el.firstElementChild).backgroundColor].map(luminance);
    for (const node of [el, el.firstElementChild]) node.style.transition = "";
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }, theme);
  for (const theme of ["light", "dark"]) {
    expect(await contrast(theme), `${theme} theme`).toBeGreaterThanOrEqual(3);
  }
});

// On Windows another program can have the settings file locked. Read as if there were none, the
// next change was written over everything else in it. Refused here on every system.
test("a change made while the settings can't be read leaves them as they are, and the next one is added to them", async () => {
  const file = path.join(ctx.userDataDir, "afterframe", "settings.json");
  const saved = () => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")).previews : null);
  const tab = (name) => ctx.window.getByRole("navigation", { name: "Settings" }).getByRole("button", { name, exact: true });
  const hd = ctx.window.getByText("Generate HD previews (2000px)", { exact: true })
    .locator("xpath=ancestor::div[contains(@class,'justify-between')][1]").getByRole("switch");
  const colors = ctx.window.getByRole("switch", { name: "Colors: Auto" });
  if (!await tab("Library").isVisible()) await ctx.window.keyboard.press("ControlOrMeta+,");
  await tab("Library").click();
  await hd.click();
  await expect.poll(saved).toEqual({ generateHd: true });
  const before = fs.readFileSync(file);

  await tab("Photo Analysis").click();
  await expect(colors).toHaveAttribute("aria-checked", "true");
  await ctx.app.evaluate((_electron, locked) => {
    const files = process.getBuiltinModule("node:fs");
    const { readFileSync } = files;
    files.readFileSync = (from, ...rest) => {
      if (from === locked) throw Object.assign(new Error("EBUSY: resource busy or locked, open"), { code: "EBUSY" });
      return readFileSync(from, ...rest);
    };
    globalThis.unlockSettings = () => { files.readFileSync = readFileSync; };
  }, file);
  try {
    await colors.click();
    // Answered once the change asked for before it has been written, or has failed.
    await ctx.window.evaluate(() => window.mediaWorkspace.getAnnotationSettings());
    expect(fs.readFileSync(file).equals(before)).toBe(true);
  } finally {
    await ctx.app.evaluate(() => globalThis.unlockSettings());
  }
  await colors.click();
  await expect.poll(saved).toEqual({ generateHd: true, analyzeColors: true });

  await tab("Library").click();
  await hd.click();
  await expect.poll(saved).toEqual({ generateHd: false, analyzeColors: true });
});

test("Integrations tab shows the live MCP endpoint and copies a working config", async () => {
  await ctx.window.getByRole("button", { name: "Integrations" }).click();
  await expect(ctx.window.locator("[data-mcp-status='running']")).toBeVisible();
  // The snippets are built from the port this instance actually bound, not a default.
  const url = `http://127.0.0.1:${ctx.mcpPort}/mcp`;
  await expect(ctx.window.getByText(new RegExp(`${url} · \\d+ tools`))).toBeVisible();
  // The snippets sit under "Set up by hand", below the one-click rows (e2e 122),
  // and use the name this build registers under: afterframe-dev unpackaged.
  const name = await ctx.app.evaluate(({ app }) => (app.isPackaged ? "afterframe" : "afterframe-dev"));
  await ctx.window.getByRole("button", { name: "Set up by hand" }).click();
  await expect(ctx.window.locator("[data-mcp-snippet='claudeCode']"))
    .toHaveText(`claude mcp add --transport http ${name} ${url}`);
  const desktop = JSON.parse(await ctx.window.locator("[data-mcp-snippet='claudeDesktop']").innerText());
  expect(desktop.mcpServers[name]).toEqual({ command: "npx", args: ["-y", "mcp-remote", url] });

  const jsonRow = ctx.window.locator("[data-mcp-snippet='json']");
  await jsonRow.locator("xpath=..").getByRole("button", { name: "Copy" }).click();
  await expect(jsonRow.locator("xpath=..").getByRole("button", { name: "Copied" })).toBeVisible();
  const clip = JSON.parse(await ctx.app.evaluate(({ clipboard }) => clipboard.readText()));
  expect(clip.mcpServers[name]).toEqual({ type: "http", url });
});

test("About tab renders the product blurb", async () => {
  await ctx.window.getByRole("button", { name: "About" }).click();
  await expect(ctx.window.getByText(/local-first photo workspace/i)).toBeVisible();
  const hasUpdater = await ctx.app.evaluate(({ app }) => app.isPackaged && ["darwin", "win32"].includes(process.platform));
  if (hasUpdater) {
    // A packaged build (AFTERFRAME_E2E_EXECUTABLE) has the updater: Software
    // Update, waiting to be asked, since under e2e it doesn't check by itself.
    await expect(ctx.window.locator("[data-update-status]")).toHaveAttribute("data-update-status", "idle");
    await expect(ctx.window.getByRole("button", { name: "Check Now" })).toBeVisible();
    await expect(ctx.window.getByRole("button", { name: "Open Releases" })).toHaveCount(0);
  } else {
    // A dev run has no updater (e2e/104-auto-update.spec.js gives it a feed):
    // About keeps the way to the releases page instead.
    await expect(ctx.window.getByRole("button", { name: "Open Releases" })).toBeVisible();
    await expect(ctx.window.locator("[data-update-status]")).toHaveCount(0);
  }
});

// The logo is chalk with no ground of its own. Chalk doesn't show on a light
// page, so there it stands on its own dark one, and it changes with the theme.
test("About shows the logo and the name as the logo writes it, in both themes", async () => {
  const page = ctx.window;
  const header = page.locator("[data-settings-overlay]").locator("div", { has: page.locator("img.app-logo") }).last();
  const logo = header.locator("img.app-logo");
  await expect(logo).toBeVisible();
  await expect(logo).toHaveJSProperty("complete", true);
  expect(await logo.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
  // The name's letters come with the app, not from the system.
  await expect(header.getByText("AfterFrame", { exact: true })).toHaveCSS("font-family", /^"AfterFrame Brand"/);
  await expect.poll(() => page.evaluate(() => [...document.fonts].filter((f) => f.family.includes("AfterFrame Brand") && f.status === "loaded").length)).toBeGreaterThan(0);

  // How light the picture is inside the frame, where there is only ground, and
  // how much colour it has in all.
  const look = async () => {
    const { data, info } = await sharp(await logo.screenshot()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const at = (x, y) => { const i = (Math.round(y * info.height) * info.width + Math.round(x * info.width)) * 3; return Math.max(data[i], data[i + 1], data[i + 2]); };
    let coloured = 0;
    for (let i = 0; i < data.length; i += 3) if (Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]) > 80) coloured += 1;
    return { inside: at(0.45, 0.45), coloured: coloured / (data.length / 3) };
  };
  const themeSelect = page.getByRole("combobox").nth(1);
  const about = page.getByRole("button", { name: "About" });
  const general = page.getByRole("button", { name: "General" });
  try {
    for (const theme of ["light", "dark"]) {
      await general.click();
      await themeSelect.selectOption(theme);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await about.click();
      await expect(logo).toBeVisible();
      await expect.poll(async () => { const { inside, coloured } = await look(); return inside < 60 && coloured > 0.03; }, { message: theme }).toBe(true);
    }
  } finally {
    await general.click();
    await themeSelect.selectOption("dark");
    await about.click();
  }
});

test("Escape closes settings and restores the gallery", async () => {
  await ctx.window.keyboard.press("Escape");
  await expect(ctx.window.getByText("Auto-annotation providers")).toHaveCount(0);
  await expect(galleryCards(ctx.window).first()).toBeVisible();
});

test("Settings opens over the editor and a collage, and keeps its keys to itself", async () => {
  const w = ctx.window;
  const settingsOnTop = () => w.evaluate(() => !!document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest("[data-top-layer]"));

  // Over the editor: Delete / Backspace in Settings leave the selected layer
  // alone, and Escape closes Settings, not the editor.
  const photo = await w.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 20 }).then((rows) => rows.find((r) => r.asset_type !== "video")));
  await w.evaluate((item) => window.__afterframeTest.openEditor(item), photo);
  await waitForEditor(w, { preview: true });
  await openTool(w, "none");
  await w.evaluate(() => window.__afterframeTest.addTextLayer("keep me"));
  await w.keyboard.press("ControlOrMeta+,");
  await expect.poll(settingsOnTop).toBe(true);
  await w.keyboard.press("Backspace");
  await w.keyboard.press("Delete");
  expect(await w.evaluate(() => window.__afterframeTest.getState().leaves.length)).toBe(1);
  await w.keyboard.press("Escape");
  await expect(w.locator("[data-top-layer]")).toHaveCount(0);
  expect(await w.evaluate(() => window.__afterframeTest.getEditorOpen())).toBe(true);
  await w.evaluate(() => window.__afterframeTest.closeEditor());

  // Over a collage (whose Escape listener hears keys first): Escape closes
  // Settings only; the next one closes the collage.
  const cards = galleryCards(w);
  await cards.nth(0).click();
  await cards.nth(1).click({ modifiers: ["Shift"] });
  await cards.nth(0).click({ button: "right" });
  await w.getByText(/^Collage$/).click();
  await expect(w.getByTestId("collage-canvas")).toBeVisible({ timeout: 10_000 });
  await w.keyboard.press("ControlOrMeta+,");
  await expect.poll(settingsOnTop).toBe(true);
  await w.keyboard.press("Escape");
  await expect(w.locator("[data-top-layer]")).toHaveCount(0);
  await expect(w.getByTestId("collage-canvas")).toBeVisible();
  await w.keyboard.press("Escape");
  await expect(w.getByTestId("collage-canvas")).toHaveCount(0);
});

test("auto-analyze faces on import stays silent when no model is installed", async () => {
  // The setting can outlive its model (removed, or settings carried to a new
  // Mac). An import must then finish cleanly: no people job, no error toast.
  // Last in the file: it adds photos to the catalog the tab tests count.
  const state = await ctx.window.evaluate(() => window.mediaWorkspace.setPeopleAutoIndexOnImport(true));
  expect(state.autoIndexOnImport).toBe(true);
  expect(state.activeModel).toBeNull();
  const before = await ctx.window.evaluate(() => window.mediaWorkspace.getImportStatus());
  // The renderer's own import path (what a watched folder uses), so the job
  // poller is awake and the job-finished hook in App.jsx really runs.
  await ctx.app.evaluate(({ BrowserWindow }, paths) => {
    BrowserWindow.getAllWindows()[0].webContents.send("workspace:watched-import", paths);
  }, [path.join(__dirname, "fixtures", "people-images")]);
  await expect.poll(async () => {
    const job = await ctx.window.evaluate(() => window.mediaWorkspace.getImportStatus());
    return job?.jobId !== before?.jobId ? job?.status : null;
  }, { timeout: 60_000 }).toBe("succeeded");
  // Give the job-finished hook a beat to (not) act.
  await ctx.window.waitForTimeout(2000);
  const people = await ctx.window.evaluate(() => window.mediaWorkspace.getPeopleIndexStatus());
  expect(people?.active).toBeFalsy();
  await expect(ctx.window.locator("[data-testid='toast-card'] .text-error")).toHaveCount(0);
  await ctx.window.evaluate(() => window.mediaWorkspace.setPeopleAutoIndexOnImport(false));
});
