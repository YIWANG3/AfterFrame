// The details beside a photo are that photo's.
//
// Another photo, by any key, has its own name, rating and camera beside it in
// the lightbox from the first frame, however long the rest of its details are
// in coming: behind a flag that waits for a job to be done writing, behind the
// Discover page's places, or for good, where reading them fails. The rest then
// comes by itself. The grid's details may keep the photo before for a blink,
// not for longer. And what a flag or a rating sets going in the library (the
// places are worked out again) doesn't hold the next photo's details up.
// A version picked in the details, which a flag takes out of a view by flag, is
// gone from both, as any other photo is.

const path = require("node:path");
const { spawn } = require("node:child_process");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards, showFacet } = require("./helpers/app");
const { cloneAssets } = require("./helpers/clone-assets");
const { sqlite } = require("./helpers/sqlite");
const { devPython } = require("../electron/sidecar/transport");

const DETAIL = "workspace:detail-by-id";
const PLACES = "workspace:discover-collections";
const STEMS = Array.from({ length: 18 }, (_, i) => `shown-${String(i).padStart(2, "0")}`);
const idOf = (stem) => `image_${stem.replace("-", "_")}`;

let ctx;
const w = () => ctx.window;
const key = (name) => w().keyboard.press(name);
const db = () => path.join(ctx.catalogDir, "catalog.sqlite3");
const card = (stem) => galleryCards(w()).and(w().locator(`[data-asset-id='${idOf(stem)}']`));
const pane = () => w().getByTestId("lightbox-info");
const panel = () => w().locator("[data-inspector-variant='panel']");
const titleIn = (details) => details.getByTestId("inspector-asset-title");
// Only its details know that a photo was put somewhere by hand: the grid's rows don't say.
const isWhole = (details) => expect(details.getByTestId("inspector-location-source")).toHaveAttribute("data-source", "manual", { timeout: 15_000 });
const flagOf = (stem) => sqlite(db(), `SELECT COALESCE(app_flag, 0) FROM assets WHERE stem = '${stem}'`);
const descriptionOf = (stem) => sqlite(db(), `SELECT COALESCE(user_description, 'none') FROM assets WHERE stem = '${stem}'`);
const tagsOf = (stem) => sqlite(db(), `SELECT group_concat(tag) FROM (SELECT tag FROM asset_tags WHERE asset_id = '${idOf(stem)}' ORDER BY tag)`);

// The library: a few photos that were each put somewhere by hand, and 500 more that
// were taken at sea, which take the longest to find a place for.
function library(catalogDir) {
  cloneAssets(catalogDir, STEMS);
  const located = "asset_id, latitude, longitude, min_latitude, max_latitude, min_longitude, max_longitude, source, precision_level";
  sqlite(path.join(catalogDir, "catalog.sqlite3"), `
    CREATE TEMP TABLE sea(id TEXT, file TEXT, n INTEGER);
    WITH RECURSIVE c(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM c WHERE n < 500)
      INSERT INTO sea SELECT printf('sea_%03d', n), printf('/nowhere/sea-%03d.jpg', n), n FROM c;
    INSERT INTO assets (asset_id, asset_type, canonical_path, stem, normalized_stem, stem_key, extension, fingerprint,
                        file_size, modified_time, status, exists_on_disk, metadata_json, created_at)
      SELECT s.id, a.asset_type, s.file, s.id, s.id, s.id, a.extension, s.id, a.file_size, a.modified_time, a.status, 1, a.metadata_json, '2015-01-01 00:00:00'
      FROM sea s, assets a WHERE a.stem = '001-red';
    INSERT INTO image_lookup_registry (image_path, image_asset_id, match_status, resolver_version)
      SELECT file, id, 'unmatched', 'e2e' FROM sea;
    INSERT INTO asset_locations (${located}) SELECT id, lat, lon, lat, lat, lon, lon, 'exif', 'exact'
      FROM (SELECT id, 28 + n * 0.005 AS lat, -42 + n * 0.005 AS lon FROM sea);
    INSERT INTO asset_locations (${located}) SELECT asset_id, 25, 121, 25, 25, 121, 121, 'manual', 'exact'
      FROM assets WHERE stem LIKE 'shown-%';
    INSERT INTO resource_sets (set_id, primary_asset_id) VALUES ('shown-set', '${idOf("shown-13")}');
    INSERT INTO resource_set_items (set_id, asset_id, role, sort_order)
      VALUES ('shown-set', '${idOf("shown-13")}', 'primary', 0), ('shown-set', '${idOf("shown-14")}', 'version', 1);
    INSERT INTO asset_links (link_id, parent_asset_id, child_asset_id, relation_type, recipe_json)
      SELECT 'shown_' || asset_id, asset_id, '${idOf("shown-15")}', 'edit_source', '{}' FROM assets WHERE stem IN ('shown-16', 'shown-17');
    INSERT INTO asset_tags (asset_id, tag, source) SELECT asset_id, 'seaside', 'user' FROM assets WHERE stem IN ('shown-15', 'shown-16');
    -- As the analysis leaves them, or it starts as the library opens and writes meanwhile.
    INSERT INTO asset_colors (asset_id, rank, hex, share, l, a, b)
      SELECT n.asset_id, c.rank, c.hex, c.share, c.l, c.a, c.b FROM assets n, asset_colors c JOIN assets o USING (asset_id)
      WHERE o.stem = '001-red' AND (n.stem LIKE 'shown-%' OR n.stem LIKE 'sea_%');
    INSERT INTO asset_visual (asset_id, phash, hash_version, embedding, embedding_model)
      SELECT n.asset_id, v.phash, v.hash_version, v.embedding, v.embedding_model FROM assets n, asset_visual v JOIN assets o USING (asset_id)
      WHERE o.stem = '001-red' AND (n.stem LIKE 'shown-%' OR n.stem LIKE 'sea_%');
  `);
}

// Counts how often a channel was asked and has answered.
function count(channel) {
  return ctx.app.evaluate(({ ipcMain }, name) => {
    const own = ipcMain._invokeHandlers.get(name);
    const seen = (globalThis.__seen ??= {})[name] = { asked: 0, answered: 0 };
    ipcMain.removeHandler(name);
    ipcMain.handle(name, async (...args) => {
      seen.asked += 1;
      try { return await own(...args); } finally { seen.answered += 1; }
    });
  }, channel);
}
const seen = (channel) => ctx.app.evaluate((_electron, name) => globalThis.__seen[name], channel);

// Details, or another `channel`'s answers, are held until the function this returns is called, or fail until then.
async function hindered(how, channel = DETAIL) {
  await ctx.app.evaluate(({ ipcMain }, { name, fails }) => {
    const own = (globalThis.__own ??= {})[name] ??= ipcMain._invokeHandlers.get(name);
    const held = (globalThis.__held ??= {})[name] = Promise.withResolvers();
    held.promise.then(() => { held.isFree = true; });
    ipcMain.removeHandler(name);
    ipcMain.handle(name, async (...args) => {
      if (fails && !held.isFree) throw new Error("sidecar timed out");
      await held.promise;
      return own(...args);
    });
  }, { name: channel, fails: how === "fail" });
  return () => ctx.app.evaluate((_electron, name) => globalThis.__held[name].resolve(), channel);
}

// A job in the middle of writing: the library's one writer until the function this returns is called.
async function writing() {
  const job = spawn(devPython(process.platform), ["-c", [
    "import sqlite3, sys",
    "db = sqlite3.connect(sys.argv[1], timeout=10, isolation_level=None)",
    "db.execute('BEGIN IMMEDIATE')",
    "print('writing', flush=True)",
    "sys.stdin.readline()",
    "db.execute('ROLLBACK')",
  ].join("\n"), db()], { stdio: ["pipe", "pipe", "inherit"] });
  await new Promise((resolve, reject) => { job.stdout.once("data", resolve); job.once("exit", reject); });
  return () => new Promise((resolve) => { job.once("exit", resolve); job.stdin.end("\n"); });
}

// From now on, what the photo's name and the one beside it are, frame by frame.
const watch = () => w().evaluate(() => {
  cancelAnimationFrame(window.__watching);
  const pairs = window.__pairs = [];
  (function look() {
    const photo = document.querySelector("[data-lightbox-title]")?.textContent;
    const beside = document.querySelector("[data-inspector-variant='lightbox'] [data-testid='inspector-asset-title']")?.textContent;
    const last = pairs.at(-1);
    if (last?.photo !== photo || last?.beside !== beside) pairs.push({ photo, beside });
    window.__watching = requestAnimationFrame(look);
  })();
});
// → the photos that were shown since, each of which had its own name beside it all along.
async function watched() {
  const pairs = await w().evaluate(() => window.__pairs);
  expect(pairs.filter(({ photo, beside }) => photo !== beside)).toEqual([]);
  return pairs.map(({ photo }) => photo);
}

const edit = async (text) => {
  await pane().getByTestId("inspector-description").locator("button").first().press("Enter"); // a job's card may lie over it
  await pane().getByTestId("description-input").fill(text);
};
async function write(text) {
  await edit(text);
  await key("Enter");
  await expect(pane().getByTestId("inspector-description")).toContainText(text);
}

async function look(stem) {
  await key("Escape");
  await expect(w().locator("[data-layer='lightbox']")).toHaveCount(0);
  await card(stem).dblclick();
  if (!(await pane().count())) await key("i");
  await expect(titleIn(pane())).toHaveText(`${stem}.jpg`);
  await isWhole(pane());
}

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "details-shown", prepareCatalog: library });
  await expect(card("shown-00")).toBeVisible({ timeout: 20_000 });
  await count(PLACES);
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

for (const [what, press, at] of [["a flag", "x", 0], ["a rating", "3", 2]]) {
  test(`after ${what}, the next photo's details don't wait for the places to be worked out`, async () => {
    const [stem, next] = STEMS.slice(at, at + 2);
    await look(stem);
    const { asked } = await seen(PLACES);
    await watch();
    await key(press);
    await expect.poll(async () => (await seen(PLACES)).asked, { timeout: 15_000 }).toBeGreaterThan(asked);
    await key("ArrowRight");
    await expect(titleIn(pane())).toHaveText(`${next}.jpg`);
    await isWhole(pane());
    const places = await seen(PLACES);
    expect(places.answered).toBeLessThan(places.asked);
    expect(await watched()).toEqual([`${stem}.jpg`, `${next}.jpg`]);
  });
}

test("a flag that waits for a job to be done writing leaves no photo with another's details, however fast they change", async () => {
  await look("shown-04");
  const done = await writing();
  try {
    await watch();
    await key("x");
    for (let i = 0; i < 4; i++) await w().keyboard.down("ArrowRight");
    await w().keyboard.up("ArrowRight");
    await expect(titleIn(pane())).toHaveText("shown-08.jpg");
    await expect(pane().getByTestId("inspector-flag")).toHaveAttribute("data-value", "none");
  } finally {
    await done();
  }
  await isWhole(pane());
  await expect.poll(() => flagOf("shown-04")).toBe("-1");
  expect((await watched()).at(-1)).toBe("shown-08.jpg");
});

test("descriptions written one after another are all saved, also while the first waits to be", async () => {
  await look("shown-06");
  const done = await writing();
  try {
    await write("The fifth");
    await write("The sixth"); // no, this one
    await key("ArrowRight");
    await write("The seventh");
    await key("ArrowRight");
    await expect(titleIn(pane())).toHaveText("shown-08.jpg");
  } finally {
    await done();
  }
  await expect.poll(() => ["shown-06", "shown-07", "shown-08"].map(descriptionOf)).toEqual(["The sixth", "The seventh", "none"]);
});

test("a description taken back before it is saved is taken back, whatever is read of the photo meanwhile", async () => {
  await look("shown-07");
  const freeDetails = await hindered("hold");
  const save = await hindered("hold", "workspace:set-asset-description");
  await key("ArrowRight");
  await write("A draft");
  await edit("");
  await freeDetails();
  await isWhole(pane()); // read before the draft was saved
  await key("Enter");
  await expect(pane().getByTestId("description-input")).toHaveCount(0);
  await save();
  await expect.poll(() => descriptionOf("shown-08")).toBe("");
});

test("details that can't be read are read again, and until then the photo has what the grid knows of it", async () => {
  await look("shown-09");
  await key("Shift+4"); // rated, and on to the next
  await expect(titleIn(pane())).toHaveText("shown-10.jpg");
  await isWhole(pane());

  const free = await hindered("fail");
  await watch();
  await key("ArrowLeft");
  await expect(titleIn(pane())).toHaveText("shown-09.jpg");
  await expect(pane().getByTestId("inspector-rating")).toHaveAttribute("data-value", "4");
  // What is set there meanwhile is set, and shows.
  await pane().getByTestId("inspector-rating").locator("button").nth(1).click();
  await expect(pane().getByTestId("inspector-rating")).toHaveAttribute("data-value", "2");
  await free();
  await isWhole(pane());
  await expect(pane().getByTestId("inspector-rating")).toHaveAttribute("data-value", "2");
  expect(await watched()).toEqual(["shown-10.jpg", "shown-09.jpg"]);
});

test("from one edited photo to the next, what is below \"Edited from\" stays where it is", async () => {
  await look("shown-16");
  const edited = pane().getByTestId("inspector-edited-from");
  await expect(edited).toContainText("Edited from shown-15.jpg");
  const top = async () => (await pane().getByTestId("inspector-rating").boundingBox()).y;
  const before = await top();
  const free = await hindered("hold");
  await key("ArrowRight");
  await expect(titleIn(pane())).toHaveText("shown-17.jpg");
  await expect(edited).toHaveCount(0);
  expect(await top()).toBe(before);
  await free();
  await expect(edited).toContainText("Edited from shown-15.jpg");
  expect(await top()).toBe(before);
});

test("until the original picked in the details is on screen, what is done is done to the photo that is", async () => {
  await key("Escape");
  await w().locator("[data-toolbar-search]").fill("shown-16");
  await expect(card("shown-15")).toHaveCount(0);
  await look("shown-16");
  const free = await hindered("hold", "workspace:locate-image-asset");
  await watch();
  await pane().getByTestId("inspector-edited-from-original").click();
  await expect.poll(() => w().evaluate(() => document.querySelectorAll("[data-inspector-variant='panel'] [data-testid='inspector-asset-title']")[0]?.textContent)).toBe("shown-15.jpg");
  await expect(w().locator("[data-lightbox-title]")).toHaveText("shown-16.jpg");
  await pane().locator("[data-flag-button='reject']").click();
  await key("4");
  await expect(pane().getByTestId("inspector-rating")).toHaveAttribute("data-value", "4");
  await expect(pane().getByTestId("inspector-flag")).toHaveAttribute("data-value", "reject");
  await key("t");
  await w().getByTestId("tag-batch-input").fill("harbour");
  await key("Enter");
  await w().getByTestId("tag-batch-apply").click();
  await expect(w().getByTestId("tag-batch-dialog")).toHaveCount(0);
  await expect(pane().locator("[data-tag='harbour']")).toBeVisible();
  const menu = w().locator("[data-tag-chip-menu='seaside']");
  await pane().locator("[data-tag='seaside']").click({ button: "right" });
  await expect(menu).toBeVisible();
  await free();
  await expect(w().locator("[data-lightbox-title]")).toHaveText("shown-15.jpg", { timeout: 15_000 });
  await expect(pane().locator("[data-tag='seaside']")).toBeVisible();
  await expect(menu).toHaveCount(0); // it would act on this one now
  await isWhole(pane());
  const written = (stem) => sqlite(db(), `SELECT COALESCE(app_flag, 0) || ' ' || COALESCE(app_rating, 0) FROM assets WHERE stem = '${stem}'`);
  expect([written("shown-16"), written("shown-15")]).toEqual(["-1 4", "0 0"]);
  expect([tagsOf("shown-16"), tagsOf("shown-15")]).toEqual(["harbour,seaside", "seaside"]);
  expect(await watched()).toEqual(["shown-16.jpg", "shown-15.jpg"]);
  await key("Escape");
  await w().locator("[data-toolbar-search]").fill("");
  await expect(card("shown-14")).toBeVisible();
});

test("the grid's details go on to the photo picked too", async () => {
  await key("Escape");
  await expect(w().locator("[data-layer='lightbox']")).toHaveCount(0);
  await card("shown-11").click();
  await expect(titleIn(panel())).toHaveText("shown-11.jpg");
  await isWhole(panel());

  const free = await hindered("hold");
  await card("shown-12").click();
  await expect(titleIn(panel())).toHaveText("shown-12.jpg");
  await panel().locator("[data-flag-button='pick']").click();
  await expect(panel().getByTestId("inspector-flag")).toHaveAttribute("data-value", "pick");
  await expect.poll(() => flagOf("shown-12")).toBe("1");
  expect(flagOf("shown-11")).toBe("0");
  await free();
  await isWhole(panel());
  await expect(panel().getByTestId("inspector-flag")).toHaveAttribute("data-value", "pick");

  // Pressed in the blink that the photo before is still there for, a flag is that one's.
  const freeNext = await hindered("hold");
  const beside = await w().evaluate(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await new Promise(requestAnimationFrame);
    const details = document.querySelector("[data-inspector-variant='panel']");
    details.querySelector("[data-flag-button='reject']").click();
    return details.querySelector("[data-testid='inspector-asset-title']").textContent;
  });
  await expect(card("shown-13")).toHaveAttribute("data-selected", "true");
  const flags = beside === "shown-12.jpg" ? ["-1", "0"] : ["1", "-1"]; // on a slow machine it is over by then
  await expect.poll(() => ["shown-12", "shown-13"].map(flagOf)).toEqual(flags);
  await freeNext();
});

test("a version picked in the details leaves a view by flag as any other photo does, and its details with it", async () => {
  await key("Escape");
  await expect(w().locator("[data-layer='lightbox']")).toHaveCount(0);
  for (const stem of ["shown-13", "shown-14", "shown-15"]) {
    await card(stem).click();
    await key("p");
    await expect(card(stem)).toHaveAttribute("data-flag", "pick");
  }
  await showFacet(w(), "flag");
  await w().locator("[data-facet-flag='true'] [data-flag-option='pick']").click();
  await expect(card("shown-00")).toHaveCount(0);

  await card("shown-13").click();
  await panel().locator(`[data-testid='version-sibling'][data-asset-id='${idOf("shown-14")}']`).click();
  await expect(card("shown-14")).toHaveAttribute("data-selected", "true");
  await expect(titleIn(panel())).toHaveText("shown-14.jpg");

  await key("x");
  await expect(card("shown-14")).toHaveCount(0);
  await expect(galleryCards(w()).and(w().locator("[data-selected='true']"))).toHaveCount(0);
  await expect(panel()).toHaveCount(0);
});
