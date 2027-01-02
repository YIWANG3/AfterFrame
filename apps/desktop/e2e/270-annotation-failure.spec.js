// What the user sees of an annotation: the result, or why there is none. From the
// Inspector as from the photo's menu, in a sentence that stays at the photo and
// holds nothing of what the service said. The service is a fake on this machine.
const { test, expect } = require("@playwright/test");
const http = require("node:http");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");

const SECRET = "sk-made-up-000";
const GOOD = JSON.stringify({ caption: "Test photo", tags: ["garden"] });
const said = (content, extra = {}) => [200, { choices: [{ finish_reason: "stop", message: { content, ...extra } }] }];
const refused = (status, message) => [status, { error: { message: `${message} ${SECRET}` } }];
// It thinks first, and has nothing to say where that used up its tokens.
const thinks = (body) => (body.max_tokens >= 4000
  ? said(`<think>I need {caption, tags}.</think>\n${GOOD}`) : said("", { reasoning_content: "Let me see" }));

const KEY = "The service didn’t accept the key. Check it in Settings → AI.";
const IMAGES = "This model can’t look at pictures. Choose one that can in Settings → AI.";
const NO_ANSWER = "The model didn’t give a usable result.";

let ctx;
let w;
let server;
let answer;
const asked = [];

const card = (n) => galleryCards(w).and(w.locator('[data-asset-id^="image_"]')).nth(n);
const dialog = () => w.getByTestId("annotation-consent");
const reason = () => w.getByTestId("annotation-error");
const annotateButton = () => w.getByRole("button", { name: "Annotate with AI", exact: true }).first();
const useService = (host, model = "fixture") => w.evaluate((service) => window.mediaWorkspace.saveAnnotationSettings({
  maxWorkers: 1, activeProviderId: "s", providers: [{ id: "s", name: "Studio", type: "openai_compatible", ...service }],
}), { baseUrl: `http://${host}:${server.address().port}/v1`, model });
const shot = async (testInfo, name) => testInfo.attach(name, {
  body: await w.screenshot({ path: testInfo.outputPath(`${name}.png`) }), contentType: "image/png",
});
async function fromMenu(entry) {
  await w.getByTestId("gallery-context-menu").getByText("Annotate with AI", { exact: true }).hover();
  await w.getByTestId("gallery-context-menu").getByText(entry, { exact: true }).click();
}

test.beforeEach(async () => {
  asked.length = 0;
  server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk)).on("end", async () => {
      const body = JSON.parse(Buffer.concat(chunks).toString() || "{}"); // {}: for the list of models
      asked.push(body);
      const [status, reply] = await (typeof answer === "function" ? answer(body) : answer);
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(reply));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  ctx = await launchApp({ testName: "annotation-failure" });
  w = ctx.window;
  await useService("127.0.0.1");
  await card(0).click();
});

test.afterEach(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  ctx = null;
  server.close();
});

test("a refusal is told in a sentence that stays at its photo, and the next try asks nothing and works", async ({}, testInfo) => {
  answer = refused(401, "Incorrect API key provided");
  await annotateButton().click();
  await expect(dialog()).toContainText("Send a small copy of this photo to 127.0.0.1");
  expect(asked).toHaveLength(0);
  await shot(testInfo, "dialog");
  await dialog().getByRole("button", { name: "Annotate", exact: true }).click();
  await expect(reason()).toHaveText(KEY);
  await shot(testInfo, "reason");
  await expect(w.getByTestId("toast-card")).toContainText(KEY);
  await expect(w.locator("body")).not.toContainText(SECRET);
  await expect(w.locator("body")).not.toContainText("Traceback");
  expect(asked).toHaveLength(1);

  // It is this photo's, and is there again when the user comes back to it.
  await card(1).click();
  await expect(reason()).toHaveCount(0);
  await card(0).click();
  await expect(reason()).toHaveText(KEY);

  // The same service isn't asked about twice. This model thinks before it answers.
  answer = thinks;
  await annotateButton().click();
  await expect(w.getByText("AI annotation saved.")).toBeVisible({ timeout: 15_000 });
  await expect(w.getByTestId("inspector-tags").locator("[data-tag='garden']")).toBeVisible();
  await expect(reason()).toHaveCount(0);
  await expect(dialog()).toHaveCount(0);
  expect(asked).toHaveLength(2);

  // Another service is.
  await useService("localhost");
  await card(1).click();
  await annotateButton().click();
  await expect(dialog()).toContainText("localhost");
  expect(asked).toHaveLength(2);
});

test("the photo's menu tells the same reason, at the photo and in Background Activity", async () => {
  answer = refused(400, "this model does not support image input");
  await card(0).click({ button: "right" });
  await fromMenu("Annotate (skip done)");
  await dialog().getByRole("button", { name: "Annotate", exact: true }).click();
  await expect(w.getByTestId("toast-card").filter({ hasText: "Annotation failed" })).toContainText(IMAGES, { timeout: 20_000 });
  await expect(reason()).toHaveText(IMAGES);
  await w.getByTitle("Background activity").click();
  await expect(w.getByTestId("activity-finished")).toContainText(IMAGES);
  await expect(w.locator("body")).not.toContainText(SECRET);
  await w.keyboard.press("Escape");

  // The next ones from the menu go to the same service without being asked about.
  // Another photo's leaves the reason where it is, and this photo's takes it away.
  answer = said(GOOD);
  for (const n of [1, 0]) {
    await card(n).click({ button: "right" });
    await fromMenu("Annotate (skip done)");
    await expect(w.getByTestId("inspector-tags").locator("[data-tag='garden']")).toBeVisible({ timeout: 20_000 });
    await expect(dialog()).toHaveCount(0);
    await expect(reason()).toHaveCount(0);
    await card(0).click();
    await expect(reason()).toHaveCount(n);
  }
});

test("a service that was saved without a model says from both that one has to be chosen", async () => {
  const NO_MODEL = "No model is chosen yet. Choose one in Settings → AI.";
  await useService("127.0.0.1", "");
  answer = refused(400, "model is required");
  await annotateButton().click();
  await dialog().getByRole("button", { name: "Annotate", exact: true }).click();
  await expect(reason()).toHaveText(NO_MODEL);
  await card(1).click({ button: "right" });
  await fromMenu("Annotate (skip done)");
  await expect(reason()).toHaveText(NO_MODEL, { timeout: 20_000 });
});

test("of several photos, the one that failed has its reason; several are asked about each time", async () => {
  // The first answer is none, and the others are fine.
  answer = () => (asked.length === 1 ? said("A nice garden.") : said(GOOD));
  for (const round of [1, 2]) {
    await card(0).click();
    await card(2).click({ modifiers: ["Shift"] });
    await card(2).click({ button: "right" });
    await fromMenu("Re-annotate 3");
    await expect(dialog()).toContainText("Send small copies of 3 photos");
    if (round === 1) await dialog().getByRole("button", { name: "Annotate 3" }).click();
    else await dialog().getByRole("button", { name: "Cancel" }).click();
    if (round === 1) await expect(w.getByTestId("toast-card").filter({ hasText: "2 annotated, 1 failed." })).toContainText(NO_ANSWER, { timeout: 20_000 });
  }
  const failed = (await w.evaluate(() => window.mediaWorkspace.getAnnotationJobStatus())).result.errors;
  expect(failed).toHaveLength(1);
  await galleryCards(w).and(w.locator(`[data-asset-id="${failed[0].asset_id}"]`)).click();
  await expect(reason()).toContainText(NO_ANSWER);
});

test("in Chinese, the dialog, the reason and the connection test in Settings are in Chinese", async ({}, testInfo) => {
  await w.evaluate(() => window.__afterframeTest.setLocale("zh-CN"));
  answer = refused(401, "Incorrect API key provided");
  await w.getByRole("button", { name: "用 AI 标注", exact: true }).first().click();
  await expect(dialog()).toContainText("把这张照片的缩小图发给 127.0.0.1");
  await shot(testInfo, "dialog-zh");
  await dialog().getByRole("button", { name: "标注", exact: true }).click();
  await expect(reason()).toHaveText("服务没有接受密钥。请在 设置 → AI 里检查密钥。");
  await shot(testInfo, "reason-zh");

  await w.keyboard.press("ControlOrMeta+,");
  await w.getByRole("navigation").getByRole("button", { name: "AI 标注" }).click();
  await w.getByRole("button", { name: "编辑", exact: true }).click();
  const editor = w.getByRole("dialog", { name: "编辑服务商" });
  const tested = editor.getByRole("status");
  await editor.getByRole("button", { name: "测试连接" }).click();
  await expect(tested).toContainText("服务没有接受这个密钥。");
  await shot(testInfo, "connection-refused-zh");
  answer = [200, { data: [{ id: "a" }, { id: "b" }] }];
  await editor.getByRole("button", { name: "测试连接" }).click();
  await expect(tested).toContainText("已连上，有 2 个模型");
  await shot(testInfo, "connection-zh");
  await expect(w.locator("body")).not.toContainText(SECRET);
});

test("while a photo is waited for, another one is not, and the failure goes to the right one", async () => {
  let give;
  answer = () => new Promise((resolve) => { give = resolve; });
  await annotateButton().click();
  await dialog().getByRole("button", { name: "Annotate", exact: true }).click();
  await expect(w.getByRole("button", { name: "Annotating…" })).toBeVisible();
  await expect.poll(() => asked.length).toBe(1);
  await card(1).click();
  await expect(annotateButton()).toBeEnabled();
  give(said("no idea"));
  await expect(w.getByTestId("toast-card")).toContainText(NO_ANSWER);
  await expect(reason()).toHaveCount(0);
  await card(0).click();
  await expect(reason()).toContainText(NO_ANSWER);
});
