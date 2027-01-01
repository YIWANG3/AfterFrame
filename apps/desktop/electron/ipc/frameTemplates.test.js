// The list of the user's templates is read, changed and written whole.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { refuseReads } = require("../../shared/fixtures/refuseReads.cjs");
const sharp = require("../sharp");
const { personalLogosIn, register } = require("./frameTemplates");

test("the list is the last that was asked for; one that can't be read is an error, not an empty list to be saved over it", async (t) => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-templates-"));
  t.after(() => fs.rmSync(userData, { recursive: true, force: true }));
  const handlers = {};
  register({ app: { getPath: () => userData }, ipcMain: { handle: (name, run) => { handlers[name] = run; } }, readAppSettings: () => ({}) });
  const list = async () => (await handlers["app:frame-templates"]()).map(({ id }) => id);

  assert.deepEqual(await list(), [], "none yet");
  await handlers["app:save-frame-templates"](null, [{ id: "user:a", name: "A", kind: "layers", layers: [] }]);
  assert.deepEqual(await list(), ["user:a"]);

  // One that is being written is there already.
  const saving = handlers["app:save-frame-templates"](null, ["user:b", "user:a"].map((id) => ({ id, name: id, kind: "layers", layers: [] })));
  assert.deepEqual(await list(), ["user:b", "user:a"]);
  await saving;
  assert.deepEqual(await list(), ["user:b", "user:a"]);

  const { readFileSync } = fs;
  t.mock.method(fs, "readFileSync", (file, ...rest) => {
    if (path.basename(String(file)) === "frame-templates.json") throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
    return readFileSync(file, ...rest);
  });
  await assert.rejects(list(), { code: "EBUSY" });
});

// Three logos, in a manifest that is not as the app writes it: written again, it would be other bytes.
function withLogos(t, kinds = { kind: "custom" }) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-logos-"));
  t.after(() => fs.rmSync(userData, { recursive: true, force: true }));
  const file = path.join(userData, "afterframe", "personal-logos.json");
  const pictures = path.join(userData, "afterframe", "personal-logos");
  fs.mkdirSync(pictures, { recursive: true });
  const saved = JSON.stringify({ version: 1, logos: ["a", "b", "c"].map((id) => ({ id, name: id, file: `${id}.png`, ...kinds })) });
  fs.writeFileSync(file, saved);
  for (const id of ["a", "b", "c"]) fs.writeFileSync(path.join(pictures, `${id}.png`), id);
  const svg = path.join(userData, "mark.svg");
  fs.writeFileSync(svg, '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="10"/></svg>');

  let settings = {};
  const handlers = {};
  register({
    app: { getPath: () => userData }, ipcMain: { handle: (name, run) => { handlers[name] = run; } }, sharp,
    readAppSettings: () => settings, updateAppSettings: async (change) => { settings = await change(settings); },
  });
  const call = (name, ...args) => handlers[`app:${name}`](null, ...args);
  return {
    userData, file, pictures, saved, svg, call, settings: () => settings,
    names: async () => (await call("personal-logos")).logos.map(({ name }) => name),
    onDisk: () => fs.promises.readFile(file, "utf-8"),
  };
}

test("my logos that can't be read for a moment are changed all the same", async (t) => {
  const { file, call, names } = withLogos(t);
  const held = refuseReads(t, file, { refused: (n) => n === 1 });
  await call("rename-personal-logo", "a", "Signature");
  assert.equal(held.reads, 2);
  assert.deepEqual(await names(), ["Signature", "b", "c"]);
});

test("my logos that can't be read are left as they are, and the next change is made to all of them", async (t) => {
  const { userData, file, pictures, saved, svg, call, settings, names, onDisk } = withLogos(t);
  const held = refuseReads(t, file);
  t.mock.method(console, "error", () => {});
  const busy = { code: "EBUSY" };
  await assert.rejects(call("rename-personal-logo", "a", "Signature"), busy);
  await assert.rejects(call("delete-personal-logo", "a"), busy);
  assert.equal((await call("import-personal-logo", svg)).error, "failed");
  assert.equal(await onDisk(), saved);
  assert.deepEqual(fs.readdirSync(pictures).sort(), ["a.png", "b.png", "c.png"]);
  // The choice of one is a setting, made all the same; that it is a camera's logo isn't noted.
  t.mock.method(console, "warn", () => {});
  assert.deepEqual((await call("set-brand-logo", "canon", "a")).brandLogos, { canon: "a" });
  assert.deepEqual(settings().watermarkProfile.brandLogos, { canon: "a" });
  assert.equal(await onDisk(), saved);
  // Who only shows them, or draws with them, is not stopped.
  assert.deepEqual(await names(), []);
  assert.deepEqual(personalLogosIn(userData), []);

  held.release();
  assert.ok((await call("import-personal-logo", svg)).logo);
  await call("rename-personal-logo", "a", "Signature");
  await call("delete-personal-logo", "b");
  await call("set-brand-logo", "canon", "c");
  assert.deepEqual(await names(), ["Signature", "c", "mark"]);
  assert.deepEqual(personalLogosIn(userData).map(({ kind, brand }) => brand ?? kind), ["custom", "canon", "custom"]);
});

test("of two choices of a brand's logo the later one stays, also where the first has to wait for my logos", async (t) => {
  const { file, call, settings } = withLogos(t);
  refuseReads(t, file, { refused: (n) => n < 3 });
  const first = call("set-brand-logo", "canon", "a");
  await call("set-brand-logo", "canon", null);
  await first;
  assert.deepEqual(settings().watermarkProfile.brandLogos, {});
});

test("changes to my logos at the same time are all made", async (t) => {
  const { svg, call, names } = withLogos(t);
  await Promise.all([
    call("import-personal-logo", svg), call("rename-personal-logo", "a", "Signature"), call("delete-personal-logo", "b"),
  ]);
  assert.deepEqual(await names(), ["Signature", "c", "mark"]);
});

test("logos from before there were kinds are shown with theirs, also where that can't be written", async (t) => {
  const { file, saved, call, onDisk } = withLogos(t, {});
  const held = refuseReads(t, file, { refused: (n) => n > 1 });
  const kinds = async () => (await call("personal-logos")).logos.map(({ id, kind }) => `${id} ${kind}`);
  assert.deepEqual(await kinds(), ["a custom", "b custom", "c custom"]);
  assert.equal(await onDisk(), saved);
  held.release();
  assert.deepEqual(await kinds(), ["a custom", "b custom", "c custom"]);
  assert.deepEqual(JSON.parse(await onDisk()).logos.map(({ kind }) => kind), ["custom", "custom", "custom"]);
});
