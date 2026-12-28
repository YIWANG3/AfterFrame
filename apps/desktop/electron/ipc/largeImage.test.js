const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const { register, textureInfo } = require("./largeImage");

const IMAGE = { surface: Buffer.alloc(8), width: 6000, height: 4000, orientation: 6, layout: 1, profile: 0, codedWidth: 6000, codedHeight: 4000, hdr: false, peak: 1 };

// A decoder that answers when told to, and a sharedTexture that keeps count.
function setup({ allow = async () => true, platform = "darwin", arch = "arm64", loadAddon, send = async () => {}, addonPath = "large-image.node" } = {}) {
  const handlers = new Map(), decoding = [], sent = [], released = [];
  let references = 0;
  const addon = {
    decode: (request) => new Promise((resolve, reject) => decoding.push({ request, resolve, reject })),
    release: (surface) => released.push(surface),
    headroom: (window) => (window.toString() === "the window" ? 3.2 : 0),
  };
  const sharedTexture = {
    importSharedTexture: ({ textureInfo: info, allReferencesReleased }) => {
      references += 1;
      return { info, release: () => { references -= 1; }, done: allReferencesReleased };
    },
    sendSharedTexture: async (options, token) => { sent.push({ token, texture: options.importedSharedTexture, frame: options.frame }); await send(); },
  };
  const sender = Object.assign(new EventEmitter(), { id: 1, mainFrame: {}, isDestroyed: () => false });
  const { available } = register({
    ipcMain: { handle: (name, fn) => handlers.set(name, fn) }, media: { isAllowedMediaPathLoaded: allow }, sharedTexture,
    BrowserWindow: { fromWebContents: (contents) => (contents === sender ? { getNativeWindowHandle: () => Buffer.from("the window") } : null) },
    addonPath, platform, arch, loadAddon: loadAddon || (() => addon),
    // The app's looks off the main thread; here at once, so that one turn of
    // the loop (settled) brings the open to its decode.
    statFile: async (file) => fs.statSync(file),
  });
  const event = { sender, senderFrame: sender.mainFrame };
  return {
    open: (token, path = __filename) => handlers.get("app:large-image-open")(event, { token, path }),
    cancel: (token) => handlers.get("app:large-image-cancel")(event, token),
    handlers, decoding, sent, released, sender, event, available, references: () => references,
  };
}
const settled = () => new Promise((resolve) => { setImmediate(resolve); });

test("a decoded photo is sent to the page that asked, under its token, and then let go of", async () => {
  const { open, decoding, sent, released, event, references } = setup();
  const answer = open("a");
  await settled();
  assert.deepEqual(decoding[0].request, { path: __filename, maxEdge: 16384, hdr: false });
  decoding[0].resolve(IMAGE);
  assert.deepEqual(await answer, { width: 6000, height: 4000, orientation: 6, hdr: false, peak: 1 });
  assert.equal(sent[0].token, "a");
  assert.equal(sent[0].frame, event.senderFrame);
  assert.equal(references(), 0);
  // The surface itself is given back when the page is done with the frame.
  assert.equal(released.length, 0);
  sent[0].texture.done();
  assert.deepEqual(released, [IMAGE.surface]);
});

test("the texture says which layout and colour space it is in", () => {
  assert.deepEqual(textureInfo({ ...IMAGE, layout: 0, profile: 1, codedWidth: 6016 }), {
    pixelFormat: "nv12",
    colorSpace: { primaries: "p3", transfer: "srgb", matrix: "smpte170m", range: "limited" },
    codedSize: { width: 6016, height: 4000 }, visibleRect: { x: 0, y: 0, width: 6000, height: 4000 },
    handle: { ioSurface: IMAGE.surface },
  });
  assert.deepEqual(textureInfo({ ...IMAGE, profile: 2 }).colorSpace, { primaries: "adobe-rgb", transfer: "gamma22", matrix: "rgb", range: "full" });
  const half = textureInfo({ ...IMAGE, layout: 2, profile: 1 });
  assert.equal(half.pixelFormat, "rgbaf16");
  assert.deepEqual(half.colorSpace, { primaries: "p3", transfer: "linear", matrix: "rgb", range: "full" });
});

test("a page on an HDR display is given the highlights, and told how bright they are", async () => {
  const { handlers, event, decoding } = setup();
  const answer = handlers.get("app:large-image-open")(event, { token: "a", path: __filename, hdr: true });
  await settled();
  assert.equal(decoding[0].request.hdr, true);
  decoding[0].resolve({ ...IMAGE, layout: 2, hdr: true, peak: 4.5 });
  assert.deepEqual(await answer, { width: 6000, height: 4000, orientation: 6, hdr: true, peak: 4.5 });
});

test("how bright the display goes is asked of the window's; 1 where there is nothing to ask", () => {
  const here = setup();
  assert.equal(here.handlers.get("app:large-image-headroom")(here.event), 3.2);
  assert.equal(here.handlers.get("app:large-image-headroom")({ sender: {} }), 1);
  const elsewhere = setup({ platform: "win32" });
  assert.equal(elsewhere.handlers.get("app:large-image-headroom")(elsewhere.event), 1);
});

test("one decodes at a time; of those waiting only the newest is decoded", async () => {
  const { open, decoding } = setup();
  const first = open("a"), second = open("b"), third = open("c");
  await settled();
  assert.equal(await second, null);
  assert.equal(decoding.length, 1);
  decoding[0].resolve(null);
  assert.equal(await first, null);
  await settled();
  assert.equal(decoding.length, 2);
  decoding[1].resolve(IMAGE);
  assert.equal((await third).width, 6000);
});

test("a request cancelled while it waits isn't decoded, and while it decodes isn't sent", async () => {
  const { open, cancel, decoding, sent, released } = setup();
  const first = open("a"), second = open("b");
  await settled();
  assert.equal(cancel("b"), true);
  assert.equal(await second, null);
  assert.equal(cancel("a"), true);
  decoding[0].resolve(IMAGE);
  assert.equal(await first, null);
  assert.equal(sent.length, 0);
  assert.equal(decoding.length, 1);
  assert.deepEqual(released, [IMAGE.surface]);
  assert.equal(cancel("a"), false);
});

test("a path outside the allowlist, or not a file, is refused before anything is decoded", async () => {
  const outside = setup({ allow: async () => false });
  assert.equal(await outside.open("a"), null);
  assert.equal(outside.decoding.length, 0);
  const folder = setup();
  assert.equal(await folder.open("a", __dirname), null);
  assert.equal(await folder.open("b", "/nowhere/at/all.jpg"), null);
  assert.equal(folder.decoding.length, 0);
});

test("only the page itself may ask, and only with a token and a path", async () => {
  const { handlers, event, decoding } = setup();
  const open = handlers.get("app:large-image-open");
  assert.equal(await open({ ...event, senderFrame: {} }, { token: "a", path: __filename }), null);
  assert.equal(await open(event, { token: "", path: __filename }), null);
  assert.equal(await open(event, { token: "a" }), null);
  assert.equal(decoding.length, 0);
});

test("the page is offered the methods only where the addon is there to load", () => {
  assert.equal(setup({ addonPath: __filename }).available, true);
  for (const options of [{ platform: "win32" }, { arch: "x64" }]) {
    assert.equal(setup({ addonPath: __filename, ...options }).available, false);
  }
  // A build that leaves it out.
  assert.equal(setup({ addonPath: "/nowhere/large-image.node" }).available, false);
});

test("elsewhere, and without the addon, the answer is null", async () => {
  const load = () => { throw new Error("not built"); };
  for (const options of [{ platform: "win32" }, { arch: "x64" }, { loadAddon: load }]) {
    assert.equal(await setup(options).open("a"), null);
  }
});

test("a hand-over that fails lets go of the texture and answers null; the next one is decoded", async () => {
  let fail = true;
  const { open, decoding, references } = setup({ send: async () => { if (fail) throw new Error("timeout"); } });
  const first = open("a");
  await settled();
  decoding[0].resolve(IMAGE);
  assert.equal(await first, null);
  assert.equal(references(), 0);
  fail = false;
  const second = open("b");
  await settled();
  decoding[1].resolve(IMAGE);
  assert.equal((await second).height, 4000);
});

test("a page that goes away drops what it waited for", async () => {
  const { open, decoding, sender, released } = setup();
  const first = open("a"), second = open("b");
  await settled();
  sender.emit("destroyed");
  assert.equal(await second, null);
  decoding[0].resolve(IMAGE);
  assert.equal(await first, null);
  assert.deepEqual(released, [IMAGE.surface]);
});
