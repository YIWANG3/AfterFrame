// Settings → AI Annotation saves each change as it is made. Settings can be
// closed and opened again before the settings file is written: the tab then
// shows the change, not what the file held before it.
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");

let ctx, page, pane, advanced, instructions;

async function openTab() {
  await page.keyboard.press("ControlOrMeta+,");
  await pane.getByRole("navigation").getByRole("button", { name: "AI Annotation" }).click();
}

// A slow disk: the settings file is written beside itself and renamed into
// place, and from here on that rename waits for finishWriting().
async function holdWriting() {
  await ctx.app.evaluate(({ app }) => {
    const io = process.getBuiltinModule("node:fs").promises;
    const path = process.getBuiltinModule("node:path");
    const file = path.join(app.getPath("userData"), "afterframe", "settings.json");
    const rename = io.rename;
    const released = new Promise((resolve) => {
      globalThis.finishWriting = () => { io.rename = rename; resolve(); };
    });
    io.rename = async (from, to) => {
      if (to === file) {
        globalThis.writing = true;
        await released;
      }
      return rename(from, to);
    };
  });
}

// Close Settings and open the tab again with the write still under way, then
// let it finish. The renderer's calls arrive in order, so once the last one
// here is answered, whatever the tab asked for as it opened has arrived too.
async function reopenWhileWriting() {
  await expect.poll(() => ctx.app.evaluate(() => globalThis.writing === true)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(pane).toHaveCount(0);
  await openTab();
  await page.evaluate(() => window.mediaWorkspace.getUiScale());
  await ctx.app.evaluate(() => globalThis.finishWriting());
  await expect(advanced).toBeVisible();
}

test.beforeEach(async () => {
  ctx = await launchApp({ testName: "annotation-settings-reopened" });
  page = ctx.window;
  pane = page.locator("[data-settings-overlay]");
  advanced = pane.getByText("Advanced annotation settings", { exact: true });
  instructions = pane.getByRole("textbox");
  await expect(galleryCards(page).first()).toBeVisible({ timeout: 15_000 });
  await openTab();
  await expect(advanced).toBeVisible();
  await holdWriting();
});
test.afterEach(async () => {
  if (!ctx) return;
  await ctx.app.evaluate(() => globalThis.finishWriting?.()).catch(() => {});
  await closeApp(ctx.app, ctx.userDataDir);
});

test("a number changed just before Settings closes is there when it opens again", async () => {
  const requests = pane.getByRole("spinbutton", { name: "Concurrent requests" });
  await advanced.click();
  await expect(requests).toHaveValue("3");
  await requests.fill("5");
  await reopenWhileWriting();
  await advanced.click();
  await expect(requests).toHaveValue("5");
});

test("text typed faster than it is written is there in full when Settings opens again", async () => {
  await expect(instructions).toHaveValue("");
  await instructions.pressSequentially("Name the birds");
  await reopenWhileWriting();
  await expect(instructions).toHaveValue("Name the birds");
});
