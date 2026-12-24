// The detection of a photo's subjects, answered by the spec: the main process asks it instead
// of the macOS tool, which finds what it finds, and not on every machine.

const { expect } = require("@playwright/test");

const DETECT = "workspace:sticker-detect";

/**
 * From now on each question waits for its answer; with `found`, that is the answer to each, at
 * once. An answer is what the tool's is: { scratchDir, instances: [{ index, absolutePath, width,
 * height, bbox: { x, y, w, h } }] }, the subjects' PNGs where the app may read them.
 * → asked(): the picture that is to be looked at (the bytes of a PNG), once there is a question
 *   answer(found): the answer to it
 *   ask(): has the macOS tool itself answer it. → what it found
 */
async function standInForDetect(app, found = null) {
  await app.evaluate(({ ipcMain }, { channel, always }) => {
    const real = ipcMain._invokeHandlers.get(channel);
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, (...given) => always ?? new Promise((resolve) => {
      globalThis.__detection = {
        png: Buffer.from(given[1].pngBytes).toString("base64"),
        answer(what) {
          globalThis.__detection = null;
          resolve(what);
        },
        real: () => real(...given),
      };
    }));
  }, { channel: DETECT, always: found });
  const isAsked = () => expect.poll(() => app.evaluate(() => !!globalThis.__detection), { timeout: 20_000 }).toBe(true);
  return {
    async asked() {
      await isAsked();
      return Buffer.from(await app.evaluate(() => globalThis.__detection.png), "base64");
    },
    async answer(what) {
      await isAsked();
      await app.evaluate((_electron, answer) => globalThis.__detection.answer(answer), what);
    },
    async ask() {
      await isAsked();
      return app.evaluate(async () => {
        const { answer, real } = globalThis.__detection;
        const what = await real();
        answer(what);
        return what;
      });
    },
  };
}

module.exports = { standInForDetect };
