// The Missing view's Remove counts and removes only what is missing now.
// The view shows the photos the last check of the disk found missing
// (#545): a folder renamed and renamed back leaves its photos there, flagged,
// until the next check. Remove went by those flags, so its confirm counted
// photos whose files were back, and confirming dropped their records,
// ratings, tags and collection places for good. Now it checks the photos it
// is about to remove first: one whose file is back leaves the view and is
// left out, and when all of them are back there is nothing to confirm. It
// checks once more when it is answered: a drive may be back by then.
// (While the view's own check runs, the bar's actions wait: 158.)

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, byImagePath, importAndWait, importThroughToolbar, galleryCards, showFacet } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");

test.describe("the Missing view's Remove", () => {
  test.describe.configure({ mode: "serial" });
  let ctx;
  let root;
  let shoot;
  const files = {};
  const ids = {};

  const w = () => ctx.window;
  const cardById = (id) => w().locator(`[data-gallery-item='true'][data-asset-id='${id}']`);
  const bar = () => w().getByTestId("missing-files-bar");
  const checking = () => w().getByTestId("missing-files-checking");
  const missingChip = () => w().locator("[data-filter-bar]").getByRole("button", { name: "Missing files", exact: true });
  const rowById = (id) => w().evaluate((assetId) => window.mediaWorkspace.browseImages({ status: "all", limit: 1000 })
    .then((rows) => rows.find((row) => row.asset_id === assetId) || null), id);
  const expectShowing = async (names) => {
    await expect(galleryCards(w())).toHaveCount(names.length, { timeout: 15_000 });
    for (const name of names) await expect(cardById(ids[name])).toBeVisible();
  };

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-missing-remove-")));
    shoot = path.join(root, "Shoot");
    fs.mkdirSync(shoot);
    for (const name of ["a", "b", "c"]) files[name] = await writeUniqueJpeg(path.join(shoot, `Back_${name}.jpg`));
    ctx = await launchApp({ testName: "missing-remove-checks-first" });
    await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
    await importThroughToolbar(ctx.app, w(), Object.values(files));
    for (const file of Object.values(files)) await expect(w().locator(`[data-gallery-item='true']${byImagePath(file)}`)).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => w().evaluate(() => window.mediaWorkspace.getImportStatus().then((s) => !!s?.running)), { timeout: 30_000 })
      .toBe(false);
    for (const [name, file] of Object.entries(files)) {
      ids[name] = await w().locator(`[data-gallery-item='true']${byImagePath(file)}`).getAttribute("data-asset-id");
    }

    // The folder renamed in Finder: the Missing view's check finds all three gone.
    fs.renameSync(shoot, `${shoot}-renamed`);
    await showFacet(w(), "missing");
    await missingChip().click();
    await expect(missingChip()).toHaveAttribute("aria-pressed", "true");
    await expectShowing(["a", "b", "c"]);
    await expect(checking()).toHaveCount(0, { timeout: 15_000 });
    // Renamed back, with c deleted meanwhile. Nothing has checked since:
    // the view still shows all three.
    fs.renameSync(`${shoot}-renamed`, shoot);
    fs.rmSync(files.c);
    await expectShowing(["a", "b", "c"]);
    expect((await rowById(ids.a)).exists_on_disk).toBe(false);
  });

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  test("a selection: the photo whose file is back is left out of the confirm and kept", async () => {
    await cardById(ids.a).click();
    await cardById(ids.c).click({ modifiers: [process.platform === "darwin" ? "Meta" : "Control"] });
    await bar().getByRole("button", { name: "Remove 2 from Library…" }).click();

    await expect(w().getByText("Remove this missing photo from the library?")).toBeVisible({ timeout: 15_000 });
    await expect(w().getByText("Remove these 2 missing photos from the library?")).toHaveCount(0);
    await w().getByRole("button", { name: "Remove", exact: true }).click();
    await expect(w().getByText("1 photo removed from the library")).toBeVisible({ timeout: 10_000 });

    expect(await rowById(ids.c)).toBeNull();
    const a = await rowById(ids.a);
    expect(a).not.toBeNull();
    expect(a.exists_on_disk).toBe(true);
    // b wasn't asked about: still shown as the last check found it.
    await expectShowing(["b"]);
  });

  test("Remove All: when every file is back there is nothing to confirm and nothing goes", async () => {
    await bar().getByRole("button", { name: "Remove All from Library…" }).click();
    await expect(w().getByText("Its file is on disk: nothing to remove")).toBeVisible({ timeout: 15_000 });
    await expect(w().getByRole("button", { name: "Remove", exact: true })).toHaveCount(0);
    await expect(galleryCards(w())).toHaveCount(0, { timeout: 15_000 });
    const b = await rowById(ids.b);
    expect(b).not.toBeNull();
    expect(b.exists_on_disk).toBe(true);
  });

  test("a file that comes back while it asks is kept", async () => {
    fs.renameSync(files.b, `${files.b}.away`);
    await missingChip().click();
    await expect(missingChip()).toHaveAttribute("aria-pressed", "false");
    await missingChip().click();
    await expectShowing(["b"]);
    await expect(checking()).toHaveCount(0, { timeout: 15_000 });
    await expect(w().getByText("Its file is on disk: nothing to remove")).toHaveCount(0, { timeout: 15_000 });

    await bar().getByRole("button", { name: "Remove All from Library…" }).click();
    await expect(w().getByText("Remove this missing photo from the library?")).toBeVisible({ timeout: 15_000 });
    fs.renameSync(`${files.b}.away`, files.b);
    await w().getByRole("button", { name: "Remove", exact: true }).click();
    await expect(w().getByText("Its file is on disk: nothing to remove")).toBeVisible({ timeout: 15_000 });
    expect(await rowById(ids.b)).toMatchObject({ exists_on_disk: true });
  });

  // One photo, two files: with its JPG gone it is in the view, and it is not
  // gone while its RAW is there.
  test("a pair whose RAW is on disk is kept", async () => {
    const [jpg, raw] = ["JPG", "dng"].map((type) => path.join(shoot, `DSC_0001.${type}`));
    for (const file of [jpg, raw]) fs.copyFileSync(path.join(__dirname, "fixtures", "raw", `luna-morning${path.extname(file).toLowerCase()}`), file);
    expect((await importAndWait(ctx.mcpPort, { image_dirs: [shoot] })).status).toBe("succeeded");
    const pair = await w().evaluate((file) => window.mediaWorkspace.browseImages({ status: "all", limit: 1000 })
      .then((rows) => rows.find((row) => row.image_path === file)), jpg);
    expect(pair.pair_raw_path).toBe(raw);
    ids.pair = pair.asset_id;
    fs.rmSync(jpg);
    for (const pressed of ["false", "true"]) {
      await missingChip().click();
      await expect(missingChip()).toHaveAttribute("aria-pressed", pressed);
    }
    await expectShowing(["pair"]);
    await expect(checking()).toHaveCount(0, { timeout: 15_000 });
    await expect(w().getByText("Its file is on disk: nothing to remove")).toHaveCount(0, { timeout: 15_000 });

    await bar().getByRole("button", { name: "Remove All from Library…" }).click();
    await expect(w().getByText("Its file is on disk: nothing to remove")).toBeVisible({ timeout: 15_000 });
    expect(await rowById(ids.pair)).toMatchObject({ pair_raw_path: raw });
  });

  // A folder whose rights changed (a share, say): its photos can't be looked
  // for, which is not the same as gone.
  test("photos in a folder that may not be read are left alone", async () => {
    test.skip(process.platform === "win32", "takes a folder's rights away with chmod");
    fs.renameSync(files.b, `${files.b}.away`);
    for (const pressed of ["false", "true"]) {
      await missingChip().click();
      await expect(missingChip()).toHaveAttribute("aria-pressed", pressed);
    }
    await expect(cardById(ids.b)).toBeVisible({ timeout: 15_000 });
    await expect(checking()).toHaveCount(0, { timeout: 15_000 });
    fs.renameSync(`${files.b}.away`, files.b);
    fs.chmodSync(shoot, 0);
    try {
      await bar().getByRole("button", { name: "Remove All from Library…" }).click();
      await expect(w().getByText(/left alone: (its|their) drive isn’t connected, or (its|their) folder can’t be read/)).toBeVisible({ timeout: 15_000 });
      await expect(w().getByRole("button", { name: "Remove", exact: true })).toHaveCount(0);
      expect(await rowById(ids.b)).not.toBeNull();
    } finally {
      fs.chmodSync(shoot, 0o755);
    }
  });
});
