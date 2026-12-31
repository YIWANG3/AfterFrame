const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { removeUnfinished } = require("./atomicReplace");
const { createSettingsStore, finishWrites, writeJsonAtomic } = require("./settingsStore");

async function withStore(run) {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "afterframe-settings-"));
  const appSettingsPath = path.join(root, "app", "settings.json");
  const errors = [];
  const store = createSettingsStore({
    getAppSettingsPath: () => appSettingsPath,
    logger: { error: (...args) => errors.push(args) },
  });
  try {
    await run({ root, appSettingsPath, store, errors });
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
}

test("concurrent app updates are serialized without losing fields", async () => {
  await withStore(async ({ store }) => {
    const first = store.updateAppSettings((current) => ({ ...current, locale: "zh-CN" }));
    const second = store.updateAppSettings((current) => ({ ...current, previews: { generateHd: true } }));
    const third = store.updateAppSettings((current) => ({ ...current, lastCatalogPath: "/library" }));
    await Promise.all([first, second, third]);

    assert.deepEqual(store.readAppSettings(), {
      locale: "zh-CN",
      previews: { generateHd: true },
      lastCatalogPath: "/library",
    });
  });
});

test("a rejected update does not poison later writes", async () => {
  await withStore(async ({ store, errors }) => {
    await assert.rejects(
      store.updateAppSettings(() => { throw new Error("broken mutation"); }),
      /broken mutation/,
    );
    await store.updateAppSettings((current) => ({ ...current, locale: "en" }));

    assert.equal(store.readAppSettings().locale, "en");
    assert.equal(errors.length, 1);
  });
});

test("catalog writes are isolated by catalog and preserve the version envelope", async () => {
  await withStore(async ({ root, store }) => {
    const firstCatalog = path.join(root, "one.afcatalog");
    const secondCatalog = path.join(root, "two.afcatalog");
    await Promise.all([
      store.updateCatalogSettings(firstCatalog, (current) => ({
        integrations: { ...(current.integrations || {}), watchedDirs: ["/one"] },
      })),
      store.updateCatalogSettings(secondCatalog, () => ({ integrations: { watchedDirs: ["/two"] } })),
    ]);

    assert.deepEqual(store.readCatalogSettings(firstCatalog), {
      version: 1,
      integrations: { watchedDirs: ["/one"] },
    });
    assert.deepEqual(store.readCatalogSettings(secondCatalog), {
      version: 1,
      integrations: { watchedDirs: ["/two"] },
    });
  });
});

test("successful writes leave no temporary files behind", async () => {
  await withStore(async ({ appSettingsPath, store }) => {
    await store.updateAppSettings(() => ({ locale: "en" }));
    const entries = await fs.promises.readdir(path.dirname(appSettingsPath));
    assert.deepEqual(entries, ["settings.json"]);
  });
});

// Refuses the first `times` renames, of a file that says `of`, as Windows does while something
// has the old file open.
function refuseRenames(t, times, of = "") {
  const { rename } = fs.promises;
  const refused = [];
  t.mock.method(fs.promises, "rename", async (from, to) => {
    if (refused.length < times && fs.readFileSync(from, "utf-8").includes(of)) {
      refused.push(from);
      throw Object.assign(new Error(`EPERM: operation not permitted, rename '${from}' -> '${to}'`), { code: "EPERM" });
    }
    return rename(from, to);
  });
  return refused;
}

test("a write that Windows refuses for a moment is not lost: something has the old file open", async (t) => {
  await withStore(async ({ appSettingsPath, store, errors }) => {
    await store.updateAppSettings(() => ({ locale: "en" }));
    const refused = refuseRenames(t, 2);
    await store.updateAppSettings((current) => ({ ...current, uiScale: 1.1 }));

    assert.equal(refused.length, 2);
    assert.deepEqual(store.readAppSettings(), { locale: "en", uiScale: 1.1 });
    assert.deepEqual(errors, []);
    assert.deepEqual(await fs.promises.readdir(path.dirname(appSettingsPath)), ["settings.json"]);
  });
});

test("a file's writes land in the order they were asked for, also where the first has to try again or fails", async (t) => {
  await withStore(async ({ appSettingsPath }) => {
    const written = () => JSON.parse(fs.readFileSync(appSettingsPath, "utf-8"));
    const refused = refuseRenames(t, 1, "first");
    await Promise.all([writeJsonAtomic(appSettingsPath, ["first"]), writeJsonAtomic(appSettingsPath, ["second"])]);
    assert.equal(refused.length, 1);
    assert.deepEqual(written(), ["second"]);

    const failing = {};
    failing.self = failing; // no JSON
    const [failed] = await Promise.allSettled([writeJsonAtomic(appSettingsPath, failing), writeJsonAtomic(appSettingsPath, ["third"])]);
    assert.equal(failed.status, "rejected");
    assert.deepEqual(written(), ["third"]);
  });
});

test("quitting while a write tries again leaves the last that was asked for, and no temporary file", async (t) => {
  await withStore(async ({ appSettingsPath }) => {
    const { rename } = fs.promises;
    let quit = false;
    let refused = 0;
    t.mock.method(fs.promises, "rename", async (from, to) => {
      if (quit) return rename(from, to);
      refused += 1;
      throw Object.assign(new Error("EPERM"), { code: "EPERM" });
    });
    const writing = Promise.allSettled([writeJsonAtomic(appSettingsPath, ["first"]), writeJsonAtomic(appSettingsPath, ["second"])]);
    while (!refused) await new Promise((resolve) => { setTimeout(resolve, 5); });

    removeUnfinished();
    finishWrites();
    assert.deepEqual(fs.readdirSync(path.dirname(appSettingsPath)), ["settings.json"]);
    assert.deepEqual(JSON.parse(fs.readFileSync(appSettingsPath, "utf-8")), ["second"]);
    quit = true;
    await writing;
  });
});

// The same with a file that is really open, as an antivirus or the app's own read has it.
test("on Windows a write goes through once the old file is let go of", { skip: process.platform !== "win32" }, async (t) => {
  await withStore(async ({ appSettingsPath, store }) => {
    await store.updateAppSettings(() => ({ locale: "en" }));
    const held = fs.openSync(appSettingsPath, "r");
    const { rename } = fs.promises;
    const refused = [];
    t.mock.method(fs.promises, "rename", async (from, to) => {
      try {
        return await rename(from, to);
      } catch (error) {
        if (!refused.length) fs.closeSync(held);
        refused.push(error.code);
        throw error;
      }
    });
    await store.updateAppSettings((current) => ({ ...current, uiScale: 1.1 }));
    assert.equal(refused[0], "EPERM");
    assert.deepEqual(store.readAppSettings(), { locale: "en", uiScale: 1.1 });
  });
});
