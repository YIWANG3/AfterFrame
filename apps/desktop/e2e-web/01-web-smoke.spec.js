// Web-build smoke: the shared App on the browser bridge, end to end.
// Each test gets a fresh browser context (empty IndexedDB) from Playwright.
const fs = require("node:fs");
const { test, expect } = require("@playwright/test");
const { insertText, pickTool } = require("../e2e/helpers/app");

const FIXTURE = "/e2e/fixtures/real-images/IMG_0695-Enhanced-NR-3.jpg"; // Canon EOS 6D EXIF
const FIXTURE2 = "/e2e/fixtures/real-images/0Y1A6707-9.jpg";

// Drop files onto the gallery through the app's real drag-import path.
// Fetches from the dev server (which serves the repo fixtures) and dispatches
// a DataTransfer drop — same event flow as a user dragging files in.
async function dropFiles(page, urls, { names } = {}) {
  await page.evaluate(async ({ urls, names }) => {
    const dt = new DataTransfer();
    for (let i = 0; i < urls.length; i++) {
      const res = await fetch(urls[i]);
      if (!res.ok) throw new Error(`fixture fetch failed: ${urls[i]}`);
      const blob = await res.blob();
      const name = (names && names[i]) || urls[i].split("/").pop();
      const type = name.endsWith(".mp4") ? "video/mp4" : name.endsWith(".mp3") ? "audio/mpeg" : "image/jpeg";
      dt.items.add(new File([blob], name, { type }));
    }
    const empty = Array.from(document.querySelectorAll("div")).find((d) => d.textContent === "No assets in this view");
    const target = empty?.parentElement || document.querySelector("img")?.closest("button")?.parentElement || document.querySelector('[data-testid="welcome"]')?.closest("section");
    if (!target) throw new Error("no gallery drop target");
    for (const type of ["dragenter", "dragover", "drop"]) {
      target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
    }
  }, { urls, names });
}

function card(page, stem) {
  return page.locator(`img[alt="${stem}"]`).first();
}

test.beforeEach(async ({ page }) => {
  await page.goto("/web.html");
  await expect(page.getByRole("button", { name: "Browse Sample Library" })).toBeVisible();
});

test("boots into a browser welcome page with locked desktop entries", async ({ page }) => {
  await expect(page.getByRole("button", { name: "New Catalog", exact: true })).toHaveCount(0);
  // Locked sidebar entries render but are inert (tooltip carries the hint).
  const stickers = page.getByRole("button", { name: /Stickers/ });
  await expect(stickers).toHaveAttribute("title", /desktop app/);
  // The one conversion surface.
  await expect(page.getByRole("button", { name: /Try the desktop app/ })).toBeVisible();
});

// The hint under the title once wrapped to a second line in a row of a fixed
// height, and the title was squeezed to its top few pixels.
for (const [lang, title] of [["en", "Browser Library"], ["zh-CN", "浏览器图库"]]) {
  test(`the sidebar's title and hint are whole on the welcome page (${lang})`, async ({ page }) => {
    const head = page.locator(".sidebar-head");
    // Each line's own height, and how much of its text lies outside it.
    const lines = () => head.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return [...el.children].map((line) => {
        const range = document.createRange();
        range.selectNodeContents(line);
        const own = line.getBoundingClientRect();
        return {
          rows: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size,
          cut: line.scrollHeight - Math.ceil(own.height) > 1 || line.scrollWidth > Math.ceil(own.width),
          outside: own.top < box.top - 1 || own.bottom > box.bottom + 1,
        };
      });
    });
    const whole = { cut: false, outside: false };

    await page.goto(`/web.html?lang=${lang}`);
    await expect(head).toContainText(title);
    // At the width it opens with, one line each.
    await expect.poll(lines).toEqual([{ ...whole, rows: 1 }, { ...whole, rows: 1 }]);

    // At the narrowest it can be dragged to, the hint may wrap: the row grows.
    const handle = page.locator(".sidebar-resize");
    const from = await handle.boundingBox();
    await page.mouse.move(from.x + from.width / 2, 400);
    await page.mouse.down();
    await page.mouse.move(100, 400, { steps: 8 });
    await page.mouse.up();
    await expect(handle).toHaveAttribute("data-value", "200");
    await expect.poll(lines).toEqual([expect.objectContaining({ ...whole, rows: 1 }), expect.objectContaining(whole)]);
  });
}

test("the lightbox returns to the card at the browser's CSS zoom", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(() => localStorage.setItem("afterframe.uiScale", "1.25"));
  await page.reload();
  await expect(page.getByRole("button", { name: "Browse Sample Library" })).toBeVisible();
  await expect(page.locator("html")).toHaveCSS("zoom", "1.25");
  await dropFiles(page, [FIXTURE]);
  const first = page.locator("[data-gallery-item]").first();
  await expect(first.locator("img").first()).toBeVisible({ timeout: 15_000 });
  await first.dblclick();
  await expect(page.locator('[data-lightbox-layer="preview"]')).toBeVisible();
  const delta = await page.locator("[data-lightbox-photo]").evaluate(async (stack) => {
    await Promise.allSettled(stack.getAnimations().map((a) => a.finished));
    const target = document.querySelector("[data-gallery-item]").firstElementChild.getBoundingClientRect();
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    const [move] = stack.getAnimations();
    move.currentTime = move.effect.getTiming().duration;
    const photo = stack.querySelector("img").getBoundingClientRect();
    return Math.hypot(photo.x + photo.width / 2 - target.x - target.width / 2,
      photo.y + photo.height / 2 - target.y - target.height / 2);
  });
  expect(delta).toBeLessThan(1);
  await expect(page.locator("[data-lightbox-photo]")).toHaveCount(0);
});

test("imports via drag-drop and reads EXIF into the Inspector", async ({ page }) => {
  await dropFiles(page, [FIXTURE]);
  const c = card(page, "IMG_0695-Enhanced-NR-3");
  await expect(c).toBeVisible({ timeout: 15_000 });
  await c.click();
  await expect(page.getByText("Canon EOS 6D")).toBeVisible();
  await expect(page.getByText("EF24-105mm f/4L IS USM")).toBeVisible();
  await expect(page.getByText("ISO 3200")).toBeVisible();
});

test("the Inspector checks AI gear against EXIF but keeps a camera in the picture", async ({ page }) => {
  let requests = 0;
  await page.route("https://annotation.invalid/v1/chat/completions", (route) => {
    requests++;
    const content = JSON.stringify({ caption: "Evening", tags: { gear: ["sonyalpha", "A7R4", "EOS 6D"], subject: ["Nikon Z8"] } });
    return route.fulfill({ json: { choices: [{ message: { content } }] } });
  });
  await page.evaluate(() => {
    localStorage.setItem("afterframe.annotationSettings", JSON.stringify({
      providers: [{ id: "gear", type: "openai_compatible", name: "Mock", baseUrl: "https://annotation.invalid/v1", model: "test" }],
      activeProviderId: "gear",
    }));
    window.dispatchEvent(new CustomEvent("annotation-settings:changed"));
  });
  await dropFiles(page, [FIXTURE]);
  await card(page, "IMG_0695-Enhanced-NR-3").click();
  await expect(page.getByText("Canon EOS 6D")).toBeVisible();
  await page.getByRole("button", { name: "Annotate with AI", exact: true }).first().click();
  // Nothing is sent before the user has seen who gets the preview.
  const consent = page.getByTestId("annotation-consent");
  await expect(consent).toContainText("annotation.invalid");
  expect(requests).toBe(0);
  await consent.getByRole("button", { name: "Annotate", exact: true }).click();
  const tags = page.getByTestId("inspector-tags");
  await expect(tags.locator("[data-tag-group='subject'] [data-tag='Nikon Z8']")).toBeVisible();
  await expect(tags.locator("[data-tag-group='gear'] [data-tag='EOS 6D']")).toBeVisible();
  await expect(tags).toHaveAttribute("data-count", "2");
  expect(requests).toBe(1);
});

test("Claude is asked to think little about a photo, and has room for it", async ({ page }) => {
  let asked;
  await page.route("https://api.anthropic.com/v1/messages", (route) => {
    asked = route.request().postDataJSON();
    const text = JSON.stringify({ caption: "Evening", tags: { subject: ["garden"] } });
    return route.fulfill({ json: { content: [{ type: "thinking", thinking: "" }, { type: "text", text }] } });
  });
  await page.evaluate(() => {
    localStorage.setItem("afterframe.annotationSettings", JSON.stringify({
      providers: [{ id: "claude", type: "anthropic", name: "Claude", baseUrl: "", model: "claude-sonnet-4-5" }], // as an older version saved it
      activeProviderId: "claude",
    }));
    localStorage.setItem("afterframe.aiTokens", JSON.stringify({ "annotation:claude": { token: "test-key" } }));
    window.dispatchEvent(new CustomEvent("annotation-settings:changed"));
  });
  await dropFiles(page, [FIXTURE]);
  await card(page, "IMG_0695-Enhanced-NR-3").click();
  await page.getByRole("button", { name: "Annotate with AI", exact: true }).first().click();
  await page.getByTestId("annotation-consent").getByRole("button", { name: "Annotate", exact: true }).click();
  await expect(page.getByTestId("inspector-tags").locator("[data-tag='garden']")).toBeVisible();
  expect(asked).toMatchObject({ model: "claude-sonnet-5-6", max_tokens: 8192, output_config: { effort: "low" } });
});

test("search combines EXIF and filename, keeps phrases together and recovers from no matches", async ({ page }) => {
  const names = ["DSC_0012 Blue Moon.jpg", "DSC00012 Blue Full Moon.jpg"];
  await dropFiles(page, [FIXTURE, FIXTURE2], { names });
  const [first, second] = names.map((name) => card(page, name.slice(0, -4)));
  await expect(first).toBeVisible({ timeout: 15_000 });
  await expect(second).toBeVisible();
  const input = page.locator("[data-toolbar-search]");
  await input.fill('DSC_0012 "blue moon" 6D');
  await expect(second).toBeHidden();
  await expect(first).toBeVisible();
  await input.fill('DSC00012 "blue moon"');
  const empty = page.getByTestId("gallery-empty-search");
  await expect(empty).toContainText("All Assets");
  await expect(empty.getByRole("button", { name: "Search All Assets" })).toHaveCount(0);
  await empty.getByRole("button", { name: "Clear search" }).click();
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
});

test("Quick Jump on the web omits desktop destinations and can open shortcut settings", async ({ page }) => {
  await dropFiles(page, [FIXTURE]);
  await expect(card(page, "IMG_0695-Enhanced-NR-3")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Quick Jump", exact: true })).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+k");
  const dialog = page.getByTestId("quick-jump");
  await expect(dialog.getByRole("listbox")).toHaveAttribute("aria-busy", "false");
  await expect(dialog.getByRole("option").filter({ hasText: /People & Pets|Statistics|Integrations|Stickers/ })).toHaveCount(0);
  await dialog.getByRole("combobox").fill("shortcuts");
  // Browser shortcuts must not move focus to the address bar on a repeat.
  await page.evaluate(() => window.addEventListener("keydown", function onKey(event) {
    if (event.code !== "KeyK") return;
    window.removeEventListener("keydown", onKey, true);
    window.jumpKeyEvent = event;
  }, true));
  await page.keyboard.press("ControlOrMeta+k");
  expect(await page.evaluate(() => window.jumpKeyEvent.defaultPrevented)).toBe(true);
  await expect(dialog.getByRole("combobox")).toBeFocused();
  await expect(dialog.getByRole("combobox")).toHaveValue("shortcuts");
  await dialog.getByRole("combobox").press("Enter");
  await expect(page.getByTestId("shortcuts-settings")).toBeVisible();
});

test("a second drop while the first photo decodes imports both photos", async ({ page }) => {
  await page.evaluate(() => {
    const decode = window.createImageBitmap;
    window.createImageBitmap = async (...args) => {
      window.createImageBitmap = decode;
      await new Promise((resolve) => { window.releaseFirstPhoto = resolve; });
      return decode(...args);
    };
  });
  await dropFiles(page, [FIXTURE]);
  await page.waitForFunction(() => Boolean(window.releaseFirstPhoto));
  await dropFiles(page, [FIXTURE2]);
  await page.evaluate(() => window.releaseFirstPhoto());
  await expect(card(page, "IMG_0695-Enhanced-NR-3")).toBeVisible({ timeout: 15_000 });
  await expect(card(page, "0Y1A6707-9")).toBeVisible({ timeout: 15_000 });
});

test("imported photos stay session-only and reset on reload", async ({ page }) => {
  await dropFiles(page, [FIXTURE]);
  await expect(card(page, "IMG_0695-Enhanced-NR-3")).toBeVisible({ timeout: 15_000 });
  expect(await page.evaluate(() => indexedDB.databases())).toEqual([]);
  await page.reload();
  await expect(page.getByRole("button", { name: "Browse Sample Library" })).toBeVisible();
  await expect(card(page, "IMG_0695-Enhanced-NR-3")).toHaveCount(0);
});

// There is no Trash in a browser: the desktop's ⇧⌫ is not a key here.
test("the Move to Trash shortcut does nothing and is not listed", async ({ page }) => {
  await dropFiles(page, [FIXTURE]);
  const c = card(page, "IMG_0695-Enhanced-NR-3");
  await expect(c).toBeVisible({ timeout: 15_000 });
  await c.click();
  await page.keyboard.press("Shift+Backspace");
  // Space would not open the lightbox under a question.
  await page.keyboard.press("Space");
  await expect(page.locator("[data-layer='lightbox']")).toBeVisible();
  await page.keyboard.press("Shift+Delete");
  await page.keyboard.press("Space");
  await expect(page.locator("[data-layer='lightbox']")).toHaveCount(0);

  await page.keyboard.press("ControlOrMeta+Slash");
  await expect(page.locator("[data-shortcut-row='photo.delete']")).toBeVisible();
  await expect(page.locator("[data-shortcut-row='photo.trash']")).toHaveCount(0);
});

test("editor opens, applies a text preset, saves as a browser download", async ({ page }) => {
  await dropFiles(page, [FIXTURE]);
  const c = card(page, "IMG_0695-Enhanced-NR-3");
  await expect(c).toBeVisible({ timeout: 15_000 });
  await c.click();
  await page.keyboard.press("e");
  await expect(page.getByTestId("insert-text")).toBeVisible();
  // Stickers and handwriting stay locked on the web bridge, and so do scene depth and what cuts
  // a sticker out of the photo; the LUTs are not there. AI repaint is BYOK-unlocked.
  const DESKTOP_ONLY = "This feature is available in the AfterFrame desktop app";
  await expect(page.getByTestId("insert-sticker")).toHaveAttribute("title", `Sticker · ${DESKTOP_ONLY}`);
  await expect(page.getByTestId("insert-sticker")).toHaveAttribute("aria-disabled", "true");
  const rail = page.locator("[data-photo-rail]").getByRole("button");
  await expect(rail).toHaveText(["Crop", "Frame", "Cut Out", "Repaint", "Split"]);
  const cutOut = page.getByTestId("tool-cutout");
  await expect(cutOut).toHaveAttribute("title", `Cut Out Subject · ${DESKTOP_ONLY}`);
  await expect(cutOut).toHaveAttribute("aria-disabled", "true");
  for (const key of ["crop", "frame", "repaint", "split"]) await expect(page.getByTestId(`tool-${key}`)).not.toHaveAttribute("aria-disabled", "true");
  await insertText(page);
  const textPanel = page.locator("[data-editor-panel='layer']");
  const handwriting = textPanel.getByRole("button", { name: /^AI handwriting/ });
  await expect(handwriting).toContainText("Unavailable");
  await expect(handwriting).toHaveAttribute("title", DESKTOP_ONLY);
  await expect(handwriting).toHaveAttribute("aria-disabled", "true");
  const depth = textPanel.locator('[data-editor-section="Scene Depth"]').getByTestId("depth-make");
  await expect(depth).toHaveAttribute("title", DESKTOP_ONLY);
  await expect(depth).toHaveAttribute("aria-disabled", "true");
  await page.locator('[data-text-preset="Dune"]').click();
  await expect.poll(() => page.evaluate(() => window.__afterframeTest.getState().leaves.map(({ preset }) => preset))).toEqual(["Dune"]);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  expect((await download).suggestedFilename()).toMatch(/IMG_0695.*\.(jpg|jpeg|png)$/i);
});

test("two selected photos open the collage and export a download", async ({ page }) => {
  await dropFiles(page, [FIXTURE, FIXTURE2]);
  await expect(card(page, "0Y1A6707-9")).toBeVisible({ timeout: 20_000 });
  await card(page, "IMG_0695-Enhanced-NR-3").click();
  await card(page, "0Y1A6707-9").click({ modifiers: ["Meta"] });
  await card(page, "0Y1A6707-9").click({ button: "right" });
  await page.getByText("Collage", { exact: true }).click();
  await expect(page.getByText("COLLAGE", { exact: false }).first()).toBeVisible();
  // Both source images listed by their real filenames.
  await expect(page.getByTestId("collage-image-list").getByText("IMG_0695-Enhanced-NR-3.jpg")).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  expect((await download).suggestedFilename()).toMatch(/collage.*\.jpg$/i);
  // The collage renders a lossless PNG; the bridge encodes the JPEG the name
  // promises (sharp does it on desktop).
  const bytes = fs.readFileSync(await (await download).path());
  expect([...bytes.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
});

// The browser imports images only; the toast counts every file it skipped.
test("videos and audio are rejected with a toast instead of silently dropped", async ({ page }) => {
  await dropFiles(page, [FIXTURE, FIXTURE], { names: ["clip.mp4", "track.mp3"] });
  await expect(page.getByText("2 file(s) skipped: video, audio and RAW require the desktop app")).toBeVisible();
  await expect(page.getByRole("button", { name: "Browse Sample Library" })).toBeVisible();
});


test("sample library uses hosted previews without database storage", async ({ page }) => {
  await page.getByRole("button", { name: "Browse Sample Library" }).click();
  await expect(card(page, "_81A1372")).toBeVisible({ timeout: 60000 });
  await expect(page.getByRole("button", { name: "New Catalog", exact: true })).toHaveCount(0);
  await expect.poll(() => card(page, "_81A1372").evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  expect(await card(page, "_81A1372").getAttribute("src")).toMatch(/^http/);
  expect(await page.evaluate(() => indexedDB.databases())).toEqual([]);
  await page.reload();
  await expect(page.getByRole("button", { name: "Browse Sample Library" })).toBeVisible();
  await page.getByRole("button", { name: "Browse Sample Library" }).click();
  await expect(card(page, "_81A1372")).toBeVisible();
});


test("oversized import batches are rejected before any image is added", async ({ page }) => {
  await dropFiles(page, Array(31).fill(FIXTURE));
  await expect(page.getByText(/up to 30 imported photos/)).toBeVisible();
  await expect(card(page, "IMG_0695-Enhanced-NR-3")).toHaveCount(0);
  expect(await page.evaluate(() => indexedDB.databases())).toEqual([]);
});


test("byte limit rejects a batch without decoding originals", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const file = new File(["test"], "large.jpg", { type: "image/jpeg" });
    Object.defineProperty(file, "size", { value: 201 * 1024 * 1024 });
    const key = window.mediaWorkspace.getPathForFile(file);
    try { await window.mediaWorkspace.startImport({ imageDirs: [key] }); }
    catch (error) { return error.message; }
  });
  expect(result).toContain("200 MB");
  expect(await page.evaluate(() => indexedDB.databases())).toEqual([]);
});


test("ignores macOS metadata companions during browser import", async ({ page }) => {
  await dropFiles(page, [FIXTURE, FIXTURE], { names: ["portrait.jpg", "._portrait.jpg"] });
  await expect(card(page, "portrait")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[data-gallery-item="true"]')).toHaveCount(1);
  await expect(card(page, "._portrait")).toHaveCount(0);
});

test("a repaint provider and its model persist without contacting it in a regular edit", async ({ page }) => {
  let requests = 0;
  await page.route("https://generativelanguage.googleapis.com/**", (route) => {
    requests++;
    return route.fulfill({ json: { models: [
      { name: "models/image-first", displayName: "First", supportedGenerationMethods: ["generateContent"] },
      { name: "models/image-second", displayName: "Second", supportedGenerationMethods: ["generateContent"] },
    ] } });
  });

  await page.keyboard.press("ControlOrMeta+,");
  const settings = page.locator("[data-settings-overlay]");
  await settings.getByRole("navigation").getByRole("button", { name: "AI Repaint" }).click();
  await settings.getByRole("button", { name: "Add provider" }).click();
  await page.getByPlaceholder("Provider name").fill("Web test");
  await page.getByPlaceholder("nb_live_xxx...").fill("test-only");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(settings.getByText("Web test", { exact: true })).toBeVisible();
  await expect(settings.getByRole("combobox")).toHaveValue("image-first");
  expect(requests).toBe(1); // asked for its models once it is added
  await page.keyboard.press("Escape");

  await dropFiles(page, [FIXTURE]);
  await card(page, "IMG_0695-Enhanced-NR-3").click();
  await page.keyboard.press("e");
  await expect(page.getByTestId("insert-text")).toBeVisible();
  expect(requests).toBe(1);
  await pickTool(page, "repaint");
  const model = page.locator('[data-editor-panel="repaint"]').getByRole("combobox").nth(1);
  await expect(model).toHaveValue("image-first");
  await model.selectOption("image-second");
  await expect(model).toHaveValue("image-second");
  await expect.poll(() => requests).toBe(2);

  await page.reload();
  await expect(page.getByRole("button", { name: "Browse Sample Library" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+,");
  await settings.getByRole("navigation").getByRole("button", { name: "AI Repaint" }).click();
  await expect(settings.getByText("Web test", { exact: true })).toBeVisible();
  await expect(settings.getByRole("combobox")).toHaveValue("image-second");
  expect(requests).toBe(2);
});
