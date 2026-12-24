// What a step asks for and makes, counted from outside the app, so that a build is measured
// as it is: the requests of the page to the main process by channel, the chunks loaded, the
// LUTs' thumbnails and the pictures graded, the renders of the LUT list's cells, the sets of
// template thumbnails and the layer rows' pictures made, and the stage's draws. Most are the
// same number each time, where milliseconds are not.

// Asked by a timer of the app's own, whatever is done (a dev run's look at its sources).
const POLLED = ["app:dev-staleness"];
// A thumbnail's pixels are at most 280 × 280 (lutThumb.js); a preview's, megabytes.
const THUMB_BYTES = 280 * 280 * 4;

// Gives what tallied() counts with.
async function installTally(app, window) {
  // A page's own resource timing has none of the files of a page opened from the disk.
  const loaded = new Set();
  window.on("request", (request) => {
    const file = request.url().split(/[?#]/)[0].split("/").pop();
    if (/\.(js|css)$/.test(file)) loaded.add(file);
  });
  await app.evaluate(({ ipcMain }) => {
    const asked = globalThis.__asked = {};
    const handlers = ipcMain._invokeHandlers;
    const { get } = handlers;
    // Electron looks a request's handler up once for each request.
    handlers.get = function (channel) {
      asked[channel] = (asked[channel] ?? 0) + 1;
      return get.call(this, channel);
    };
  });
  await window.evaluate((thumbBytes) => {
    const tally = window.__tally = { lutThumbs: 0, lutGrades: 0, lutCellRenders: 0, frameThumbs: 0, layerThumbs: 0, draws: 0 };
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...rest) {
      if (message?.type === "apply") tally[(message.buffer?.byteLength ?? 0) <= thumbBytes ? "lutThumbs" : "lutGrades"] += 1;
      return post.call(this, message, ...rest);
    };
    // React writes an element's props on its node as it is made and after each render of it
    // that is committed, under a key of its own. An accessor there for buttons, which a LUT's
    // cell is, sees each one.
    const key = [...document.querySelectorAll("#root *")].flatMap(Object.keys).find((k) => k.startsWith("__reactProps$"));
    if (!key) throw new Error("tally: React's props are not on the page's nodes: a cell's renders can't be counted");
    const kept = Symbol("props");
    Object.defineProperty(HTMLButtonElement.prototype, key, {
      get() { return this[kept]; },
      set(props) {
        if (props && "data-lut-cell" in props) tally.lutCellRenders += 1;
        this[kept] = props;
      },
    });
  }, THUMB_BYTES);
  return { app, window, loaded };
}

// Asked again where the answer was lost: V8 may collect the promise Playwright waits for.
async function askedSoFar(app) {
  for (let tries = 3; ; tries -= 1) {
    try {
      return await app.evaluate(() => ({ ...globalThis.__asked }));
    } catch (error) {
      if (tries === 1 || !/context was destroyed/.test(error.message)) throw error;
    }
  }
}

// The editor's own counts go on from one opening to the next; with it closed they can't be
// asked for, and are what they last were.
const read = async ({ app, window, loaded }) => ({
  asked: await askedSoFar(app),
  ...(await window.evaluate(() => {
    const [api, tally] = [window.__afterframeTest, window.__tally];
    tally.frameThumbs = api.getFrameThumbsMade?.() ?? tally.frameThumbs;
    tally.layerThumbs = api.getLayerThumbsMade?.() ?? tally.layerThumbs;
    tally.draws = api.getPlanCanvas?.().draws ?? tally.draws;
    return { ...tally };
  })),
  chunks: [...loaded],
});

// The least a file's name says of what is in it: without the hash of its content.
const chunkName = (file) => file.replace(/-[\w-]{8}(?=\.\w+$)/, "");

// What fn gives (`out`) and what was counted meanwhile: `asked` by channel, only what was;
// `askedAll` of them together; `chunks`, those that were not loaded before, by name.
async function tallied(tally, fn) {
  const a = await read(tally);
  const out = await fn();
  const b = await read(tally);
  const asked = Object.fromEntries(Object.entries(b.asked).map(([k, n]) => [k, n - (a.asked[k] ?? 0)]).filter(([k, n]) => n > 0 && !POLLED.includes(k)).sort());
  return {
    out,
    counts: {
      askedAll: Object.values(asked).reduce((sum, n) => sum + n, 0), asked,
      chunks: b.chunks.filter((file) => !a.chunks.includes(file)).map(chunkName).sort(),
      ...Object.fromEntries(["frameThumbs", "layerThumbs", "lutThumbs", "lutGrades", "lutCellRenders", "draws"].map((k) => [k, b[k] - a[k]])),
    },
  };
}

module.exports = { installTally, tallied };
