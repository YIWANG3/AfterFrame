// Open With sends the whole selection to one app. The native picker names
// an inert app in our throwaway directory. Capture the OS launch arguments
// without opening a real editor or handing it the fixture photos.
const fs = require("node:fs");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");

test.describe("Open with external editor", () => {
  let app, window, userDataDir;

  test.beforeAll(async () => {
    ({ app, window, userDataDir } = await launchApp({ testName: "openwith" }));
    await galleryCards(window).first().waitFor({ timeout: 15_000 });
  });
  test.afterAll(async () => {
    await closeApp(app, userDataDir);
  });

  test("detect-editors IPC returns a list", async () => {
    const editors = await window.evaluate(() => window.mediaWorkspace?.detectEditors?.());
    expect(Array.isArray(editors)).toBe(true);
    for (const e of editors) {
      expect(e.label).toBeTruthy();
      expect(e.appPath).toMatch(process.platform === "win32" ? /\.exe$/i : /\.app$/);
    }
  });

  test("context menu shows 'Open With' submenu listing a detected editor", async () => {
    const editors = await window.evaluate(() => window.mediaWorkspace?.detectEditors?.());
    test.skip(!editors || editors.length === 0, "no known external editor installed on this machine");

    await galleryCards(window).first().click({ button: "right" });
    const openWith = window.getByText("Open With", { exact: true });
    await expect(openWith).toBeVisible();
    // Hover to reveal the nested editor list; the first detected editor appears.
    await openWith.hover();
    await expect(window.getByText(editors[0].label, { exact: true })).toBeVisible();
    await window.keyboard.press("Escape");
  });

  const menu = () => window.getByTestId("gallery-context-menu");
  const settings = () => window.locator("[data-settings-overlay]");
  const button = (root, name) => root.getByRole("button", { name, exact: true });
  const cards = () => galleryCards(window);

  async function openWith(index = 0, count = 1) {
    await cards().nth(index).click({ button: "right" });
    await button(menu(), count === 1 ? "Open With" : `Open ${count} Items With`).hover();
    await expect(button(menu(), "Manage Applications…")).toBeVisible();
  }

  async function manage() {
    await openWith();
    await button(menu(), "Manage Applications…").click();
    await expect(settings().getByText("External editors", { exact: true })).toBeVisible();
  }

  test("a detected app can be removed from the menu, then restored", async () => {
    const [ed] = await window.evaluate(() => window.mediaWorkspace.detectEditors());
    test.skip(!ed, "no supported editor installed");
    await manage();
    await button(settings(), `Remove ${ed.label} from the menu`).click();
    await expect(button(settings(), `Restore ${ed.label}`)).toBeVisible();
    await window.keyboard.press("Escape");
    await window.reload();
    await openWith();
    await expect(button(menu(), ed.label)).toHaveCount(0);
    await button(menu(), "Manage Applications…").click();
    await button(settings(), `Restore ${ed.label}`).click();
    await expect(button(settings(), `Remove ${ed.label} from the menu`)).toBeVisible();
    await window.keyboard.press("Escape");
    await openWith();
    await expect(button(menu(), ed.label)).toBeVisible();
    await window.keyboard.press("Escape");
  });

  test("add an app, open the selected originals in it, and remove it without uninstalling", async () => {
    const win = process.platform === "win32";
    const label = "Photo Lab";
    const editor = path.join(userDataDir, label + (win ? ".exe" : ".app"));
    if (win) fs.writeFileSync(editor, "");
    else fs.mkdirSync(editor);
    await app.evaluate(({ dialog }, picked) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
      globalThis.__editorCalls = [];
      const cp = process.getBuiltinModule("node:child_process");
      const exec = cp.execFile;
      const spawn = cp.spawn;
      cp.execFile = (cmd, args, ...rest) => {
        if (cmd !== "/usr/bin/open" || args[1] !== picked) return exec(cmd, args, ...rest);
        globalThis.__editorCalls.push([cmd, ...args]);
        rest.at(-1)(null);
      };
      cp.spawn = (cmd, args, ...rest) => {
        if (cmd !== picked) return spawn(cmd, args, ...rest);
        globalThis.__editorCalls.push([cmd, ...args]);
        const child = new (process.getBuiltinModule("node:events").EventEmitter)();
        child.unref = () => {};
        setImmediate(() => child.emit("spawn"));
        return child;
      };
    }, editor);
    await manage();
    const add = button(settings(), "Add Application…");
    const remove = button(settings(), `Remove ${label} from the menu`);
    await add.click();
    await expect(remove).toBeVisible();
    await add.click();
    await expect(add).toBeEnabled();
    await expect(remove).toHaveCount(1);
    await window.keyboard.press("Escape");
    await window.reload();
    await expect(cards().first()).toBeVisible({ timeout: 15_000 });
    const paths = await Promise.all([0, 1, 2, 3].map((n) => cards().nth(n).getAttribute("data-image-path")));
    const args = win ? [editor] : ["/usr/bin/open", "-a", editor];
    const calls = () => app.evaluate(() => globalThis.__editorCalls);
    await cards().first().click();
    await cards().nth(2).click({ modifiers: ["Shift"] });
    await openWith(1, 3);
    await button(menu(), label).click();
    await expect.poll(calls).toEqual([[...args, ...paths.slice(0, 3)]]);
    await expect(menu()).toHaveCount(0);

    // Right-click outside the selection targets just the new photo.
    await openWith(3);
    await button(menu(), label).click();
    await expect.poll(calls).toEqual([[...args, ...paths.slice(0, 3)], [...args, paths[3]]]);

    // One unavailable original should not silently turn two into one.
    await app.evaluate((_electron, missing) => {
      const fsMain = process.getBuiltinModule("node:fs");
      const stat = fsMain.promises.stat;
      fsMain.promises.stat = async (file, ...options) => {
        if (file === missing) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
        return stat(file, ...options);
      };
      globalThis.__restoreStat = () => { fsMain.promises.stat = stat; };
    }, paths[1]);
    try {
      await cards().first().click();
      await cards().nth(1).click({ modifiers: ["ControlOrMeta"] });
      await openWith(0, 2);
      await button(menu(), label).click();
      await expect(window.getByText("Sent 1 of 2 selected items")).toBeVisible();
      expect((await calls()).at(-1)).toEqual([...args, paths[0]]);
    } finally {
      await app.evaluate(() => globalThis.__restoreStat());
    }
    await cards().first().click();
    await manage();
    await remove.click();
    await expect(remove).toHaveCount(0);
    await window.keyboard.press("Escape");
    await openWith();
    await expect(button(menu(), label)).toHaveCount(0);
    expect(fs.existsSync(editor)).toBe(true);
    await window.keyboard.press("Escape");
  });
});
