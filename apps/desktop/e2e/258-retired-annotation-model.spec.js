// An update takes the place of a model its provider shut down. Who had allowed
// a library's imports to be annotated with it goes on having them annotated.
// The profile is as 0.6.3 left it. The sidecar reaches Anthropic through a
// proxy that only notes who was asked for, so nothing leaves the machine.
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, waitForMcp, galleryCards, importAndWait } = require("./helpers/app");
const { sqlite } = require("./helpers/sqlite");
const { makeImportDir } = require("./helpers/images");

const digest = (value) => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");

test("after an update, imports go on being annotated by the model in the retired one's place", async () => {
  const asked = new Set();
  const proxy = http.createServer((_req, res) => res.writeHead(502).end());
  proxy.on("connect", (req, socket) => {
    asked.add(req.url);
    socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
  });
  await new Promise((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  const address = `http://127.0.0.1:${proxy.address().port}`;
  const dir = makeImportDir("retired", 1);
  let settingsFile;
  const saved = () => JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  let ctx;
  try {
    ctx = await launchApp({
      testName: "retired-model",
      env: { HTTPS_PROXY: address, https_proxy: address, NO_PROXY: "", no_proxy: "" },
      prepareCatalog(catalog) {
        settingsFile = path.join(path.dirname(catalog), "afterframe", "settings.json");
        fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
        fs.writeFileSync(settingsFile, JSON.stringify({
          aiAnnotation: {
            providers: [{ id: "mine", type: "anthropic", name: "My Claude", baseUrl: "", model: "claude-sonnet-4-5" }],
            activeProviderId: "mine",
          },
          aiProviders: { "annotation:mine": { token: "not-a-real-key" } },
          annotationImportApprovals: {
            [digest(catalog)]: { id: "allowed", service: digest(["mine", "anthropic", "claude-sonnet-4-5", null, null]) },
          },
        }));
        const own = path.join(catalog, "settings.json");
        const settings = fs.existsSync(own) ? JSON.parse(fs.readFileSync(own, "utf8")) : {};
        fs.writeFileSync(own, JSON.stringify({ ...settings, annotationImportApproval: "allowed" }));
      },
    });
    const w = ctx.window;
    await waitForMcp(ctx.mcpPort);
    await expect(galleryCards(w).first()).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => saved().aiAnnotation.providers[0].model).toBe("claude-sonnet-5-6");

    await w.keyboard.press("ControlOrMeta+,");
    const settings = w.locator("[data-settings-overlay]");
    await settings.getByRole("navigation").getByRole("button", { name: "AI Annotation" }).click();
    await expect(settings.getByText("claude-sonnet-5-6")).toBeVisible();
    await expect(settings.getByTestId("library-annotation").getByRole("switch")).toBeChecked();
    await w.keyboard.press("Escape");

    expect([...asked]).toEqual([]);
    const imported = await importAndWait(ctx.mcpPort, { image_dirs: [dir] });
    expect(imported.status).toBe("succeeded");
    await expect.poll(() => [...asked], { timeout: 60_000 }).toEqual(["api.anthropic.com:443"]);
    expect(sqlite(path.join(ctx.catalogDir, "catalog.sqlite3"),
      "SELECT json_extract(payload_json, '$.model') FROM jobs WHERE job_type = 'annotation'")).toBe("claude-sonnet-5-6");
  } finally {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    proxy.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
