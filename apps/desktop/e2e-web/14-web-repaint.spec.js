// The photo drawn from its repaint on the web, where the page asks the provider itself: here
// the spec answers, and nothing leaves the machine. In dev mode, so under StrictMode: what the
// editor holds of a photo's pictures is let go of and held again as it mounts.
const { test, expect } = require("@playwright/test");
const { pickTool } = require("../e2e/helpers/app");
const { repaintPicture } = require("../e2e/helpers/repaint");

const PHOTO = { width: 1800, height: 900 };
const RED = [192, 0, 0];
const BLUE = [20, 40, 120];
const near = (a, b) => !!a && a.slice(0, 3).every((value, i) => Math.abs(value - b[i]) <= 4);

async function dropPhoto(page, name) {
  await page.evaluate(async ({ name, width, height }) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    context.fillStyle = "#c00000";
    context.fillRect(0, 0, width, height);
    const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.95));
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], `${name}.jpg`, { type: "image/jpeg" }));
    const target = document.querySelector('[data-testid="welcome"]').closest("section");
    for (const type of ["dragenter", "dragover", "drop"]) {
      target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }));
    }
  }, { name, ...PHOTO });
}

const FIRST = [{ name: "models/image-first", displayName: "First", supportedGenerationMethods: ["generateContent"] }];

// The AI Repaint page open on a photo, with a provider that lists `models` and answers with
// `picture`, once `held` is over. → the repaints it was asked for: each one's model and settings
async function openRepaint(page, picture, { held = null, models = FIRST } = {}) {
  const asked = [];
  await page.route("https://generativelanguage.googleapis.com/**", async (route) => {
    const request = route.request();
    const isRepaint = request.method() === "POST";
    if (isRepaint) {
      asked.push({ model: /models\/(.+):generateContent$/.exec(request.url())[1], ...request.postDataJSON().generationConfig.imageConfig });
      await held;
    }
    await route.fulfill({
      json: isRepaint
        ? { candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: picture.toString("base64") } }] } }] }
        : { models },
    });
  });
  await page.goto("/web.html");
  await expect(page.getByRole("button", { name: "Browse Sample Library" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+,");
  const settings = page.locator("[data-settings-overlay]");
  await settings.getByRole("navigation").getByRole("button", { name: "AI Repaint" }).click();
  await settings.getByRole("button", { name: "Add provider" }).click();
  await page.getByPlaceholder("Provider name").fill("Web test");
  await page.getByPlaceholder("nb_live_xxx...").fill("test-only");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(settings.getByText("Web test", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");

  await dropPhoto(page, "field");
  await page.locator('img[alt="field"]').first().click();
  await page.keyboard.press("e");
  await pickTool(page, "repaint");
  return asked;
}

const callIn = (page) => (name, ...args) => page.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);

test("a repaint is what the photo is drawn from, in one step, and the photo is there again for an undo and in its list", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const picture = await repaintPicture({ width: 1536, height: 1024, ground: BLUE });
  const call = callIn(page);
  const sidNow = async () => (await call("getDocument")).artboards[0].children.find(({ id }) => id === "photo").source.sid;
  const isSeen = (rgb) => expect.poll(async () => near(await call("sampleDisplayPixel", 0.5, 0.5), rgb)).toBe(true);

  await openRepaint(page, picture);
  await isSeen(RED);
  await page.getByPlaceholder("Enter a one-time prompt...").fill("make it blue");
  await page.getByRole("button", { name: "Generate", exact: true }).click();
  await expect.poll(sidNow, { timeout: 20_000 }).toBe("s2");
  await isSeen(BLUE);
  const { historyIndex, historyLength } = await call("getState");
  expect([historyIndex, historyLength]).toEqual([1, 2]);
  await expect(page.locator(".editor-header-title")).toContainText("1536 × 1024");

  await page.keyboard.press("ControlOrMeta+z");
  expect(await sidNow()).toBe("s1");
  await isSeen(RED);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await isSeen(BLUE);

  // Its versions: the photo itself, then the repaint, once each.
  const rows = page.locator("[data-editor-panel='repaint']").getByTestId("repaint-version");
  await expect(rows).toHaveCount(2);
  await rows.nth(0).click();
  await isSeen(RED);
  await expect(page.locator(".editor-header-title")).toContainText("1800 × 900");
  await rows.nth(1).click();
  await isSeen(BLUE);

  // Opened again it is on the photo itself, and has the repaint from the library.
  await call("closeEditor");
  await page.keyboard.press("e");
  await pickTool(page, "repaint");
  await isSeen(RED);
  await expect(rows).toHaveText(["Original", /^Repaint \w+ \d+, /]);
  await expect(rows.nth(0)).toHaveAttribute("aria-pressed", "true");
  await expect(rows.nth(1)).toHaveAttribute("aria-pressed", "false");
  expect(errors).toEqual([]);
});

test("a repaint that runs on after the editor was closed has a card and a row in Activity, and no Cancel, which nothing here does", async ({ page }) => {
  const { promise: held, resolve: answer } = Promise.withResolvers();
  await openRepaint(page, await repaintPicture({ width: 1536, height: 1024, ground: BLUE }), { held });
  const card = page.getByTestId("job-dock-card");
  await page.getByPlaceholder("Enter a one-time prompt...").fill("make it blue");
  await page.getByRole("button", { name: "Generate", exact: true }).click();
  await expect(page.locator("[data-editor-panel='repaint']").getByRole("button", { name: /^Generating/ })).toBeVisible();
  await callIn(page)("closeEditor");
  await expect(card).toContainText("AI Repaint");
  await expect(card.getByRole("button")).toHaveCount(0);
  await page.getByTitle("Background activity", { exact: true }).click();
  const row = page.getByTestId("activity-job");
  await expect(row).toContainText("AI Repaint");
  await expect(row.getByRole("button")).toHaveCount(0);
  answer();
  await expect(card).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator("[data-gallery-item='true']")).toHaveCount(2);
});

test("the models offered are those of Google's that draw pictures, the newest too, and the resolution goes to the ones that take one", async ({ page }) => {
  const listed = (id, displayName) => ({ name: `models/${id}`, displayName, supportedGenerationMethods: ["generateContent"] });
  const asked = await openRepaint(page, await repaintPicture(), { models: [
    listed("gemini-2.5-flash", "Gemini 2.5 Flash"),
    listed("gemini-2.5-flash-image", "Nano Banana"),
    listed("gemini-nano-banana-2.1", "Nano Banana 2.1"),
    listed("gemini-nano-banana-3", "Nano Banana 3"),
  ] });
  const panel = page.locator("[data-editor-panel='repaint']");
  const model = panel.getByRole("combobox", { name: "Model" });
  await expect(model.locator("option")).toHaveText(["Nano Banana", "Nano Banana 2.1", "Nano Banana 3"]);
  await panel.getByRole("combobox", { name: "Resolution" }).selectOption("2K");
  for (const [index, name] of ["Nano Banana 3", "Nano Banana"].entries()) {
    await model.selectOption(name);
    await page.getByPlaceholder("Enter a one-time prompt...").fill("make it blue");
    await page.getByRole("button", { name: "Generate", exact: true }).click();
    // The photo itself, then a repaint each time.
    await expect(panel.getByTestId("repaint-version")).toHaveCount(index + 2, { timeout: 20_000 });
  }
  expect(asked.map((one) => [one.model, one.imageSize])).toEqual([["gemini-nano-banana-3", "2K"], ["gemini-2.5-flash-image", undefined]]);
});
