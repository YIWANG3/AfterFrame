// An AI provider's key and the photos sent with it are for the address the provider was set
// up with. Where the server there passes requests on to another address, the app doesn't
// follow: it says which address that is, so that it can be entered if it is right. A redirect
// on the same server is followed as ever. Both servers are this spec's own, on localhost.
const http = require("node:http");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, waitForEditor, galleryCards, pickTool } = require("./helpers/app");
const { addRepaintProvider, startRepaint, repaintEnd } = require("./helpers/repaint");

/** A server on localhost: `answer(req, res)` is what it does, `asked` what it was asked for. */
function serve(answer) {
  const asked = [];
  const server = http.createServer((req, res) => {
    asked.push(`${req.method} ${req.url}`);
    req.resume().on("end", () => answer(req, res));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ asked, origin: `http://127.0.0.1:${server.address().port}`, close: () => server.close() }));
  });
}

test("a provider that passes requests on is not followed to another address, and the app says which it is", async ({}, testInfo) => {
  const models = (res) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "flux-2-pro" }] }));
  const other = await serve((_req, res) => models(res));
  let leadsTo = other.origin;
  const service = await serve((req, res) => {
    if (req.url === "/moved") models(res);
    else res.writeHead(302, { location: leadsTo ? `${leadsTo}${req.url}?signature=s3cret` : "/moved" }).end();
  });
  const { app, window: w, userDataDir } = await launchApp({ testName: "provider-address", env: { no_proxy: "*", NO_PROXY: "*" } });
  try {
    await expect(galleryCards(w).first()).toBeVisible({ timeout: 15_000 });
    await addRepaintProvider(w, { baseUrl: `${service.origin}/v1` });
    const settings = w.locator("[data-settings-overlay]");
    const openSettings = async (page) => {
      await w.keyboard.press("ControlOrMeta+,");
      await settings.getByRole("navigation").getByRole("button", { name: page }).click();
    };

    // AI Repaint: the list of models.
    await openSettings("AI Repaint");
    const refresh = settings.getByTitle("Refresh model list (also verifies credentials)");
    await refresh.click();
    await expect(settings.getByRole("status")).toHaveText(
      `The model list couldn't be updated and stays as it was. Reason: the provider passes requests on to ${other.origin}, and nothing was sent there`);
    await testInfo.attach("repaint-list", { body: await w.screenshot({ path: testInfo.outputPath("repaint-list.png") }), contentType: "image/png" });

    // AI Annotation: a provider that is being set up.
    await settings.getByRole("navigation").getByRole("button", { name: "AI Annotation" }).click();
    await settings.getByRole("button", { name: "Add new provider" }).click();
    const editor = w.getByRole("dialog", { name: "New Provider" });
    await editor.getByLabel("Type").selectOption("openai_compatible");
    await editor.getByLabel("Host URL").fill(`${service.origin}/v1`);
    await editor.getByLabel("API key").fill("e2e");
    const why = `The server passes requests on to ${other.origin}. Nothing was sent there. If the service has moved there, update its address.`;
    await editor.getByRole("button", { name: "Test connection" }).click();
    await expect(editor.getByText(why)).toHaveCount(1);
    await editor.getByTitle("Fetch model list from endpoint").click();
    await expect(editor.getByText(why)).toHaveCount(2);
    await testInfo.attach("annotation-draft", { body: await w.screenshot({ path: testInfo.outputPath("annotation-draft.png") }), contentType: "image/png" });

    // On the server itself a redirect is followed.
    leadsTo = null;
    await editor.getByRole("button", { name: "Test connection" }).click();
    await expect(editor.getByText("Reachable. Endpoint exposes 1 models.")).toBeVisible();
    expect(service.asked.at(-1)).toBe("GET /moved");
    await editor.getByRole("button", { name: "Cancel", exact: true }).click();
    await settings.getByRole("navigation").getByRole("button", { name: "AI Repaint" }).click();
    await refresh.click();
    await expect(settings.getByRole("combobox").locator("option")).toHaveText(["flux-2-pro"]);
    await expect(settings.getByRole("status")).toHaveCount(0);
    await w.keyboard.press("Escape");
    await expect(settings).toHaveCount(0);

    // A repaint: the photo doesn't go there either.
    leadsTo = other.origin;
    await w.evaluate(async () => {
      const rows = await window.mediaWorkspace.browseImages({ status: "all", limit: 20 });
      window.__afterframeTest.openEditor(rows.find((r) => r.asset_type !== "video"));
    });
    await waitForEditor(w, { preview: true });
    await pickTool(w, "repaint");
    await startRepaint(w, "warmer");
    const { status, error } = await repaintEnd(w);
    expect({ status, error }).toEqual({
      status: "failed",
      error: `OpenAI request failed: The server passes requests on to ${other.origin}. Nothing was sent there. If the service has moved there, update its address in Settings.`,
    });
    await expect(w.getByTitle(error, { exact: true })).toHaveText(error); // the page hears of it a moment later
    await testInfo.attach("repaint-failed", { body: await w.screenshot({ path: testInfo.outputPath("repaint-failed.png") }), contentType: "image/png" });
    expect(other.asked).toEqual([]);
  } finally {
    service.close();
    other.close();
    await closeApp(app, userDataDir);
  }
});
