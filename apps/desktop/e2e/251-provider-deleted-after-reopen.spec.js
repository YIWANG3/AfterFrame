// Settings closed and opened again while the AI Annotation tab that was there has
// something still to save. "Delete provider?" stays open over that: the answer is to
// a tab that is gone, and the list on screen, read before it, went on showing the
// provider until Settings was opened once more. What the new tab hears of the old
// one's saves must not show before it has read the settings itself, which waits for
// all of them: what is typed meanwhile would be lost.

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");

let ctx;
const w = () => ctx.window;
const stored = () => w().evaluate(() => window.mediaWorkspace.getAnnotationSettings());
const question = () => w().locator("[data-layer='confirm']");
const pane = () => w().locator("[data-settings-overlay]");
const addProvider = () => pane().getByRole("button", { name: "Add new provider", exact: true });
const name = (text) => pane().getByText(text, { exact: true });
const instructions = () => pane().getByRole("textbox");

async function openTab() {
  await w().keyboard.press("ControlOrMeta+,");
  await pane().getByRole("navigation").getByRole("button", { name: "AI Annotation" }).click();
  await expect(addProvider()).toBeVisible();
}
async function closeSettings() {
  await w().keyboard.press("ControlOrMeta+,");
  await expect(pane()).toHaveCount(0);
}

// From here on a change of the settings waits, each until it is let go.
async function holdSaves() {
  await ctx.app.evaluate(({ ipcMain }) => {
    const channel = "workspace:save-annotation-settings";
    const save = ipcMain._invokeHandlers.get(channel);
    globalThis.held = [];
    globalThis.savesAsked = 0;
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (...args) => {
      globalThis.savesAsked++;
      if (globalThis.held) await new Promise((resolve) => globalThis.held.push(resolve));
      return save(...args);
    });
    globalThis.letAllGo = () => { const waiting = globalThis.held; globalThis.held = null; waiting?.forEach((go) => go()); };
  });
}
const savesAsked = () => ctx.app.evaluate(() => globalThis.savesAsked);

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "provider-deleted-after-reopen" });
  await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
  await w().evaluate(() => window.mediaWorkspace.saveAnnotationSettings({
    providers: [
      { id: "first", name: "First", type: "ollama", model: "vision" },
      { id: "second", name: "Second", type: "ollama", model: "vision" },
    ],
    activeProviderId: "first",
  }));
});

test.afterAll(async () => {
  if (!ctx) return;
  await ctx.app.evaluate(() => globalThis.letAllGo?.()).catch(() => {});
  await closeApp(ctx.app, ctx.userDataDir);
});

test("a provider deleted once Settings was closed and opened again leaves the list at once", async () => {
  await openTab();
  await expect(name("Second")).toBeVisible();
  await pane().getByRole("button", { name: "Delete", exact: true }).first().click();
  await expect(question()).toContainText("First");

  await closeSettings();
  await w().keyboard.press("ControlOrMeta+,"); // on the tab it was on
  await expect(addProvider()).toBeVisible();
  await expect(name("First")).toBeVisible();
  await expect(question()).toContainText("First");

  await question().getByRole("button", { name: "Delete", exact: true }).click();
  await expect.poll(async () => (await stored()).providers.map(({ id }) => id)).toEqual(["second"]);
  await expect(name("First")).toHaveCount(0);
  await expect(name("Second")).toBeVisible();
  // The one that is left is the active one, here too.
  expect((await stored()).activeProviderId).toBe("second");
  await expect(pane().getByRole("radio", { checked: true })).toHaveCount(1);
  await closeSettings();
});

test("a tab opened while an earlier one still saves shows nothing to type in until all of it is saved", async () => {
  await openTab();
  await expect(instructions()).toHaveValue("");
  await holdSaves();
  await instructions().pressSequentially("AB");
  await expect.poll(savesAsked).toBe(1);
  await closeSettings();
  await w().keyboard.press("ControlOrMeta+,");
  await expect(pane().getByText("Loading settings…", { exact: true })).toBeVisible();

  // "A" is saved. Its reply is in once "AB" is asked for, and drawn two frames on.
  await ctx.app.evaluate(() => globalThis.held.shift()());
  await expect.poll(savesAsked).toBe(2);
  await w().evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
  await expect(instructions()).toHaveCount(0);

  await ctx.app.evaluate(() => globalThis.letAllGo());
  await expect(instructions()).toHaveValue("AB");
  // A box that comes with its words has the caret before them, and on a Mac End need not move it.
  await instructions().evaluate((box) => { box.focus(); box.setSelectionRange(box.value.length, box.value.length); });
  await instructions().pressSequentially("C");
  await expect.poll(async () => (await stored()).customInstructions).toBe("ABC");
});
