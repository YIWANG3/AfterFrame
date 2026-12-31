// The web shell's AI repaint: whose repaint a job is, one job at a time, and
// the list of a photo's repaints. Gemini is a stub.

import { resolveObjectURL } from "node:buffer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { activeRepaintJob, aiMethods } from "./ai";
import { ingestFile } from "./files";
import { sessionTokens } from "./state";

let gemini; // what Gemini answers with: a promise of a Response
let sent;   // the photos it was sent, by their bytes
beforeEach(() => {
  sent = [];
  sessionTokens.set("g", { token: "test" });
  vi.stubGlobal("createImageBitmap", async (blob) => {
    if (await blob.text() === "no picture") throw new DOMException("The source image could not be decoded.", "InvalidStateError");
    return { width: 64, height: 48, close() {} };
  });
  vi.stubGlobal("fetch", async (url, init) => {
    // A photo's own URL, with its name after the "#", which Node's fetch does not take.
    if (url.startsWith("blob:")) return new Response(resolveObjectURL(url.split("#")[0]));
    sent.push(atob(JSON.parse(init.body).contents[0].parts[1].inline_data.data));
    return gemini();
  });
  vi.stubGlobal("FileReader", class {
    async readAsDataURL(blob) {
      this.result = `data:${blob.type};base64,${btoa(await blob.text())}`;
      this.onload();
    }
  });
  gemini = answer("repainted");
});
afterEach(() => {
  sessionTokens.clear();
  vi.unstubAllGlobals();
});

const answer = (bytes) => async () => Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/jpeg", data: btoa(bytes) } }] } }] });
const photo = (name) => ingestFile(new File([name], name, { type: "image/jpeg" }));
const start = (origin, over = {}) => aiMethods.startAiRepaint({
  provider: "g", prompt: "warmer", sourcePath: origin.image_path, outputBasePath: origin.image_path, originAssetId: origin.asset_id, ...over,
});
const ended = async ({ jobId }) => {
  await vi.waitFor(async () => expect((await aiMethods.getAiRepaintStatus({ jobId })).running).toBe(false));
  return aiMethods.getAiRepaintStatus({ jobId });
};

it("a repaint made from a version is listed under the photo it is of, the newest first, each with its job", async () => {
  const shot = await photo("shot.jpg");
  const first = await start(shot);
  const { result } = await ended(first);
  // Made from the version in use, whose bytes are what is sent.
  const second = await start(shot, { sourcePath: result.output_path, prompt: "colder" });
  const { result: newer, origin } = await ended(second);
  expect(sent).toEqual(["shot.jpg", "repainted"]);
  expect(origin).toEqual({ assetId: shot.asset_id, path: shot.image_path });
  expect(newer.output_path).toMatch(/#\/shot_ai-repaint_/);

  const history = await aiMethods.listRepaintHistory(shot.image_path);
  expect(history.map((one) => [one.job_id, one.asset_id, one.prompt])).toEqual([
    [second.jobId, newer.asset_id, "colder"],
    [first.jobId, result.asset_id, "warmer"],
  ]);
  expect(history[0].finished_at).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/); // as the desktop's library tells it
  expect(await aiMethods.listRepaintHistory(result.output_path)).toEqual([]);
});

it("a start while another photo's repaint runs is answered with that one, and each job keeps its end", async () => {
  let finish;
  gemini = () => new Promise((resolve) => { finish = resolve; });
  const [one, other] = [await photo("one.jpg"), await photo("other.jpg")];
  const running = await start(one);
  expect(running.alreadyRunning).toBeUndefined();
  expect(await start(other)).toMatchObject({ jobId: running.jobId, alreadyRunning: true, origin: { assetId: one.asset_id } });
  expect(activeRepaintJob()).toMatchObject({ jobId: running.jobId, jobType: "ai_repaint", running: true, origin: { assetId: one.asset_id } });

  await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
  finish(await answer("no picture")());
  expect(await ended(running)).toMatchObject({ status: "failed", error: "Could not decode the generated image." });
  expect(activeRepaintJob()).toBeNull();

  gemini = answer("repainted");
  const next = await start(other);
  await ended(next);
  expect((await aiMethods.getAiRepaintStatus({ jobId: running.jobId })).status).toBe("failed");
  expect((await aiMethods.getAiRepaintStatus()).jobId).toBe(next.jobId);
  // An unknown id: no such job, as on the desktop.
  expect(await aiMethods.getAiRepaintStatus({ jobId: "gone" })).toMatchObject({ jobId: null, status: null });
});

it("a repaint Gemini refuses fails with what it says, not with the JSON that is in", async () => {
  const shot = await photo("refused.jpg");
  const refused = async (body) => {
    gemini = async () => new Response(body, { status: 429 });
    return (await ended(await start(shot))).error;
  };
  expect(await refused(JSON.stringify({ error: { code: 429, message: "Quota exceeded. Please retry in 12s.", status: "RESOURCE_EXHAUSTED" } }, null, 2)))
    .toBe("Gemini request failed: HTTP 429: Quota exceeded. Please retry in 12s.");
  for (const body of ["<html>Bad gateway</html>", "null", '{"error":{"code":429}}']) {
    expect(await refused(body)).toBe(`Gemini request failed: HTTP 429: ${body}`);
  }
});

it("a repaint whose answer breaks off says it may have been charged", async () => {
  const shot = await photo("shot.jpg");
  const whole = await answer("repainted")().then((response) => response.text());
  const cutOff = (end) => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode(whole.slice(0, 40))); end(controller); },
  }));
  for (const end of [(controller) => controller.error(new TypeError("network error")), (controller) => controller.close()]) {
    gemini = async () => cutOff(end);
    expect((await ended(await start(shot))).error).toBe("The picture may have been generated and charged, but it could not be received. "
      + "Gemini request failed: the connection broke off before the whole answer arrived.");
  }
  // Before a word of the answer: whether the request ever left, a browser doesn't say.
  gemini = async () => { throw new TypeError("Failed to fetch"); };
  expect((await ended(await start(shot))).error).toBe("If the request got through, the picture may have been generated and charged. "
    + "Gemini request failed: no answer arrived.");
  expect(sent).toHaveLength(3); // once for each
});

it("offers the models that draw pictures, of all that Google lists", async () => {
  const asked = [];
  vi.stubGlobal("fetch", async (url) => {
    asked.push(url);
    return Response.json({ models: [
      ["gemini-2.5-flash", "Gemini 2.5 Flash"],
      ["gemini-2.5-flash-image", "Nano Banana"],
      ["gemini-3-pro-image-preview", "Nano Banana Pro"],
      ["gemini-3-pro-image", "Nano Banana Pro"],
      ["gemini-nano-banana-2.1", "Nano Banana 2.1"],
      ["gemini-nano-banana-3", "Nano Banana 3"],
      ["imagen-4.0-generate-001", "Imagen 4", "predict"],
    ].map(([id, displayName, method = "generateContent"]) => ({ name: `models/${id}`, displayName, supportedGenerationMethods: [method] })) });
  });
  expect((await aiMethods.listAiModels("g")).map(({ id }) => id))
    .toEqual(["gemini-3-pro-image", "gemini-2.5-flash-image", "gemini-nano-banana-2.1", "gemini-nano-banana-3"]); // the default first
  // 50 come on a page unless more are asked for.
  expect(asked).toEqual([expect.stringMatching(/\/models\?pageSize=1000$/)]);
});

it("tells a size to the models that take one", async () => {
  const shot = await photo("sized.jpg");
  const send = globalThis.fetch;
  const told = {};
  vi.stubGlobal("fetch", async (url, init) => {
    const model = /models\/(.+):generateContent$/.exec(url)?.[1];
    if (model) told[model] = JSON.parse(init.body).generationConfig.imageConfig?.imageSize;
    return send(url, init);
  });
  for (const model of [null, "gemini-nano-banana-3", "gemini-nano-banana-2.1", "gemini-3.1-flash-image", "gemini-3.1-flash-lite-image", "gemini-2.5-flash-image"]) {
    expect((await ended(await start(shot, { model, resolution: "4k" }))).status).toBe("succeeded");
  }
  expect(told).toEqual({
    "gemini-3-pro-image": "4K", // the default
    "gemini-nano-banana-3": "4K", "gemini-nano-banana-2.1": "4K", "gemini-3.1-flash-image": "4K",
    // At 1K alone.
    "gemini-3.1-flash-lite-image": undefined, "gemini-2.5-flash-image": undefined,
  });
});

it("says why there is no list", async () => {
  expect(await aiMethods.listAiModels("nobody")).toEqual({ error: { reason: "noKey" } });
  const answers = [
    [() => Response.json({}, { status: 400 }), { reason: "key", status: 400 }],
    [() => Response.json({}, { status: 503 }), { reason: "refused", status: 503 }],
    [() => { throw new TypeError("Failed to fetch"); }, { reason: "offline" }],
    [() => Response.json({}, { status: 403 }), { reason: "refused", status: 403 }],
    [() => new Response("<html>"), { reason: "noList" }],
  ];
  for (const [answer, error] of answers) {
    vi.stubGlobal("fetch", async () => answer());
    expect(await aiMethods.listAiModels("g")).toEqual({ error });
  }
  // One that never answers is given up.
  vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
  vi.stubGlobal("fetch", (_url, { signal }) => (signal?.aborted ? Promise.reject(signal.reason) : new Promise(() => {})));
  expect(await aiMethods.listAiModels("g")).toEqual({ error: { reason: "offline" } });
});
