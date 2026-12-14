// Look-alikes: photos that look the same (another export, a re-encode, a
// crop) are grouped by the visual index — a perceptual hash of every 512 px
// preview and, on a Mac, Apple Vision's feature print. The catalog
// (fixtures/seed-lookalikes.py) adds a smaller, lower-quality copy of one
// real photo; at launch the catch-up job hashes the library and the two
// land in one group: the sidebar's Look-alikes, the gallery's Find Similar,
// the Inspector's Similar strip and the MCP tools all show it.

const { test, expect } = require("@playwright/test");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { launchApp, closeApp, callToolOk, waitForMcp, galleryCards } = require("./helpers/app");
const { devPython } = require("../electron/sidecar/transport");

const ORIGINAL = "image_1f9dab80c352819829ab31a8";
const COPY = "image_lookalike_copy";
const LONER = "image_771e6f50a43a51f6ae68ba70";

test.describe.configure({ mode: "serial" });

test.describe("Look-alikes", () => {
  let app, window, userDataDir, mcpPort;
  test.beforeAll(async () => {
    ({ app, window, userDataDir, mcpPort } = await launchApp({
      testName: "lookalikes",
      prepareCatalog(catalogDir) {
        execFileSync(devPython(process.platform), [path.join(__dirname, "fixtures/seed-lookalikes.py"), catalogDir]);
      },
    }));
    await waitForMcp(mcpPort);
  });
  test.afterAll(async () => closeApp(app, userDataDir));

  const card = (id) => window.locator(`[data-gallery-item='true'][data-asset-id='${id}']`);
  const title = () => window.getByTestId("gallery-title");

  test("the catch-up job groups the copy with its original and the sidebar lists them", async () => {
    // The entry appears once the job has run and the summary was re-read.
    const entry = window.getByRole("button", { name: /^Look-alikes/ });
    await expect(entry).toBeVisible({ timeout: 30000 });
    await expect(entry).toContainText("2");
    await entry.click();
    await expect(title()).toHaveText("Look-alikes");
    await expect(galleryCards(window)).toHaveCount(2);
    await expect(card(ORIGINAL)).toBeVisible();
    await expect(card(COPY)).toBeVisible();
  });

  test("Find Similar shows the photo first, then the ones that look like it", async () => {
    await window.getByRole("button", { name: /^All Assets/ }).click();
    await expect(title()).toHaveText("All Assets");
    await card(ORIGINAL).click({ button: "right" });
    await window.getByRole("button", { name: "Find Similar", exact: true }).click();
    await expect(title()).toHaveText("Similar Photos");
    await expect(card(COPY)).toBeVisible();
    const ids = await galleryCards(window).evaluateAll((cards) => cards.map((c) => c.dataset.assetId));
    expect(ids[0]).toBe(ORIGINAL);
    expect(ids[1]).toBe(COPY);
    expect(ids.length).toBeGreaterThan(2);
    // The Inspector shows the open photo's look-alikes too.
    await expect(card(ORIGINAL)).toHaveAttribute("data-selected", "true");
    await expect(window.getByTestId("inspector-similar")).toBeVisible();
    await expect(window.locator("[data-testid='similar-asset']").first()).toHaveAttribute("data-similar-asset-id", COPY);
    // Only photos that look close: the copy, none of the merely ranked rest.
    await expect(window.locator("[data-testid='similar-asset']")).toHaveCount(1);
    // Zoom keeps similarity order and the same selection, including in the lightbox.
    const slider = window.getByLabel("Thumbnail size");
    await slider.fill("64");
    await slider.blur();
    await expect(window.getByTestId("contact-sheet")).toBeVisible();
    await expect(window.getByTestId("gallery-scroll")).toHaveAttribute("data-primary", ORIGINAL);
    await window.keyboard.press("ArrowRight");
    await expect(window.getByTestId("gallery-scroll")).toHaveAttribute("data-primary", COPY);
    await window.keyboard.press("Space");
    await expect(window.locator("[data-layer=lightbox]")).toBeVisible();
    await window.keyboard.press("Escape");
    await expect(window.locator("[data-layer=lightbox]")).toHaveCount(0);
    await window.keyboard.press("Escape");
    await expect(card(COPY)).toHaveAttribute("data-selected", "true");
    // Show in All Assets is offered: this is a narrower view.
    await card(COPY).click({ button: "right" });
    await expect(window.getByRole("button", { name: "Show in All Assets", exact: true })).toBeVisible();
    await window.keyboard.press("Escape");
  });

  test("the Inspector has no Similar strip for a photo nothing looks close to", async () => {
    // The nearest to this one is another city altogether (0.8 by print, far by hash).
    await window.getByRole("button", { name: /^All Assets/ }).click();
    await expect(title()).toHaveText("All Assets");
    await card(ORIGINAL).click();
    await expect(window.locator("[data-testid='similar-asset']")).toHaveCount(1);
    await card(LONER).click();
    // Wait for the Inspector to show it: until then it still shows the original.
    const { image_path: lonerPath } = await callToolOk(mcpPort, "get_asset", { asset_id: LONER });
    await expect(window.getByTestId("inspector-asset-title")).toHaveText(path.basename(lonerPath));
    // What the strip asks for comes back empty, and the strip stays away.
    const strip = await window.evaluate((id) => window.mediaWorkspace.findSimilar({ assetId: id, limit: 8, closeOnly: true }), LONER);
    expect(strip.similar).toEqual([]);
    await expect(window.getByTestId("inspector-similar")).toHaveCount(0);
    // The ranked list (MCP, Find Similar) still has neighbours for it.
    const ranked = await callToolOk(mcpPort, "find_similar", { asset_id: LONER, limit: 3 });
    expect(ranked.similar.length).toBeGreaterThan(0);
  });

  test("MCP: find_similar, list_lookalikes and search_assets similar_to see the same group", async () => {
    const similar = await callToolOk(mcpPort, "find_similar", { asset_id: ORIGINAL, limit: 3 });
    expect(similar.similar[0].asset_id).toBe(COPY);
    expect(similar.similar[0].hamming).toBeLessThanOrEqual(8);
    expect(similar.similar[0].thumbnail_url).toContain(`/assets/${COPY}`);

    const groups = await callToolOk(mcpPort, "list_lookalikes", {});
    expect(groups.group_count).toBe(1);
    expect(groups.groups[0].asset_ids.sort()).toEqual([ORIGINAL, COPY].sort());

    const view = await callToolOk(mcpPort, "search_assets", { similar_to: ORIGINAL, limit: 2 });
    expect(view.assets.map((a) => a.asset_id)).toEqual([ORIGINAL, COPY]);

    const idle = await callToolOk(mcpPort, "index_lookalikes", {});
    expect(idle.job_id).toBeNull();
  });
});
