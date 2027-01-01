// An import writes several files, one after the other, while the app can be used.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { refuseReads } = require("../../shared/fixtures/refuseReads.cjs");
const { writeJsonAtomic } = require("../settingsStore");
const { buildBundle } = require("../settingsTransfer");
const { activeAnnotationProvider } = require("../../shared/annotationProviders.mjs");
const { register } = require("./settingsTransfer");

const template = (id) => ({ id, kind: "layers", name: id, layers: [] });

async function withImport(t, sections, settings = {}, local = {}, styles = null) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-transfer-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "from.afsettings");
  const { bundle } = await buildBundle({ settings, styles, frameTemplates: [template("user:imported")], sections, includeSecrets: false, decryptToken: () => null });
  fs.writeFileSync(file, JSON.stringify(bundle));
  const handlers = {};
  const during = { settings: async () => {} };
  register({
    app: { getVersion: () => "0", getPath: () => directory }, ipcMain: { handle: (name, run) => { handlers[name] = run; } },
    dialog: { showOpenDialog: async () => ({ filePaths: [file] }), showSaveDialog: async () => ({ filePath: path.join(directory, "to.afsettings") }) }, getMainWindow: () => null,
    getAppSettingsPath: () => path.join(directory, "settings.json"), readAppSettings: () => ({}),
    updateAppSettings: async (change) => { const next = change(local); during.saved = next; await during.settings(); return next; },
    tokens: { decryptToken: () => null, setStoredProviderConfig: async () => {}, isEncryptionAvailable: () => true },
    locale: { applyLocale: async () => {} },
  });
  const { importId } = await handlers["settings:import-inspect"]();
  return {
    directory, templatesPath: path.join(directory, "frame-templates.json"), stylesPath: path.join(directory, "ai-styles.json"), during,
    exported: (of) => handlers["settings:export"](null, { sections: of }),
    apply: () => handlers["settings:import-apply"](null, { importId, sections }),
  };
}

test("a template saved while the settings are imported is kept", async (t) => {
  const { templatesPath, during, apply } = await withImport(t, ["watermark"]);
  await writeJsonAtomic(templatesPath, { version: 1, templates: [template("user:a")] });
  during.settings = () => writeJsonAtomic(templatesPath, { version: 1, templates: [template("user:b"), template("user:a")] });
  const { error } = await apply();
  assert.equal(error, undefined);
  const { templates } = JSON.parse(fs.readFileSync(templatesPath, "utf-8"));
  assert.deepEqual(templates.map(({ id }) => id).sort(), ["user:a", "user:b", "user:imported"]);
});

test("a style added and one deleted while the settings are imported stay so", async (t) => {
  const { stylesPath, during, apply } = await withImport(t, ["repaint"], {}, {}, [style("imported")]);
  await writeJsonAtomic(stylesPath, [style("a"), style("b")]);
  during.settings = () => writeJsonAtomic(stylesPath, [style("b"), style("c")]);
  const { error } = await apply();
  assert.equal(error, undefined);
  assert.deepEqual(idsOf(fs.readFileSync(stylesPath, "utf-8")), ["b", "c", "imported"]);
});

test("the templates and the styles are read, and backed up, only where they are imported", async (t) => {
  const { readFileSync } = fs;
  const { copyFile } = fs.promises;
  const given = await withImport(t, ["general"], { previews: { generateHd: true } });
  for (const file of [given.templatesPath, given.stylesPath]) fs.writeFileSync(file, "{}");
  const read = [];
  t.mock.method(fs, "readFileSync", (file, ...rest) => { read.push(path.basename(String(file))); return readFileSync(file, ...rest); });
  t.mock.method(fs.promises, "copyFile", (file, ...rest) => { read.push(path.basename(String(file))); return copyFile(file, ...rest); });
  const { error } = await given.apply();
  assert.equal(error, undefined);
  assert.ok(!read.includes("frame-templates.json") && !read.includes("ai-styles.json"));
});

test("an imported model, retired or not, is no permission to annotate imports with the one in its place", async (t) => {
  const { createHash } = require("node:crypto");
  const service = (model) => createHash("sha256").update(JSON.stringify(["mine", "openai", model, null, null])).digest("hex");
  const settings = (model, receipts) => ({
    aiAnnotation: { providers: [{ id: "mine", type: "openai", model }], activeProviderId: "mine" },
    annotationImportApprovals: receipts,
  });
  for (const [local, allowed, after] of [
    ["gpt-6-sol", "gpt-4o", "gpt-4o"], // paused as another was picked: still is
    ["gpt-6-sol", "gpt-6-luna", null], // so is one for the model in its place
    ["gpt-6-luna", "gpt-6-luna", "gpt-6-luna"], // what the import makes of it is what was allowed
    ["gpt-4.1", "gpt-4.1", "gpt-6-luna"], // not replaced yet by this start
  ]) {
    const { during, apply } = await withImport(t, ["annotation"], settings("gpt-4o"), settings(local, { library: { id: "a", service: service(allowed) } }));
    const { error } = await apply();
    assert.equal(error, undefined);
    assert.equal(during.saved.aiAnnotation.providers[0].model, "gpt-6-luna");
    assert.deepEqual(during.saved.annotationImportApprovals, { library: { id: "a", service: after && service(after) } }, local);
  }
});

test("settings from before the provider list bring in no permission either", async (t) => {
  const { createHash } = require("node:crypto");
  const service = (model) => createHash("sha256").update(JSON.stringify(["openai", "openai", model, null, null])).digest("hex");
  const receipts = { library: { id: "a", service: service("gpt-4o") } };
  for (const [imported, local, model, after] of [
    ["gpt-4o", "gpt-6-sol", "gpt-6-luna", "gpt-4o"],
    ["gpt-6-sol", "gpt-4o", "gpt-6-sol", "gpt-6-luna"], // what it was allowed for before the import
  ]) {
    const { during, apply } = await withImport(t, ["annotation"], { aiAnnotation: { provider: "openai", model: imported } },
      { aiAnnotation: { provider: "openai", model: local }, annotationImportApprovals: receipts });
    const { error } = await apply();
    assert.equal(error, undefined);
    assert.equal(activeAnnotationProvider(during.saved.aiAnnotation).model, model);
    assert.deepEqual(during.saved.annotationImportApprovals, { library: { id: "a", service: service(after) } });
  }
});

test("a service the import starts to use again has no permission from before", async (t) => {
  const { createHash } = require("node:crypto");
  const service = createHash("sha256").update(JSON.stringify(["mine", "openai", "gpt-6-luna", null, null])).digest("hex");
  const settings = (model, receipts) => ({
    aiAnnotation: { providers: [{ id: "mine", type: "openai", model }], activeProviderId: null }, annotationImportApprovals: receipts,
  });
  const { during, apply } = await withImport(t, ["annotation"], settings("gpt-4o"), settings("gpt-6-luna", { library: { id: "a", service } }));
  const { error } = await apply();
  assert.equal(error, undefined);
  assert.equal(activeAnnotationProvider(during.saved.aiAnnotation).model, "gpt-6-luna");
  assert.deepEqual(during.saved.annotationImportApprovals, { library: { id: "a", service: null } });
});

test("a service that isn't in use comes in without permission for the model in its retired one's place", async (t) => {
  const { createHash } = require("node:crypto");
  const service = (model) => createHash("sha256").update(JSON.stringify(["mine", "openai", model, null, null])).digest("hex");
  const settings = (model, receipts) => ({
    aiAnnotation: { providers: [{ id: "mine", type: "openai", model }, { id: "other", type: "ollama", model: "llava" }], activeProviderId: "other" },
    annotationImportApprovals: receipts,
  });
  const receipts = { library: { id: "a", service: service("gpt-6-luna") } };
  for (const [local, after, second] of [["gpt-6-sol", null], ["gpt-6-luna", service("gpt-6-luna")], ["gpt-6-sol", null, "gpt-6-luna"]]) {
    const here = settings(local, receipts);
    // Of two with one id, only the first is ever used.
    if (second) here.aiAnnotation.providers.push({ id: "mine", type: "openai", model: second });
    const { during, apply } = await withImport(t, ["annotation"], settings("gpt-4o"), here);
    const { error } = await apply();
    assert.equal(error, undefined);
    assert.equal(during.saved.aiAnnotation.activeProviderId, "other");
    assert.deepEqual(during.saved.annotationImportApprovals, { library: { id: "a", service: after } }, local);
  }
});

const style = (id) => ({ id, name: id, prompt: id });
// Not as the app writes them: written again, they would be other bytes.
const STYLES = JSON.stringify([style("a"), style("b")]);
const idsOf = (text) => JSON.parse(text).map(({ id }) => id);

test("styles that can't be read for a moment are kept in an import", async (t) => {
  const { stylesPath, apply } = await withImport(t, ["repaint"], {}, {}, [style("imported")]);
  await fs.promises.writeFile(stylesPath, STYLES);
  // The copy kept of it is a read too, and the first.
  const { copyFile } = fs.promises;
  const copies = [];
  t.mock.method(fs.promises, "copyFile", async (from, to) => {
    copies.push(to);
    if (copies.length === 1) throw Object.assign(new Error("EBUSY: resource busy or locked, copyfile"), { code: "EBUSY" });
    return copyFile(from, to);
  });
  const held = refuseReads(t, stylesPath, { refused: (n) => n === 1 });
  const { error } = await apply();
  assert.equal(error, undefined);
  assert.equal(held.reads, 4); // refused; to see that it can be read; as the settings are changed; to change it
  assert.deepEqual(idsOf(await fs.promises.readFile(stylesPath, "utf-8")), ["a", "b", "imported"]);
  assert.equal(await fs.promises.readFile(copies.at(-1), "utf-8"), STYLES);
});

test("where the styles can't be read nothing is imported, and trying again keeps them all", async (t) => {
  const { stylesPath, during, apply } = await withImport(t, ["repaint", "watermark"], {}, {}, [style("imported")]);
  await fs.promises.writeFile(stylesPath, STYLES);
  t.mock.method(console, "error", () => {});
  const held = refuseReads(t, stylesPath);
  assert.equal((await apply()).error, "failed");
  assert.equal(during.saved, undefined);
  assert.equal(await fs.promises.readFile(stylesPath, "utf-8"), STYLES);
  held.release();
  const { error } = await apply();
  assert.equal(error, undefined);
  assert.deepEqual(idsOf(await fs.promises.readFile(stylesPath, "utf-8")), ["a", "b", "imported"]);
});

test("nothing is imported where a list can't be read any more as the settings are changed", async (t) => {
  const { templatesPath, stylesPath, during, apply } = await withImport(t, ["repaint", "watermark"], {}, {}, [style("imported")]);
  await writeJsonAtomic(templatesPath, { version: 1, templates: [template("user:a")] });
  await fs.promises.writeFile(stylesPath, STYLES);
  t.mock.method(console, "error", () => {});
  refuseReads(t, templatesPath, { refused: (n) => n > 1 });
  assert.equal((await apply()).error, "failed");
  assert.equal(during.saved, undefined);
  assert.equal(await fs.promises.readFile(stylesPath, "utf-8"), STYLES);
});

test("an export is not made without the styles it can't read", async (t) => {
  const { directory, stylesPath, exported } = await withImport(t, ["general"], { previews: { generateHd: true } });
  const to = path.join(directory, "to.afsettings");
  await fs.promises.writeFile(stylesPath, STYLES);
  t.mock.method(console, "error", () => {});
  const held = refuseReads(t, stylesPath);
  assert.equal((await exported(["repaint"])).error, "failed");
  assert.ok(!fs.existsSync(to));
  assert.equal((await exported(["watermark"])).error, undefined, "one without styles needs none");
  held.release();
  assert.equal((await exported(["repaint"])).error, undefined);
  assert.deepEqual(JSON.parse(fs.readFileSync(to, "utf-8")).sections.repaint.styles.map(({ id }) => id), ["a", "b"]);
});
