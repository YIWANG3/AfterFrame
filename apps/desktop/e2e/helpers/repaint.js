// A stand-in for an image provider, served on localhost, for the specs of AI Repaint. The
// app's own mock provider copies what it is sent, so it can't show that the picture changed,
// nor another shape, a failure, or an answer that takes its time. This one is the "OpenAI
// Compatible" type (services/sidecar's ai_repaint.py, run_openai_repaint) and answers what
// the spec tells it to: the job, the sidecar and the catalog are the app's, it costs
// nothing, and nothing leaves the machine.

const http = require("node:http");
const sharp = require("sharp");
const { expect } = require("@playwright/test");
const { dismissToasts } = require("./app");
const { DISCS } = require("./parity");

/**
 * A picture to answer with, encoded, of any shape: the discs of parity's writeBlocks at the
 * same fractions of it, so that discShift tells how far it is shown from where the photo
 * was, on a `ground` that is darker than a photo of writeBlocks is anywhere, so that a pixel
 * tells which of the two it is of. It has no EXIF, as a provider's has none.
 */
async function repaintPicture({ width = 1536, height = 1024, ground = [20, 40, 120], format = "png" } = {}) {
  const radius = Math.min(width, height) * 0.06;
  const discs = DISCS.map(({ at: [fx, fy], rgb }) => `<circle cx="${fx * width}" cy="${fy * height}" r="${radius}" fill="rgb(${rgb})"/>`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="rgb(${ground})"/>${discs.join("")}</svg>`;
  return sharp(Buffer.from(svg)).removeAlpha().toFormat(format).toBuffer();
}

/**
 * The provider. `answer(next)`, once for each repaint to come and in their order, says what
 * it gets: the bytes of a picture, bytes that are none, an empty buffer for an answer with
 * no picture in it, { status, message } for an HTTP error, { cutOff } for an answer with that
 * picture whose connection is gone halfway, or { link, breaks } for a link to the picture,
 * whose download breaks off that many times first. A repaint nothing was said for gets an
 * error that says so. Between `hold()` and `release()` a repaint that was asked for waits for
 * its answer. `requests` is what was sent, in order: { picture, prompt, size }, the picture as
 * the bytes of its file. `fetched` is how many times the link was followed.
 * `models` is what it lists from now on: their ids, or an HTTP error as above.
 * `listings()` says how many times it was asked for them.
 */
function fakeRepaintProvider() {
  let models = ["gpt-image-1"];
  let listings = 0;
  const requests = [];
  const answers = [];
  let held = null;
  let linked = null;
  let fetched = 0;

  const server = http.createServer(async (req, res) => {
    const json = (body, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    // Said to be whole, and half of it sent.
    const half = (body, type) => {
      res.writeHead(200, { "content-type": type, "content-length": body.length });
      res.write(body.subarray(0, body.length >> 1), () => res.destroy());
    };
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const route = `${req.method} ${req.url}`;
    if (route === "GET /v1/models") {
      listings += 1;
      if (Array.isArray(models)) json({ data: models.map((id) => ({ id })) });
      else json({ error: { message: models.message } }, models.status);
    } else if (route === "POST /v1/images/edits") {
      const form = await new Response(Buffer.concat(chunks), { headers: { "content-type": req.headers["content-type"] } }).formData();
      // Of several images the first is the photo, the others are style references.
      requests.push({
        picture: Buffer.from(await form.get("image[]").arrayBuffer()), prompt: form.get("prompt"), size: form.get("size"),
      });
      const next = answers.shift() ?? { status: 500, message: "the spec gave no answer for this repaint" };
      await held?.promise;
      if (next.cutOff) half(Buffer.from(JSON.stringify({ data: [{ b64_json: next.cutOff.toString("base64") }] })), "application/json");
      else if (next.link) {
        linked = { ...next };
        json({ data: [{ url: `http://${req.headers.host}/linked.png` }] });
      } else if (Buffer.isBuffer(next)) json({ data: [{ b64_json: next.toString("base64") }] });
      else json({ error: { message: next.message } }, next.status);
    } else if (route === "GET /linked.png" && linked) {
      fetched += 1;
      if (linked.breaks > 0) {
        linked.breaks -= 1;
        half(linked.link, "image/png");
      } else {
        res.writeHead(200, { "content-type": "image/png" });
        res.end(linked.link);
      }
    } else {
      json({ error: { message: `no route ${route}` } }, 404);
    }
  });

  const hold = () => { held ??= Promise.withResolvers(); };
  const release = () => { held?.resolve(); held = null; };
  // After each test, whatever became of it: a job left running is what every Generate after
  // it is answered with (electron/tasks.js). And the next one starts from nothing.
  const settle = async (window) => {
    release();
    await expect.poll(async () => (await latestRepaint(window)).running, { timeout: 30_000 }).toBe(false);
    answers.length = 0;
    requests.length = 0;
    linked = null;
    fetched = 0;
  };
  const close = () => { release(); server.close(); };
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({
      baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
      requests, get fetched() { return fetched; }, answer: (next) => { answers.push(next); }, hold, release, settle, close,
      models: (next) => { models = next; }, listings: () => listings,
    }));
  });
}

/** Adds the provider to the app and makes it the one in use, with the calls the settings
 *  make. Before the AI Repaint page is opened, which reads the providers as it opens. */
async function addRepaintProvider(window, { baseUrl }) {
  await window.evaluate(async (url) => {
    await window.mediaWorkspace.setAiProviderToken("p_fake", JSON.stringify({ token: "e2e", base_url: url }));
    await window.mediaWorkspace.updateAiPreferences({
      kind: "add", provider: { id: "p_fake", type: "openai_compatible", name: "Fake (local)" }, activate: true,
    });
  }, baseUrl);
}

// The app's word on the repaint started last: { jobId, status, running, result, error, … }.
const latestRepaint = (window) => window.evaluate(() => window.mediaWorkspace.getAiRepaintStatus());
const generateButton = (window) => window.getByRole("button", { name: "Generate", exact: true });

/** Types the prompt in the AI Repaint page, which is open, and presses Generate: back once the job
 *  is there, which repaintEnd is about. */
async function startRepaint(window, prompt) {
  const { jobId: before } = await latestRepaint(window);
  await dismissToasts(window); // the "Saved" card of a repaint before lies over the button
  await window.getByPlaceholder("Enter a one-time prompt...").fill(prompt);
  await generateButton(window).click();
  // A status that could not be read has no jobId (electron/ipc/guard.js).
  await expect.poll(async () => (await latestRepaint(window)).jobId ?? before, { timeout: 15_000 }).not.toBe(before);
}

/** The repaint that was started last once it is over, as the app gives it: its `status` is
 *  "succeeded", with `result.output_path` and `.asset_id`, or "failed", with `error`. */
async function repaintEnd(window) {
  let job;
  await expect.poll(async () => {
    job = await latestRepaint(window);
    return Boolean(job.jobId) && !job.running;
  }, { timeout: 30_000 }).toBe(true);
  return job;
}

/** A repaint from the prompt to its end, once its page has heard of it too, which is up
 *  to 1.5 s later: repaintEnd's job. */
async function repaint(window, prompt) {
  await startRepaint(window, prompt);
  const job = await repaintEnd(window);
  await expect(generateButton(window)).toBeVisible({ timeout: 10_000 });
  return job;
}

module.exports = { repaintPicture, fakeRepaintProvider, addRepaintProvider, startRepaint, repaintEnd, repaint };
