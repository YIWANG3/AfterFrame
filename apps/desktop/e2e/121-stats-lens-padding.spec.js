// One lens is one row on the statistics page, however its name was read
// (#417). Nikon pads a lens name's 64 bytes with NULs; ExifTool stops at the
// first, but a photo read while ExifTool couldn't run kept the rest, and its
// lens showed as a second row with the same name. A catalog that stored such
// a name has it cut on its next open.
//
// The fixture's Canon EOS 6D photo is shot with the EF24-105mm. Two photos
// that carry no EXIF are given the same lens here, one of them padded the way
// the old reader stored it, in a catalog last opened by an older build.

const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");

const LENS = "EF24-105mm f/4L IS USM";

let ctx;
const w = () => ctx.window;

test.beforeAll(async () => {
  ctx = await launchApp({
    testName: "stats-lens-padding",
    prepareCatalog(catalogDir) {
      // json.dumps writes a NUL as the six characters \u0000, as SQL's
      // literal '\u0000' is: the stored text is the old reader's, byte for byte.
      execFileSync("sqlite3", [path.join(catalogDir, "catalog.sqlite3"), `
        UPDATE assets SET metadata_json = json_set(metadata_json, '$.lens_model', '${LENS}') WHERE stem = '001-red';
        UPDATE assets SET metadata_json = replace(json_set(metadata_json, '$.lens_model', 'padded'), '"padded"', '"${LENS}\\u0000\\u0000\\u0000"')
          WHERE stem = '002-orange';
        PRAGMA user_version = 0;
      `]);
    },
  });
  await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

test("a lens name stored with NUL padding counts with the same lens", async () => {
  await w().getByTestId("sidebar-stats").click();
  await expect(w().getByTestId("stats-view")).toBeVisible({ timeout: 10_000 });

  // Three lenses, as the fixture has; the EF24-105mm's row holds all three photos.
  await expect(w().getByTestId("stats-lenses").locator("[data-lens]")).toHaveCount(3);
  await expect(w().locator(`[data-lens="${LENS}"] td`).nth(2)).toHaveText("3");

  // The catalog holds the bare name now.
  const query = (sql) => execFileSync("sqlite3", ["-cmd", ".timeout 5000", path.join(ctx.catalogDir, "catalog.sqlite3"), sql]).toString().trim();
  expect(query("SELECT COUNT(*) FROM assets WHERE instr(metadata_json, '\\u0000') > 0")).toBe("0");
  expect(query(`SELECT COUNT(*) FROM assets WHERE meta_lens_model = '${LENS}'`)).toBe("3");
});
