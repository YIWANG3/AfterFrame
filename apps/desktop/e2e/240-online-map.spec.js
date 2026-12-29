// The map with a network (#785): streets and place names under the photos.
// On macOS it is Apple's map, a native view behind the page; elsewhere it is
// OpenFreeMap's, drawn by the page. Without a network, and until theirs has
// drawn, it is the offline map (23-map.spec.js), and the photos stay where
// they are through the change.
//
// Every other spec runs with the online maps off (helpers/app.js). The Apple
// tests here use Apple's real service, so they need a network; OpenFreeMap's
// style and tiles come from this spec.
const { test, expect } = require("@playwright/test");
const http = require("node:http");
const sharp = require("sharp");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");
const { lightbox } = require("./helpers/lightbox");
const { captureElement } = require("./helpers/screenshot");

const PARIS = [2.3522, 48.8566];
let app, window, userDataDir;
const stage = () => window.locator(".photo-map-stage");
const mapState = () => window.evaluate(() => window.__afterframeMapTest.getState());
const jumpTo = (center, zoom) => window.evaluate(([c, z]) => window.__afterframeMapTest.jumpTo(c, z), [center, zoom]);
const setOffline = (offline) => window.context().setOffline(offline);

async function openMap() {
  await expect(galleryCards(window).first()).toBeVisible({ timeout: 15_000 });
  await window.getByTestId("map-toggle").click();
  await expect(window.locator(".photo-map-stage[data-map-ready='true']")).toBeVisible({ timeout: 30_000 });
}

// The page's own pixel a little in from the map's top left, where there is
// neither a photo nor a control: [r, g, b, alpha].
async function mapPixel() {
  const png = await captureElement(app, window, window.getByTestId("photo-map"));
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (Math.round(info.height * 0.3) * info.width + Math.round(info.width * 0.06)) * info.channels;
  return [...data.subarray(at, at + 4)];
}

test.describe("Apple's map", () => {
  test.skip(process.platform !== "darwin", "macOS only");
  test.skip(!!process.env.CI, "no GPU/WebGL on the GitHub macOS runner: MapLibre never renders");
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async () => {
    ({ app, window, userDataDir } = await launchApp({ testName: "apple-map", env: { AFTERFRAME_ONLINE_MAP: "" } }));
    await openMap();
  });
  test.afterAll(async () => closeApp(app, userDataDir));

  // Where Apple's map should be: under this one, to the pixel, showing the same.
  async function expectUnderThePage(within = 0.5) {
    await expect.poll(async () => {
      const { native, center: [lng, lat], zoom } = await mapState();
      const box = await window.getByTestId("photo-map").boundingBox();
      if (!native) return "no map";
      const size = 512 * 2 ** zoom;
      const y = 0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI);
      const off = [
        (native.west - (lng + 180) / 360) * size + box.width / 2,
        (native.north - y) * size + box.height / 2,
        native.across * size - box.width,
        native.x - box.x, native.y - box.y, native.width - box.width, native.height - box.height,
      ];
      return native.visible && off.every((px) => Math.abs(px) < within) ? "in place" : off.map((px) => px.toFixed(2)).join(" ");
    }, { timeout: 10_000 }).toBe("in place");
  }

  test("a city shows Apple's streets under the photos", async () => {
    await jumpTo(PARIS, 13);
    await expect(stage()).toHaveAttribute("data-base", "apple", { timeout: 30_000 });
    await expectUnderThePage();
    // Nothing of the page is left over it.
    expect((await mapPixel())[3]).toBe(0);
    await expect(window.locator(".photo-map-marker").first()).toBeVisible();
    // Further in than the offline map goes.
    await jumpTo(PARIS, 17);
    expect((await mapState()).zoom).toBeCloseTo(17, 5);
    await expectUnderThePage();
  });

  test("it stays under the page when the map is made taller", async () => {
    const before = (await mapState()).native.height;
    const handle = await window.getByRole("separator", { name: "Resize map" }).boundingBox();
    const [x, y] = [handle.x + handle.width / 2, handle.y + handle.height / 2];
    await window.mouse.move(x, y);
    await window.mouse.down();
    await window.mouse.move(x, y + 60, { steps: 6 });
    await window.mouse.up();
    await expect.poll(async () => (await mapState()).native.height).toBeGreaterThan(before + 40);
    await expectUnderThePage();
  });

  test("a photo opened over the map covers it", async () => {
    await jumpTo(PARIS, 13);
    await expect.poll(async () => (await mapPixel())[3]).toBe(0);
    await galleryCards(window).first().dblclick();
    await expect(lightbox(window)).toBeVisible();
    await expect.poll(async () => (await mapPixel())[3], { timeout: 10_000 }).toBe(255);
    await window.keyboard.press("Escape");
    await expect(lightbox(window)).toHaveCount(0);
    await expect.poll(async () => (await mapPixel())[3]).toBe(0);
    await expectUnderThePage();
  });

  test("Satellite switches to its photos from above, and is remembered", async () => {
    const satellite = window.getByRole("button", { name: "Satellite" });
    await expect(satellite).toHaveAttribute("aria-pressed", "false");
    await satellite.click();
    await expect(satellite).toHaveAttribute("aria-pressed", "true");
    await expect.poll(async () => (await mapState()).native.satellite).toBe(true);
    expect(await window.evaluate(() => localStorage.getItem("afterframe.pref.map.satellite"))).toBe("true");
    await satellite.click();
    await expect.poll(async () => (await mapState()).native.satellite).toBe(false);
  });

  // MapKit's empty grid is no map: whether there is a picture of what is seen.
  const pictured = async () => (await mapState()).native.pictured;

  // After a leap to somewhere else MapKit at times never began to load.
  test("a leap to a place it has no picture of is known at once, and drawn every time", async () => {
    await jumpTo(PARIS, 9);
    await expect.poll(pictured, { timeout: 15_000 }).toBe(true);
    for (const place of [[-108, 38], [105, 30], [-60, -15], [25, -28], [-100, 41], [77, 25]]) {
      await jumpTo(place, 7);
      expect(await pictured()).toBe(false);
      await expect.poll(pictured, { timeout: 10_000, intervals: [50] }).toBe(true);
      await expect(stage()).toHaveAttribute("data-base", "apple");
    }
    // Closer in on the same place the picture there is does until the sharp one.
    await jumpTo([77, 25], 9);
    expect(await pictured()).toBe(true);
    await expect(window.getByRole("button", { name: "Satellite" })).toBeVisible();
  });

  // MapKit stops 5 s after the window went out of sight, and has stayed so with
  // the window back in front: an empty grid for a minute.
  test("it goes on drawing while the window can't be seen", async () => {
    await jumpTo(PARIS, 9);
    await expect.poll(pictured, { timeout: 15_000 }).toBe(true);
    const onWindow = (name) => app.evaluate(({ BrowserWindow }, what) => BrowserWindow.getAllWindows()[0][what](), name);
    await onWindow("hide");
    try {
      await window.waitForTimeout(6_500);
      await jumpTo([-3.7038, 40.4168], 9);
      await expect.poll(pictured, { timeout: 15_000 }).toBe(true);
    } finally {
      await onWindow("showInactive");
    }
    await expect(stage()).toHaveAttribute("data-base", "apple");
    await jumpTo(PARIS, 9);
    await expectUnderThePage();
  });

  // One of Apple's maps shows half the world at most: World is several.
  test("the whole world is Apple's map too, all the way out", async () => {
    await jumpTo(PARIS, 7);
    await stage().evaluate((element) => {
      window.__bases = [];
      new MutationObserver(() => window.__bases.push(element.dataset.base)).observe(element, { attributeFilter: ["data-base"] });
    });
    await window.getByRole("button", { name: "World", exact: true }).click();
    await expect.poll(async () => (await mapState()).zoom).toBeCloseTo(1.35, 5);
    await expectUnderThePage();
    const worldParts = async () => (await mapState()).native.parts;
    await expect.poll(async () => (await worldParts()).map((part) => part.drawn), { timeout: 15_000 }).toEqual([true, true]);
    const [left, right] = await worldParts();
    expect(right.x).toBe(left.width);
    // The seam is where the page's own map has 25 degrees west.
    expect(right.west).toBeCloseTo(155 / 360, 3);
    expect(Math.abs(left.north - right.north)).toBeLessThan(0.0005);
    expect([left.marked, right.marked]).toEqual([true, false]);
    expect((await mapPixel())[3]).toBe(0);
    // As far out as it goes, and at the world's lower edge, where Apple's ends a
    // pixel before the page's.
    await jumpTo([8, -84], 0);
    await expectUnderThePage(1.5);
    expect((await mapState()).zoom).toBeGreaterThanOrEqual(1);
    await window.getByRole("button", { name: "City", exact: true }).click();
    await expect.poll(async () => (await worldParts()).length).toBe(1);
    await expectUnderThePage();
    expect(await window.evaluate(() => window.__bases)).toEqual([]);
  });

  test("the switches are in the top corners, clear of Apple's mark and Legal link", async () => {
    const box = await window.getByTestId("photo-map").boundingBox();
    const world = await window.getByRole("button", { name: "World", exact: true }).boundingBox();
    const satellite = await window.getByRole("button", { name: "Satellite" }).boundingBox();
    for (const button of [world, satellite]) expect(button.y - box.y).toBeLessThan(30);
    expect(world.x - box.x).toBeLessThan(30);
    expect(box.x + box.width - satellite.x - satellite.width).toBeLessThan(30);
    const legal = await window.getByRole("button", { name: "Apple Maps legal notices" }).boundingBox();
    expect(box.y + box.height - legal.y - legal.height).toBeLessThan(10);
  });

  test("without a network the offline map is back, and with one Apple's", async () => {
    await jumpTo(PARIS, 12);
    await expect(stage()).toHaveAttribute("data-base", "apple");
    await setOffline(true);
    await expect(stage()).toHaveAttribute("data-base", "offline");
    expect((await mapPixel())[3]).toBe(255);
    const { center, zoom, maxZoom } = await mapState();
    expect(center[0]).toBeCloseTo(PARIS[0], 5);
    expect(zoom).toBeCloseTo(12, 5);
    expect(maxZoom).toBe(14);
    await setOffline(false);
    await expect(stage()).toHaveAttribute("data-base", "apple", { timeout: 15_000 });
    await expectUnderThePage();
  });

  test("closing the map takes Apple's away with it", async () => {
    await window.getByTestId("map-toggle").click();
    await expect.poll(async () => (await mapState()).native.visible, { timeout: 10_000 }).toBe(false);
    await expect.poll(() => window.evaluate(() => document.documentElement.hasAttribute("data-map-hole"))).toBe(false);
  });
});

test.describe("OpenFreeMap", () => {
  test.skip(!!process.env.CI, "no GPU/WebGL on the GitHub runners: MapLibre never renders");
  test.describe.configure({ mode: "serial" });

  // A style of one flat colour, and tiles with nothing in them.
  const BLUE = [40, 80, 200];
  let server, served;
  const style = () => ({
    version: 8,
    sources: { openmaptiles: { type: "vector", tiles: [`http://127.0.0.1:${server.address().port}/{z}/{x}/{y}.pbf`], maxzoom: 14 } },
    layers: [
      { id: "background", type: "background", paint: { "background-color": `rgb(${BLUE.join(",")})` } },
      { id: "water", type: "fill", source: "openmaptiles", "source-layer": "water", paint: { "fill-color": "#000" } },
    ],
  });
  const isBlue = async () => (await mapPixel()).slice(0, 3).every((value, i) => Math.abs(value - BLUE[i]) < 24);

  test.beforeAll(async () => {
    served = true;
    server = http.createServer((_request, response) => {
      response.writeHead(200, { "Access-Control-Allow-Origin": "*", "Content-Type": "application/x-protobuf" });
      response.end();
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    ({ app, window, userDataDir } = await launchApp({ testName: "street-map", env: { AFTERFRAME_ONLINE_MAP: "openfreemap" } }));
    await window.route("https://tiles.openfreemap.org/**", (route) => (served
      ? route.fulfill({ json: style(), headers: { "Access-Control-Allow-Origin": "*" } })
      : route.abort()));
    await openMap();
  });
  test.afterAll(async () => {
    await closeApp(app, userDataDir);
    server.close();
  });

  test("its map takes the offline one's place, under the photos and with its credit", async () => {
    await expect(stage()).toHaveAttribute("data-base", "openfreemap", { timeout: 15_000 });
    await expect.poll(isBlue, { timeout: 10_000 }).toBe(true);
    await expect(window.locator(".photo-map-marker").first()).toBeVisible();
    expect((await mapState()).maxZoom).toBe(18);
    await app.evaluate(({ shell }) => { shell.openExternal = async (url) => { globalThis.__opened = url; }; });
    for (const name of ["OpenFreeMap", "© OpenMapTiles", "© OpenStreetMap"]) await expect(window.getByRole("button", { name })).toBeVisible();
    await window.getByRole("button", { name: "© OpenStreetMap" }).click();
    await expect.poll(() => app.evaluate(() => globalThis.__opened)).toBe("https://www.openstreetmap.org/copyright");
  });

  test("a photo is on its place after a jump from far out to its street", async () => {
    await jumpTo([8, 45], 4);
    await expect(window.locator(".photo-map-marker")).toHaveCount(1);
    await jumpTo(PARIS, 17);
    await expect(window.locator(".photo-map-marker")).toHaveCount(1);
    // Paris is the middle of the map, and the photo's own place.
    const middle = ({ x, y, width, height }) => [x + width / 2, y + height / 2];
    const [x, y] = middle(await window.getByTestId("photo-map").boundingBox());
    await expect.poll(async () => {
      const [mx, my] = middle(await window.locator(".photo-map-marker").boundingBox());
      return Math.hypot(mx - x, my - y);
    }).toBeLessThan(1.5);
  });

  test("without a network the offline map is back, and with one the streets", async () => {
    await jumpTo(PARIS, 12);
    await setOffline(true);
    await expect(stage()).toHaveAttribute("data-base", "offline");
    await expect.poll(isBlue).toBe(false);
    expect((await mapState()).zoom).toBeCloseTo(12, 5);
    await expect(window.locator(".photo-map-credits")).toHaveCount(0);
    await setOffline(false);
    await expect(stage()).toHaveAttribute("data-base", "openfreemap", { timeout: 15_000 });
    await expect.poll(isBlue).toBe(true);
  });

  test("a network that doesn't reach it leaves the offline map, not an error", async () => {
    served = false;
    await setOffline(true);
    await setOffline(false);
    await window.waitForTimeout(1_000);
    await expect(stage()).toHaveAttribute("data-base", "offline");
    await expect(window.getByTestId("map-status")).toHaveCount(0);
    expect(await isBlue()).toBe(false);
  });
});
