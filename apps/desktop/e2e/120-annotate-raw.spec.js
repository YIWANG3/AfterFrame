// AI annotation of RAW photos. A RAW imported on its own is a photo like any
// other: annotating on import takes it, and the Inspector's Analyze Again
// runs on it. Both send the photo's 512 px preview, as the model gets 512 px
// anyway; without one, the picture comes from the RAW's embedded preview
// (Pillow can't open a .cr3/.arw). The RAW of a RAW+JPG pair travels with its
// JPG, so the pair is annotated once.
//
// Annotation runs against a provider this spec serves on localhost (an
// OpenAI-compatible chat endpoint answering a fixed caption), so it costs
// nothing and records what was sent. One app launch; the tests run in order.

const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, callTool: mcpTool, waitForMcp, galleryCards, importAndWait } = require("./helpers/app");

const RAW_FIXTURES = path.resolve(__dirname, "fixtures", "raw");
const FOLLOW_MS = 60_000;
const CAPTION = "A RAW the e2e provider looked at";

function fakeAnnotationProvider() {
  const images = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      const content = JSON.parse(body).messages?.find((m) => m.role === "user")?.content || [];
      images.push(...content.filter((part) => part.type === "image_url").map((part) => part.image_url.url.split(",")[0]));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ caption: CAPTION, tags: ["e2e"] }) } }] }));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, images, baseUrl: `http://127.0.0.1:${server.address().port}/v1` }));
  });
}

let ctx;
let provider;
let dir;
const mw = (fn, arg) => ctx.window.evaluate(fn, arg);
const callTool = (name, args) => mcpTool(ctx.mcpPort, name, args);

async function shootAssetId(name) {
  const rows = await mw(() => window.mediaWorkspace.browseImages({ status: "all", limit: 500 }));
  const row = rows.find((r) => r.image_path && path.basename(r.image_path) === name && r.image_path.includes("afterframe-e2e-annotate-raw-"));
  return row?.asset_id ?? null;
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-annotate-raw-"));
  fs.copyFileSync(path.join(RAW_FIXTURES, "luna-evening.dng"), path.join(dir, "lone.dng"));
  fs.copyFileSync(path.join(RAW_FIXTURES, "luna-morning.dng"), path.join(dir, "DSC_0001.dng"));
  fs.copyFileSync(path.join(RAW_FIXTURES, "luna-morning.jpg"), path.join(dir, "DSC_0001.JPG"));
  provider = await fakeAnnotationProvider();
  ctx = await launchApp({ testName: "annotate-raw" });
  await waitForMcp(ctx.mcpPort);
  await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
  await mw(async (baseUrl) => {
    await window.mediaWorkspace.saveAnnotationSettings({
      providers: [{ id: "a_e2e_local", type: "openai_compatible", name: "E2E local", baseUrl, model: "e2e-model" }],
      activeProviderId: "a_e2e_local",
      autoOnImport: true,
    });
    // What Settings ▸ AI Annotation sends after a save: the Inspector re-reads the providers.
    const { catalogPath } = await window.mediaWorkspace.getInfo();
    const { recipient } = await window.mediaWorkspace.annotationImportPolicy({ catalogPath });
    await window.mediaWorkspace.annotationImportPolicy({ catalogPath, recipient, enable: true });
    window.dispatchEvent(new CustomEvent("annotation-settings:changed"));
  }, provider.baseUrl);
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  provider?.server.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

test("annotating on import takes a RAW on its own, and a RAW+JPG pair once", async () => {
  test.setTimeout(FOLLOW_MS + 60_000);
  const result = await importAndWait(ctx.mcpPort, { image_dirs: [dir] });
  expect(result.status).toBe("succeeded");
  await expect.poll(
    () => mw(() => window.mediaWorkspace.getAnnotationJobStatus()).then((job) => job?.status),
    { timeout: FOLLOW_MS, intervals: [500] },
  ).toBe("succeeded");
  const job = await mw(() => window.mediaWorkspace.getAnnotationJobStatus());
  expect(job.result?.succeeded).toBe(2);
  expect(job.result?.failed).toBe(0);
  expect(provider.images).toEqual(["data:image/jpeg;base64", "data:image/jpeg;base64"]);

  const lone = await shootAssetId("lone.dng");
  expect(lone).toBeTruthy();
  const annotation = await mw((id) => window.mediaWorkspace.getAnnotation(id), lone);
  expect(annotation?.caption).toBe(CAPTION);
});

test("the Inspector's Analyze Again runs on a RAW", async () => {
  const lone = await shootAssetId("lone.dng");
  const before = provider.images.length;
  await ctx.window.locator(`[data-gallery-item='true'][data-asset-id='${lone}']`).click();
  await ctx.window.getByRole("button", { name: /^(Analyze again|Annotate with AI)$/ }).first().click();
  await ctx.window.getByTestId("annotation-consent").getByRole("button", { name: "Annotate", exact: true }).click();
  await expect(ctx.window.getByText("AI annotation saved.")).toBeVisible({ timeout: 15_000 });
  expect(provider.images.length).toBe(before + 1);
});

test("Analyze Again reads the photo's preview, so it works with the original offline", async () => {
  const lone = await shootAssetId("lone.dng");
  const original = path.join(dir, "lone.dng");
  const away = path.join(dir, "..", `${path.basename(dir)}-lone.dng`);
  fs.renameSync(original, away);
  try {
    const before = provider.images.length;
    await ctx.window.getByText("AI annotation saved.").first().waitFor({ state: "hidden", timeout: 15_000 });
    // Select another photo and back, so the Inspector reads the photo again.
    await ctx.window.locator(`[data-gallery-item='true']:not([data-asset-id='${lone}'])`).first().click();
    await ctx.window.locator(`[data-gallery-item='true'][data-asset-id='${lone}']`).click();
    await mw(() => localStorage.removeItem("afterframe.pref.annotation.confirmedServices")); // asked about as the first time
    await ctx.window.getByRole("button", { name: /^(Analyze again|Annotate with AI)$/ }).first().click();
    await ctx.window.getByTestId("annotation-consent").getByRole("button", { name: "Annotate", exact: true }).click();
    await expect(ctx.window.getByText("AI annotation saved.")).toBeVisible({ timeout: 15_000 });
    expect(provider.images.length).toBe(before + 1);
  } finally {
    fs.renameSync(away, original);
  }
});
