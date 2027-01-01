// After a new user's first import of their own photos, a card asks which
// analyses to run. Once: not in the sample library, not again once answered,
// and never for someone who updates the app.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards, importThroughToolbar, sizeWindow } = require("./helpers/app");
const { sqlite } = require("./helpers/sqlite");

const samples = path.join(__dirname, "..", "sample-photos");
const button = (page, name) => page.getByRole("button", { name, exact: true });
const reads = ["darwin", "win32"].includes(process.platform);

// `names` of the sample photos in a folder of the user's own.
function photosIn(dir, names) {
  fs.mkdirSync(dir, { recursive: true });
  for (const name of names) fs.copyFileSync(path.join(samples, name), path.join(dir, name));
  return dir;
}

async function createLibrary(app, w, filePath, name = "New Catalog") {
  await app.evaluate(({ dialog }, picked) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: picked });
  }, filePath);
  await button(w, name).click();
  await expect(w.getByTestId("library-switcher")).toContainText(path.basename(filePath, ".afcatalog"), { timeout: 30_000 });
}

// A face model that is there, whatever this computer can run, and the model for
// what pictures show still to download: its steps are written down, and the
// download ends when the test says so.
async function stubModels(app, { people = true, scene = true } = {}) {
  await app.evaluate(({ ipcMain }, can) => {
    const calls = globalThis.modelCalls = [];
    const replace = (channel, run) => {
      const real = ipcMain._invokeHandlers.get(channel);
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, (...args) => run(real, ...args));
    };
    replace("workspace:get-people-settings", async (real, ...args) => ({
      ...(await real(...args)), activeModel: can.people ? { key: "stub", available: true } : null,
    }));
    replace("workspace:analysis-status", async (real, ...args) => {
      const counts = await real(...args);
      return counts && { ...counts, people: can.people ? { ...counts.people, total: counts.text.total } : counts.people };
    });
    replace("workspace:set-people-auto-index", (real, event, on) => { calls.push(["people-auto", on]); });
    replace("workspace:people-index-start", () => {
      calls.push(["people"]);
      if (globalThis.peopleFail) throw new Error("no");
      return { jobId: null };
    });
    let installed = false;
    let progress = null;
    replace("workspace:semantic-status", async (real, ...args) => {
      const info = await real(...args);
      return info && { ...info, available: can.scene, installed, present: installed, progress, files: [["model", 1_540_000_000]] };
    });
    replace("workspace:semantic-action", async (real, event, { action }) => {
      calls.push([action]);
      if (action !== "download") return undefined;
      progress = 0.42;
      const outcome = await new Promise((done) => { globalThis.endDownload = done; });
      progress = null;
      if (outcome === "fail") throw new Error("offline");
      if (outcome === "cancel") return undefined;
      installed = true;
      return { installed: true };
    });
  }, { people, scene });
}
const calls = (app) => app.evaluate(() => globalThis.modelCalls);

test("a first import asks what to analyze, and starts what was chosen, now and after later imports", async ({}, testInfo) => {
  test.setTimeout(240_000);
  let { app, window: w, userDataDir } = await launchApp({ testName: "analysis-offer", noCatalog: true });
  const offer = w.getByTestId("analysis-offer");
  const library = path.join(userDataDir, "My Photos.afcatalog");
  const jobs = (type) => Number(sqlite(path.join(library, "catalog.sqlite3"), `SELECT COUNT(*) FROM jobs WHERE job_type='${type}'`));
  try {
    await stubModels(app);
    await sizeWindow(app, w, [1280, 800]);
    await createLibrary(app, w, library);
    await expect(offer).toHaveCount(0);
    await importThroughToolbar(app, w, [photosIn(path.join(userDataDir, "trip"), ["sample-01.jpg", "sample-02.jpg", "sample-03.jpg"])]);
    await expect(offer).toBeVisible({ timeout: 60_000 });
    await expect(offer).toContainText("no photos are uploaded");

    // What needs a download first is off, and says how large it is.
    const row = (name) => offer.getByRole("switch", { name });
    const people = await w.evaluate(() => window.mediaWorkspace.capabilities?.people !== false);
    await expect(row("Recognize people")).toHaveCount(people ? 1 : 0);
    if (people) await expect(row("Recognize people")).toBeChecked();
    await expect(row("Read text in photos")).toHaveCount(reads ? 1 : 0);
    if (reads) await expect(row("Read text in photos")).toBeChecked();
    await expect(row("Recognize what’s in the picture")).not.toBeChecked();
    await expect(offer).toContainText("1.54 GB");

    // The running jobs and toasts stand clear of its buttons.
    const clear = () => w.evaluate(() => {
      const card = document.querySelector('[data-testid="analysis-offer"]').getBoundingClientRect();
      const corner = document.querySelector('[data-testid="corner-cards"]').getBoundingClientRect();
      return !corner.height || corner.bottom <= card.top || corner.left >= card.right;
    });
    await expect.poll(clear).toBe(true);
    // All of it is in the smallest window, also at the largest interface scale.
    for (const scale of [1, 1.25]) {
      await w.evaluate((value) => window.mediaWorkspace.setUiScale(value), scale);
      await sizeWindow(app, w, [1024, 684]);
      await expect(button(offer, "Start")).toBeInViewport({ ratio: 1 });
      await expect(offer.getByRole("heading")).toBeInViewport({ ratio: 1 });
      expect(await offer.evaluate((el) => el.scrollHeight - el.clientHeight), `at ${scale}`).toBeLessThanOrEqual(0);
      const win = await app.browserWindow(w);
      const picture = await win.evaluate(async (bw) => (await bw.webContents.capturePage()).toPNG().toString("base64"));
      await testInfo.attach(`card at ${scale}`, { body: Buffer.from(picture, "base64"), contentType: "image/png" });
    }
    await w.evaluate(() => window.mediaWorkspace.setUiScale(1));
    await sizeWindow(app, w, [1280, 800]);

    // The AI account is set up in Settings, and the card is still there after.
    await button(offer, "Set Up Account…").click();
    await expect(w.locator("[data-settings-overlay]")).toBeVisible();
    await w.keyboard.press("Escape");
    await expect(w.locator("[data-settings-overlay]")).toHaveCount(0);
    await expect(offer).toBeVisible();

    // Nothing chosen, nothing to start.
    for (const each of await offer.getByRole("switch").all()) {
      if (await each.isChecked()) await each.click();
    }
    await expect(button(offer, "Start")).toBeDisabled();
    // Nor after a look at another page.
    await button(w, "Tags").click();
    await expect(offer).toHaveCount(0);
    await w.getByRole("button", { name: /^All Assets/ }).click();
    await expect(offer).toBeVisible();
    await expect(button(offer, "Start")).toBeDisabled();

    // A start that fails is said on the card, and can be tried again.
    if (people) {
      await row("Recognize people").click();
      await app.evaluate(() => { globalThis.peopleFail = true; });
      await button(offer, "Start").click();
      await expect(offer.getByRole("alert")).toContainText("Couldn’t start the analysis");
      // Nothing that didn't start is on for later imports.
      expect(await calls(app)).not.toContainEqual(["people-auto", true]);
      await app.evaluate(() => { globalThis.peopleFail = false; });
    }
    if (reads) await row("Read text in photos").click();
    await row("Recognize what’s in the picture").click();
    await button(offer, "Download Model and Start").click();
    await expect(offer).toHaveCount(0);

    // The download goes on without the card, and says so.
    const toast = w.getByTestId("toast-card").filter({ hasText: "recognition model" });
    await expect(toast).toContainText("42%", { timeout: 10_000 });
    // The analysis follows by itself (ipc/semantic.test.js).
    expect((await calls(app)).slice(-2)).toEqual([["auto-later"], ["download"]]);
    if (reads) await expect.poll(() => jobs("local_ocr"), { timeout: 30_000 }).toBe(1);
    await app.evaluate(() => globalThis.endDownload("done"));
    await expect(toast).toHaveCount(0);
    if (people) expect(await calls(app)).toEqual(expect.arrayContaining([["people-auto", true], ["people"]]));
    if (reads) {
      expect((await w.evaluate(() => window.mediaWorkspace.getAnalysisStatus())).text.auto).toBe(true);
      await expect.poll(async () => (await w.evaluate(() => window.mediaWorkspace.getAnalysisStatus())).text.done, { timeout: 60_000 }).toBe(3);
    }

    // Later photos: no card, and the text in them is read by itself.
    await importThroughToolbar(app, w, [photosIn(path.join(userDataDir, "later"), ["sample-04.jpg"])]);
    await expect(galleryCards(w)).toHaveCount(4, { timeout: 60_000 });
    if (reads) await expect.poll(() => jobs("local_ocr"), { timeout: 60_000 }).toBe(2);
    await expect(offer).toHaveCount(0);
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("the sample library has no such card; put off, it does not come back", async () => {
  test.setTimeout(240_000);
  let { app, window: w, userDataDir } = await launchApp({ testName: "analysis-offer-later", noCatalog: true });
  const offer = () => w.getByTestId("analysis-offer");
  try {
    await stubModels(app, { people: false, scene: false });
    await button(w, "Browse Sample Library").click();
    await button(w, "Skip tour").click({ timeout: 120_000 });
    await expect(button(w, "Create My Library")).toBeVisible();
    await expect(offer()).toHaveCount(0);

    const library = path.join(userDataDir, "My Photos.afcatalog");
    await createLibrary(app, w, library, "Create My Library");
    await importThroughToolbar(app, w, [photosIn(path.join(userDataDir, "trip"), ["sample-01.jpg", "sample-02.jpg"])]);
    await expect(offer()).toBeVisible({ timeout: 60_000 });
    // Only what this computer can do.
    await expect(offer().getByRole("switch", { name: "Recognize people" })).toHaveCount(0);
    await expect(offer().getByRole("switch", { name: "Recognize what’s in the picture" })).toHaveCount(0);

    // Unanswered, it is still there after a restart.
    await closeApp(app);
    ({ app, window: w } = await launchApp({ withCatalog: false, reuseUserDataDir: userDataDir }));
    await expect(offer()).toBeVisible({ timeout: 30_000 });
    // Not while the library has no photos to analyze.
    for (const left of [1, 0]) {
      await galleryCards(w).first().click();
      await w.keyboard.press("Delete");
      await button(w, "Remove").click();
      await expect(galleryCards(w)).toHaveCount(left);
    }
    await expect(offer()).toHaveCount(0);
    await importThroughToolbar(app, w, [photosIn(path.join(userDataDir, "again"), ["sample-03.jpg"])]);
    await expect(offer()).toBeVisible({ timeout: 60_000 });
    await button(offer(), "Not Now").click();
    await expect(offer()).toHaveCount(0);
    await importThroughToolbar(app, w, [photosIn(path.join(userDataDir, "later"), ["sample-04.jpg"])]);
    await expect(galleryCards(w)).toHaveCount(2, { timeout: 60_000 });
    await expect(offer()).toHaveCount(0);
    expect(sqlite(path.join(library, "catalog.sqlite3"), "SELECT COUNT(*) FROM jobs WHERE job_type='local_ocr'")).toBe("0");
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("a download that is cut off says where it goes on", async () => {
  test.slow();
  const { app, window: w, userDataDir } = await launchApp({ testName: "analysis-offer-offline", noCatalog: true });
  const offer = w.getByTestId("analysis-offer");
  try {
    await stubModels(app, { people: false });
    await createLibrary(app, w, path.join(userDataDir, "My Photos.afcatalog"));
    await importThroughToolbar(app, w, [photosIn(path.join(userDataDir, "trip"), ["sample-01.jpg"])]);
    await expect(offer).toBeVisible({ timeout: 60_000 });
    if (reads) await offer.getByRole("switch", { name: "Read text in photos" }).click();
    await offer.getByRole("switch", { name: "Recognize what’s in the picture" }).click();
    await button(offer, "Download Model and Start").click();
    await expect.poll(() => calls(app)).toContainEqual(["download"]);
    await app.evaluate(() => globalThis.endDownload("fail"));
    const toast = w.getByTestId("toast-card").filter({ hasText: "didn’t finish downloading" });
    await button(toast, "Show Progress").click();
    await expect(w.getByTestId("semantic-model")).toBeVisible();
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("someone who updates the app sees neither setup nor the card", async () => {
  test.slow();
  // An installation from before there was a card: app settings, and no preference for it.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-offer-upgrade-"));
  fs.mkdirSync(path.join(dir, "afterframe"));
  fs.writeFileSync(path.join(dir, "afterframe", "settings.json"), JSON.stringify({ locale: "en" }));
  const { app, window: w } = await launchApp({ noCatalog: true, reuseUserDataDir: dir });
  try {
    await expect(w.getByRole("heading", { name: "No catalog open yet." })).toBeVisible();
    await expect(w.locator(".first-run")).toHaveCount(0);
    await createLibrary(app, w, path.join(dir, "My Photos.afcatalog"));
    await importThroughToolbar(app, w, [photosIn(path.join(dir, "trip"), ["sample-01.jpg", "sample-02.jpg"])]);
    await expect(galleryCards(w)).toHaveCount(2, { timeout: 60_000 });
    // The import is over and the library was read again, which is when it would come.
    await expect.poll(() => w.evaluate(() => window.mediaWorkspace.getImportStatus()), { timeout: 30_000 }).toMatchObject({ status: "succeeded" });
    await expect(w.getByTestId("job-dock-card")).toHaveCount(0, { timeout: 60_000 });
    await expect(w.getByTestId("analysis-offer")).toHaveCount(0);
  } finally {
    await closeApp(app, dir);
  }
});
