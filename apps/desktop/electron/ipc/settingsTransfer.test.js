// An import writes several files, one after the other, while the app can be used.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { writeJsonAtomic } = require("../settingsStore");
const { buildBundle } = require("../settingsTransfer");
const { register } = require("./settingsTransfer");

const template = (id) => ({ id, kind: "layers", name: id, layers: [] });

async function withImport(t, sections, settings = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-transfer-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "from.afsettings");
  const { bundle } = await buildBundle({ settings, frameTemplates: [template("user:imported")], sections, includeSecrets: false, decryptToken: () => null });
  fs.writeFileSync(file, JSON.stringify(bundle));
  const handlers = {};
  const during = { settings: async () => {} };
  register({
    app: { getVersion: () => "0" }, ipcMain: { handle: (name, run) => { handlers[name] = run; } },
    dialog: { showOpenDialog: async () => ({ filePaths: [file] }) }, getMainWindow: () => null,
    getAppSettingsPath: () => path.join(directory, "settings.json"), readAppSettings: () => ({}),
    updateAppSettings: async (change) => { const next = change({}); await during.settings(); return next; },
    tokens: { decryptToken: () => null, setStoredProviderConfig: async () => {}, isEncryptionAvailable: () => true },
    locale: { applyLocale: async () => {} },
  });
  const { importId } = await handlers["settings:import-inspect"]();
  return { templatesPath: path.join(directory, "frame-templates.json"), during, apply: () => handlers["settings:import-apply"](null, { importId, sections }) };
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

test("the templates are read only where they are imported", async (t) => {
  const { readFileSync } = fs;
  const given = await withImport(t, ["general"], { previews: { generateHd: true } });
  const read = [];
  t.mock.method(fs, "readFileSync", (file, ...rest) => { read.push(path.basename(String(file))); return readFileSync(file, ...rest); });
  const { error } = await given.apply();
  assert.equal(error, undefined);
  assert.ok(!read.includes("frame-templates.json"));
});
