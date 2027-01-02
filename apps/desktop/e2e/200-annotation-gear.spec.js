// Return the same incorrect camera guesses for two photos. Import-time
// annotation and Analyze Again must use each photo's own EXIF, keep a
// camera pictured in the scene, and leave a hand-added tag alone.
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards, waitForMcp, importAndWait } = require("./helpers/app");

test("only an AI capture tag that disagrees with this photo's EXIF is dropped", async () => {
  test.setTimeout(90_000);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-gear-"));
  const requests = [];
  const reply = {
    caption: "A camera in a shop",
    tags: { gear: ["sonyalpha", "A7R4", "X-T50", "tripod"], subject: ["Nikon Z8"] },
  };
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      requests.push(JSON.parse(body).messages);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }));
    });
  });
  let ctx;
  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const photo = sharp({ create: { width: 600, height: 400, channels: 3, background: "#436484" } });
    await photo.clone().withExif({ IFD0: { Make: "FUJIFILM", Model: "X-T50" } }).jpeg().toFile(path.join(dir, "fuji.jpg"));
    await photo.resize(480).jpeg().toFile(path.join(dir, "unknown.jpg"));
    ctx = await launchApp({ testName: "annotation-gear" });
    const w = ctx.window;
    await waitForMcp(ctx.mcpPort);
    await expect(galleryCards(w).first()).toBeVisible({ timeout: 15_000 });
    await w.evaluate(async (baseUrl) => {
      await window.mediaWorkspace.saveAnnotationSettings({
        providers: [{ id: "gear", type: "openai_compatible", name: "Local", baseUrl, model: "local" }],
        activeProviderId: "gear", autoOnImport: true,
      });
      const { catalogPath } = await window.mediaWorkspace.getInfo();
      const { recipient } = await window.mediaWorkspace.annotationImportPolicy({ catalogPath });
      await window.mediaWorkspace.annotationImportPolicy({ catalogPath, recipient, enable: true });
      window.dispatchEvent(new CustomEvent("annotation-settings:changed"));
    }, "http://127.0.0.1:" + server.address().port + "/v1");
    expect((await importAndWait(ctx.mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
    await expect.poll(() => w.evaluate(async () => (await window.mediaWorkspace.getAnnotationJobStatus())?.status),
      { timeout: 45_000 }).toBe("succeeded");
    const rows = await w.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 500 }));
    // macOS can resolve the temp directory through /private.
    const id = (name) => rows.find((row) => row.image_path
      && path.basename(row.image_path) === name
      && path.basename(path.dirname(row.image_path)) === path.basename(dir)).asset_id;
    const fuji = id("fuji.jpg");
    const annotation = (assetId) => w.evaluate((key) => window.mediaWorkspace.getAnnotation(key), assetId);
    const kept = ["X-T50", "tripod", "Nikon Z8"];
    expect((await annotation(fuji)).ai_tags).toEqual(kept);
    expect((await annotation(id("unknown.jpg"))).ai_tags).toEqual(["sonyalpha", "A7R4", ...kept]);
    expect(requests).toHaveLength(2);
    for (const messages of requests) {
      const text = messages.flatMap(({ content }) => typeof content === "string" ? content : content.map((part) => part.text)).join(" ");
      expect(text).not.toContain("X-T50");
      expect(text).not.toContain("FUJIFILM");
    }

    await w.locator("[data-gallery-item='true'][data-asset-id='" + fuji + "']").click();
    await expect(w.getByTestId("inspector-asset-title")).toHaveText("fuji.jpg");
    const tags = w.getByTestId("inspector-tags");
    await expect(tags.locator("[data-tag='sonyalpha']")).toHaveCount(0);
    await expect(tags.locator("[data-tag-group='subject'] [data-tag='Nikon Z8']")).toBeVisible();
    await tags.getByTestId("tag-add").click();
    await tags.getByTestId("tag-add-input").fill("A7R4");
    await tags.getByTestId("tag-add-input").press("Enter");
    await expect(tags.locator("[data-tag='A7R4']")).toBeVisible();
    await w.getByRole("button", { name: "Analyze again", exact: true }).first().click();
    await w.getByTestId("annotation-consent").getByRole("button", { name: "Annotate", exact: true }).click();
    await expect(w.getByText("AI annotation saved.")).toBeVisible({ timeout: 15_000 });
    expect(requests).toHaveLength(3);
    expect((await annotation(fuji)).ai_tags).toEqual(kept);
    await expect(tags.locator("[data-tag='A7R4']")).toBeVisible();
    await expect(tags.locator("[data-tag='sonyalpha']")).toHaveCount(0);
    await expect(tags).toHaveAttribute("data-count", "4");
  } finally {
    server.close();
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
