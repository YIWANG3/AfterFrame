// Map drawer — offline geo browse (Phase 1, GPS-only).
// The seeded catalog carries two GPS assets (001-red → Paris, 002-orange →
// Tokyo; see seed-catalog.js step 6) on a schema-8 DB. Covers: toggle expands
// the drawer without replacing the Gallery, panning engages the viewport
// filter (Location chip + narrowed gallery), removing the chip restores the
// full gallery, and collapsing the map keeps the filter.
// Once removed, the filter stays off until the user moves the map again.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { launchApp, closeApp, byImagePath, importThroughToolbar, galleryCards } = require("./helpers/app");
const { tagPhotos, writeUniqueJpeg } = require("./helpers/images");
const { captureElement } = require("./helpers/screenshot");

test.describe("Map drawer", () => {
  // Runs nightly for the record, but the assertions cannot hold on the CI VM
  // (see .github/workflows/quality.yml). Skipped there so a red nightly means
  // something new; locally it runs in full.
  test.skip(!!process.env.CI, "no GPU/WebGL on the GitHub macOS runner: MapLibre never renders");

  let app, window, userDataDir;

  test.beforeAll(async () => {
    ({ app, window, userDataDir } = await launchApp({ testName: "map" }));
  });
  test.afterAll(async () => {
    await closeApp(app, userDataDir);
  });

  test("map toggle expands the drawer and keeps the gallery DOM", async () => {
    // Inspect the resource used by this running app, not the workspace dist:
    // the installed .app may still contain an older build.
    expect(await app.evaluate(({ app }) => {
      const fs = process.getBuiltinModule("fs");
      const path = process.getBuiltinModule("path");
      return fs.existsSync(path.join(app.getAppPath(), "dist", "maplibre-worker.js"));
    })).toBe(true);
    const pageErrors = [];
    const recordPageError = (error) => pageErrors.push(error.message);
    window.on("pageerror", recordPageError);
    await expect(galleryCards(window).first()).toBeVisible({ timeout: 15_000 });
    // Tag the gallery scroll container so we can prove the same DOM node
    // survives the toggle (items are virtualized, so tiles may re-mount when
    // the gallery height changes — the container must not).
    await window.locator("[data-testid='gallery-scroll']").evaluate((el) => { el.dataset.mapSpecSentinel = "1"; });

    const drawer = window.locator("[data-testid='map-drawer']");
    expect(await drawer.evaluate((el) => el.getBoundingClientRect().height)).toBe(0);

    await window.locator("[data-testid='map-toggle']").click();
    // Drawer opens (400 ms animation) and the map initializes — the 22 MB
    // base-map chunk parse can take a moment on first open.
    await expect
      .poll(async () => drawer.evaluate((el) => el.getBoundingClientRect().height), { timeout: 15_000 })
      .toBeGreaterThan(200);
    await expect(window.locator(".photo-map-stage[data-map-ready='true']")).toBeVisible({ timeout: 30_000 });
    await expect(window.getByTestId("map-toggle")).toHaveAttribute("aria-expanded", "true");
    // The map, including markers against its top edge, starts below the
    // toolbar. Opening filters gives the canvas a second row of clearance.
    const filters = window.getByRole("button", { name: "Filters", exact: true });
    for (const row of [".gallery-toolbar", "[data-filter-bar]"]) {
      if (row === "[data-filter-bar]") await filters.click();
      await expect(window.locator(row)).toBeVisible();
      await expect.poll(() => window.locator(".photo-map-stage").evaluate((stage, selector) =>
        stage.getBoundingClientRect().top - document.querySelector(selector).getBoundingClientRect().bottom, row)).toBeGreaterThanOrEqual(-1);
    }
    await filters.click();
    await expect(window.locator("[data-filter-bar]")).toBeHidden();

    // Ready means a real WebGL frame, not merely that the HTML controls have
    // mounted over a black/zero-sized canvas.
    const canvas = window.locator("[data-testid='photo-map'] canvas");
    const canvasSize = await canvas.evaluate((element) => ({
      cssWidth: element.getBoundingClientRect().width,
      cssHeight: element.getBoundingClientRect().height,
      width: element.width,
      height: element.height,
    }));
    expect(canvasSize.cssWidth).toBeGreaterThan(400);
    expect(canvasSize.cssHeight).toBeGreaterThan(200);
    expect(canvasSize.width).toBeGreaterThan(400);
    expect(canvasSize.height).toBeGreaterThan(200);
    const pixels = await sharp(await captureElement(app, window, canvas)).stats();
    expect(Math.max(...pixels.channels.slice(0, 3).map((channel) => channel.stdev))).toBeGreaterThan(1);
    expect(pageErrors.filter((message) => message.includes("Cannot use import statement outside a module"))).toEqual([]);
    window.off("pageerror", recordPageError);

    // The zoom buttons have the app's thin plus and minus, in its text colour, not MapLibre's
    // own black ones.
    for (const name of ["in", "out"]) {
      const icon = window.locator(`.maplibregl-ctrl-zoom-${name} .maplibregl-ctrl-icon`);
      await expect(icon).toHaveCSS("background-image", "none");
      await expect(icon).toHaveCSS("mask-size", "16px 16px");
      await expect(icon).toHaveCSS("background-color", await icon.evaluate((el) => {
        const probe = document.body.appendChild(document.createElement("i"));
        probe.style.color = "rgb(var(--muted-text))";
        const { color } = getComputedStyle(probe);
        probe.remove();
        return color;
      }));
    }

    // Same gallery instance, not a copy: the sentinel container is still there
    // with tiles inside it.
    await expect(window.locator("[data-testid='gallery-scroll'][data-map-spec-sentinel='1']")).toHaveCount(1);
    await expect(galleryCards(window).first()).toBeVisible();

    // Two far-apart GPS points → photo markers appear on the map.
    await expect(window.locator(".photo-map-marker").first()).toBeVisible({ timeout: 15_000 });
    // The map opens framed on the photos: Paris, Tokyo and the AI-placed
    // Sydney all on screen, which the fixed world view the map used to open on
    // does not hold in a drawer this size. And that is no move of the user's:
    // the gallery stays unfiltered.
    await expect.poll(async () => {
      const { bounds: [[west, south], [east, north]] } = await window.evaluate(() => window.__afterframeMapTest.getState());
      const inView = (lon, lat) => lon > west && lon < east && lat > south && lat < north;
      return inView(2.35, 48.86) && inView(139.69, 35.68) && inView(151.21, -33.87);
    }, { timeout: 10_000 }).toBe(true);
    expect((await window.evaluate(() => window.__afterframeMapTest.getState())).interacted).toBe(false);
    await expect(window.locator("[data-testid='geo-filter-chip']")).toHaveCount(0);
    await test.info().attach("rendered-map", {
      body: await captureElement(app, window, drawer), contentType: "image/png",
    });
  });

  test("panning the map engages the viewport filter and narrows the gallery", async () => {
    // Deterministic camera move via the map test backdoor (a real pointer drag
    // through the WebGL canvas is timing-sensitive under automation). Zooming
    // to Europe leaves only the Paris asset in the viewport.
    await window.evaluate(() => window.__afterframeMapTest.jumpTo([2.35, 48.85], 5));

    await expect(window.locator("[data-testid='geo-filter-chip']")).toBeVisible({ timeout: 10_000 });
    await expect(galleryCards(window)).toHaveCount(1, { timeout: 10_000 });
    await expect(galleryCards(window).first()).toHaveAttribute("data-asset-id", /.+/);
  });

  test("removing the Location chip restores the gallery but keeps the map open", async () => {
    await window.locator("[data-testid='geo-filter-chip']").click();
    await expect(window.locator("[data-testid='geo-filter-chip']")).toHaveCount(0);
    await expect
      .poll(async () => galleryCards(window).count(), { timeout: 10_000 })
      .toBeGreaterThan(2);
    // Map still expanded.
    const drawer = window.locator("[data-testid='map-drawer']");
    expect(await drawer.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThan(200);
  });

  test("collapsing the map clears the geo filter", async () => {
    // Re-engage the viewport filter: Tokyo viewport → only 002-orange remains.
    await window.evaluate(() => window.__afterframeMapTest.jumpTo([139.69, 35.68], 5));
    await expect(window.locator("[data-testid='geo-filter-chip']")).toBeVisible({ timeout: 10_000 });
    await expect(galleryCards(window)).toHaveCount(1, { timeout: 10_000 });

    await window.locator("[data-testid='map-toggle']").click();
    const drawer = window.locator("[data-testid='map-drawer']");
    await expect
      .poll(async () => drawer.evaluate((el) => el.getBoundingClientRect().height), { timeout: 10_000 })
      .toBe(0);
    // With the map hidden the viewport filter has no visible anchor — closing
    // the drawer drops it and the full gallery comes back.
    await expect(window.locator("[data-testid='geo-filter-chip']")).toHaveCount(0);
    await expect
      .poll(async () => galleryCards(window).count(), { timeout: 10_000 })
      .toBeGreaterThan(2);
  });

  test("AI-inferred location appears on the map and in the geo filter", async () => {
    // 004-green carries an AI annotation resolved to Sydney (locality
    // precision, source='ai') by the fixture's gazetteer backfill. Re-open the
    // map first (previous test collapsed it).
    await window.locator("[data-testid='map-toggle']").click();
    const drawer = window.locator("[data-testid='map-drawer']");
    await expect
      .poll(async () => drawer.evaluate((el) => el.getBoundingClientRect().height), { timeout: 10_000 })
      .toBeGreaterThan(200);

    await window.evaluate(() => window.__afterframeMapTest.jumpTo([151.21, -33.87], 5));
    await expect(window.locator("[data-testid='geo-filter-chip']")).toBeVisible({ timeout: 10_000 });
    await expect(galleryCards(window)).toHaveCount(1, { timeout: 10_000 });
    await expect(galleryCards(window).first()).toContainText("004-green");
    // Clean up for the following tests: drop the geo filter by collapsing.
    await window.locator("[data-testid='map-toggle']").click();
    await expect(window.locator("[data-testid='geo-filter-chip']")).toHaveCount(0, { timeout: 10_000 });
  });

  test("keyboard M re-opens the map", async () => {
    await window.locator("[data-testid='gallery-scroll']").click();
    await window.keyboard.press("m");
    const drawer = window.locator("[data-testid='map-drawer']");
    await expect
      .poll(async () => drawer.evaluate((el) => el.getBoundingClientRect().height), { timeout: 10_000 })
      .toBeGreaterThan(200);
    // Display-mode switching (now a dropdown) stays available while the map
    // is open.
    await window.locator("[data-testid='display-mode-trigger']").click();
    await window.locator("[data-testid='display-mode-tiles']").click();
    await expect(galleryCards(window).first()).toBeVisible();
  });

  test("returning from a wider search restores the collection's map bounds", async () => {
    await window.getByTitle("New collection").click();
    const name = window.getByRole("navigation").locator("input");
    await name.fill("Two cities");
    await name.press("Enter");
    const folder = window.getByRole("button", { name: /^Two cities/ });
    await expect(folder).toBeVisible();
    await window.evaluate(async () => {
      const api = window.mediaWorkspace;
      const city = (await api.listCollections()).find((c) => c.name === "Two cities");
      const photos = await api.browseImages({ status: "all", limit: 100 });
      await api.collectionAddItems(city.collection_id, photos.filter((p) => ["001-red", "002-orange"].includes(p.stem)).map((p) => p.asset_id));
    });
    await folder.click();
    await expect(galleryCards(window)).toHaveCount(2);
    await window.evaluate(() => window.__afterframeMapTest.jumpTo([2.35, 48.85], 5));
    const chip = window.getByTestId("geo-filter-chip");
    await expect(chip).toBeVisible();
    await expect(galleryCards(window)).toHaveCount(1);
    await window.locator("[data-toolbar-search]").fill("002-orange");
    const empty = window.getByTestId("gallery-empty-search");
    await empty.getByRole("button", { name: "Search All Assets" }).click();
    await expect(chip).toHaveCount(0);
    await expect(galleryCards(window).first()).toHaveAttribute("data-image-path", /002-orange\.jpg$/);
    await window.getByRole("button", { name: "Back to previous search" }).click();
    await expect(empty).toContainText("Two cities");
    await expect(chip).toBeVisible();
    await empty.getByRole("button", { name: "Clear search" }).click();
    await expect(galleryCards(window)).toHaveCount(1);
    await expect(galleryCards(window).first()).toHaveAttribute("data-image-path", /001-red\.jpg$/);
    await window.getByRole("button", { name: /^All Assets/ }).first().click();
    await expect(chip).toHaveCount(0);
  });
});

// A Discover memory is a date range AND a place. Opening the map on it used to
// replace the place with whatever the camera showed first (the world), which
// emptied the gallery; closing the map then dropped the place for good.
test.describe("A Discover place on the map", () => {
  test.skip(!!process.env.CI, "no GPU/WebGL on the GitHub macOS runner: MapLibre never renders");
  test.describe.configure({ mode: "serial" });

  const HONOLULU = [-157.8583, 21.3069];
  let app, window, userDataDir, dir;
  const cards = () => galleryCards(window);
  const chip = () => window.locator("[data-testid='geo-filter-chip']");
  const drawer = () => window.locator("[data-testid='map-drawer']");
  const mapState = () => window.evaluate(() => window.__afterframeMapTest.getState());
  const toggleMap = async (open) => {
    await window.locator("[data-testid='map-toggle']").click();
    await expect.poll(() => drawer().evaluate((el) => el.getBoundingClientRect().height), { timeout: 10_000 })[open ? "toBeGreaterThan" : "toBe"](open ? 200 : 0);
  };
  // Long enough for the drawer animation, the framing and the 250 ms debounce
  // that would have replaced the filter.
  const settle = () => window.waitForTimeout(1_500);

  test.beforeAll(async () => {
    test.setTimeout(120_000); // tagging, launch and an import, as below
    // Three days in Honolulu: a memory needs three photos of one visit.
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-honolulu-")));
    const photos = [];
    for (const day of ["02", "04", "06"]) {
      const file = await writeUniqueJpeg(path.join(dir, `honolulu-${day}.jpg`), { width: 320, height: 240 });
      photos.push({ file, taken: `2024:01:${day} 12:00:00`, gps: [HONOLULU[1], HONOLULU[0]] });
    }
    const files = tagPhotos(photos);
    ({ app, window, userDataDir } = await launchApp({ testName: "map-discover-place" }));
    await expect(cards().first()).toBeVisible({ timeout: 15_000 });
    await importThroughToolbar(app, window, files);
    for (const file of files) await expect(window.locator(byImagePath(file))).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => window.evaluate(() => window.mediaWorkspace.getImportStatus().then((s) => !!s?.running)), { timeout: 30_000 }).toBe(false);

    // The map has been used before: its camera has been moved by the user,
    // which once made every later viewport count as deliberate.
    await toggleMap(true);
    await expect(window.locator(".photo-map-stage[data-map-ready='true']")).toBeVisible({ timeout: 30_000 });
    await window.evaluate(() => window.__afterframeMapTest.jumpTo([2.35, 48.85], 5));
    await expect(chip()).toBeVisible({ timeout: 10_000 });
    await toggleMap(false);
    await expect(chip()).toHaveCount(0);
  });

  test.afterAll(async () => {
    await closeApp(app, userDataDir);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("opening the map keeps the memory's place and frames it", async () => {
    await window.getByRole("navigation").first().getByRole("button", { name: "Discover" }).click();
    await window.getByRole("button", { name: /^Honolulu/ }).click();
    await expect(cards()).toHaveCount(3, { timeout: 10_000 });
    await expect(chip()).toHaveText("Honolulu");

    await toggleMap(true);
    await settle();
    await expect(chip()).toHaveText("Honolulu");
    await expect(cards()).toHaveCount(3);
    const { center, zoom, bounds } = await mapState();
    expect(Math.abs(center[0] - HONOLULU[0])).toBeLessThan(1);
    expect(Math.abs(center[1] - HONOLULU[1])).toBeLessThan(1);
    expect(zoom).toBeGreaterThan(6);
    // The level switcher and the marker size follow the framed zoom.
    await expect(window.locator(".photo-map-stage")).toHaveAttribute("data-marker-mode", "detail");
    // The photos are on screen, not just near the centre.
    expect(bounds[0][0]).toBeLessThan(HONOLULU[0]);
    expect(bounds[1][0]).toBeGreaterThan(HONOLULU[0]);
    await expect(window.locator(".photo-map-marker").first()).toBeVisible({ timeout: 10_000 });
  });

  test("moving the map looks around; closing it brings the place back", async () => {
    await window.evaluate(() => window.__afterframeMapTest.jumpTo([2.35, 48.85], 5));
    await expect(chip()).toHaveText("Visible map area", { timeout: 10_000 });
    // Still inside the memory's dates: nothing from Honolulu, nothing undated.
    await expect(cards()).toHaveCount(0, { timeout: 10_000 });

    await toggleMap(false);
    await expect(chip()).toHaveText("Honolulu", { timeout: 10_000 });
    await expect(cards()).toHaveCount(3, { timeout: 10_000 });

    // Opening it again frames the place again and keeps it.
    await toggleMap(true);
    await settle();
    await expect(chip()).toHaveText("Honolulu");
    await expect(cards()).toHaveCount(3);
    const { center } = await mapState();
    expect(Math.abs(center[0] - HONOLULU[0])).toBeLessThan(1);
  });
});

// The first time the map opens in a session, on a Discover place: the map is
// built and framed at once, before its zoom listener exists, and the level
// switcher stayed on World over a city-level view (0.5.8 review, F5).
test.describe("The map's first open, on a Discover place", () => {
  test.skip(!!process.env.CI, "no GPU/WebGL on the GitHub macOS runner: MapLibre never renders");
  let app, window, userDataDir, dir;

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-first-map-")));
    const photos = [];
    for (const day of ["02", "03", "04"]) {
      const file = await writeUniqueJpeg(path.join(dir, `waikiki-${day}.jpg`), { width: 320, height: 240 });
      photos.push({ file, taken: `2024:01:${day} 09:00:00`, gps: [21.2766, -157.8271] });
    }
    const files = tagPhotos(photos);
    ({ app, window, userDataDir } = await launchApp({ testName: "map-first-open" }));
    await expect(galleryCards(window).first()).toBeVisible({ timeout: 15_000 });
    await importThroughToolbar(app, window, files);
    for (const file of files) await expect(window.locator(byImagePath(file))).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => window.evaluate(() => window.mediaWorkspace.getImportStatus().then((s) => !!s?.running)), { timeout: 30_000 }).toBe(false);
  });

  test.afterAll(async () => {
    await closeApp(app, userDataDir);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("it opens framed on the place, with the City level lit", async () => {
    await window.getByRole("navigation").first().getByRole("button", { name: "Discover" }).click();
    await window.getByRole("button", { name: /^Honolulu/ }).first().click();
    await expect(window.locator("[data-testid='geo-filter-chip']")).toHaveText("Honolulu", { timeout: 10_000 });
    await window.locator("[data-testid='map-toggle']").click();
    await expect(window.locator(".photo-map-stage[data-map-ready='true']")).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => (await window.evaluate(() => window.__afterframeMapTest.getState())).zoom, { timeout: 10_000 }).toBeGreaterThan(6);
    await expect(window.locator(".photo-map-stage")).toHaveAttribute("data-marker-mode", "detail");
    await expect(window.locator("[data-testid='geo-filter-chip']")).toHaveText("Honolulu");
  });
});

// Taken off, the map's filter came back by itself. Every change of the map's
// size (the filter bar opening above it, a drag of its edge, the window) ends
// in a report of the area it shows, as a move still on its way does, and a
// report that came once the user had ever moved the map filtered the gallery
// again. On a fast computer the tests above are over before it does.
test.describe("The map's filter, taken off", () => {
  test.skip(!!process.env.CI, "no GPU/WebGL on the GitHub macOS runner: MapLibre never renders");

  const PARIS = [2.35, 48.85];
  const TOKYO = [139.69, 35.68];
  let app, window, userDataDir;
  const cards = () => galleryCards(window);
  const chip = () => window.getByTestId("geo-filter-chip");
  const mapCanvas = () => window.getByTestId("photo-map");
  const mapHeight = () => mapCanvas().evaluate((el) => el.clientHeight);
  const mapState = () => window.evaluate(() => window.__afterframeMapTest.getState());
  // Longer than a move still on its way (600 ms at most here) and the 250 ms
  // after which the area it ended in filters the gallery.
  const settle = () => window.waitForTimeout(1_500);

  async function filterByTheMap(place = PARIS) {
    await window.evaluate((center) => window.__afterframeMapTest.jumpTo(center, 5), place);
    await expect(chip()).toBeVisible({ timeout: 10_000 });
    await expect(cards()).toHaveCount(1, { timeout: 10_000 });
    await settle(); // the bar has opened above the map and nothing is pending
  }

  async function expectStaysOff() {
    await settle();
    await expect(chip()).toHaveCount(0);
    await expect.poll(() => cards().count()).toBeGreaterThan(2);
  }

  test.beforeAll(async () => {
    ({ app, window, userDataDir } = await launchApp({ testName: "map-filter-off" }));
    await expect(cards().first()).toBeVisible({ timeout: 15_000 });
    await window.getByTestId("map-toggle").click();
    await expect(window.locator(".photo-map-stage[data-map-ready='true']")).toBeVisible({ timeout: 30_000 });
    await settle(); // the drawer has its size and the photos are framed
  });
  test.afterAll(async () => {
    await closeApp(app, userDataDir);
  });

  test("as soon as it appears, with the map just made smaller by the filter bar", async () => {
    await expect(window.locator("[data-filter-bar]")).toBeHidden();
    await window.evaluate((center) => new Promise((done) => {
      const map = document.querySelector("[data-testid='photo-map']");
      const height = map.clientHeight;
      const click = () => {
        const chip = document.querySelector("[data-testid='geo-filter-chip']");
        if (!chip || map.clientHeight === height) { requestAnimationFrame(click); return; }
        chip.click();
        done();
      };
      window.__afterframeMapTest.jumpTo(center, 5);
      click();
    }), PARIS);
    await expectStaysOff();
  });

  test("it stays off when the map's size changes, and when the map is opened again", async () => {
    await filterByTheMap();
    await chip().click();
    await expectStaysOff();

    await test.step("the map's edge is dragged", async () => {
      const before = await mapHeight();
      const handle = await window.getByTestId("map-resize-handle").boundingBox();
      const [x, y] = [handle.x + handle.width / 2, handle.y + handle.height / 2];
      await window.mouse.move(x, y);
      await window.mouse.down();
      await window.mouse.move(x, y + 60, { steps: 6 });
      await window.mouse.up();
      await expect.poll(mapHeight).toBeGreaterThan(before + 40);
      await expectStaysOff();
    });

    await test.step("the filter bar is hidden", async () => {
      const before = await mapHeight();
      await window.getByRole("button", { name: "Filters", exact: true }).click();
      await expect.poll(mapHeight).toBeGreaterThan(before);
      await expectStaysOff();
    });

    await test.step("the map is closed and opened", async () => {
      const drawer = window.getByTestId("map-drawer");
      const drawerHeight = () => drawer.evaluate((el) => el.getBoundingClientRect().height);
      await window.getByTestId("map-toggle").click();
      await expect.poll(drawerHeight, { timeout: 10_000 }).toBe(0);
      await window.getByTestId("map-toggle").click();
      await expect.poll(drawerHeight, { timeout: 10_000 }).toBeGreaterThan(200);
      await expectStaysOff();
    });
  });

  for (const [name, off] of [["the filter's own button", "[data-testid='geo-filter-chip']"], ["Clear", "[data-filter-actions] button"]]) {
    test(`a move still on its way doesn't bring it back: ${name}`, async () => {
      // The map has moved and its area is about to filter the gallery.
      await filterByTheMap();
      await window.evaluate(([place, button]) => {
        window.__afterframeMapTest.jumpTo(place, 5);
        document.querySelector(button).click();
      }, [TOKYO, off]);
      await expectStaysOff();
      expect((await mapState()).center[0]).toBeCloseTo(TOKYO[0], 1);

      // The map is still moving.
      await filterByTheMap();
      await window.evaluate((button) => {
        document.querySelector(".photo-map-level--city").click();
        document.querySelector(button).click();
      }, off);
      await expectStaysOff();
      expect((await mapState()).zoom).toBeCloseTo(7, 1);
    });
  }

  test("a photo's place, opened from its details, doesn't filter the gallery", async () => {
    await filterByTheMap(TOKYO);
    await chip().click();
    await expectStaysOff();
    await cards().filter({ hasText: "001-red" }).click();
    await window.getByTestId("inspector-location").first().click();
    await expect.poll(async () => Math.abs((await mapState()).center[0] - PARIS[0]), { timeout: 10_000 }).toBeLessThan(0.5);
    await expectStaysOff();
  });

  // Real input: how a move of the user's is told from the map's own.
  const pointer = async () => {
    const box = await mapCanvas().boundingBox();
    return (x, y) => window.mouse.move(box.x + box.width * x, box.y + box.height * y, { steps: 5 });
  };
  const drag = async (from, to) => {
    const moveTo = await pointer();
    await moveTo(...from);
    await window.mouse.down();
    await moveTo(...to);
    await window.mouse.up();
  };
  for (const [name, move, moved] of [
    // The first of the app's life: MapLibre starts that zoom without its event.
    ["a single notch of the wheel", async () => {
      await (await pointer())(0.4, 0.4);
      await window.mouse.wheel(0, -100);
    }, (now, before) => now.zoom > before.zoom + 0.05],
    ["a drag", () => drag([0.4, 0.4], [0.5, 0.6]),
      (now, before) => now.center[0] < before.center[0] - 1 && now.zoom === before.zoom],
    ["the zoom button", () => window.locator(".maplibregl-ctrl-zoom-out").click(),
      (now, before) => now.zoom < before.zoom - 0.5],
    ["Shift and a drag, to zoom to that area", async () => {
      await window.keyboard.down("Shift");
      await drag([0.3, 0.3], [0.6, 0.7]);
      await window.keyboard.up("Shift");
    }, (now, before) => now.zoom > before.zoom + 0.5],
  ]) {
    test(`the user's next move filters again: ${name}`, async () => {
      await filterByTheMap();
      await chip().click();
      await expectStaysOff();
      const before = await mapState();
      await move();
      await expect.poll(async () => moved(await mapState(), before), { timeout: 10_000 }).toBe(true);
      await expect(chip()).toBeVisible({ timeout: 10_000 });
    });
  }
});
