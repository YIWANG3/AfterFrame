const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { removeUnfinished } = require("./atomicReplace");
const { changeList, createSettingsStore, finishWrites, writeJsonAtomic } = require("./settingsStore");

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
    for (const folder of [firstCatalog, secondCatalog]) fs.mkdirSync(folder);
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

// Refuses to read `files` until released (or `times` times), as Windows does while another
// program has them locked. Look at them with fs.promises meanwhile.
function refuseReads(t, files, code, times = Infinity) {
  const { readFileSync } = fs;
  const held = { refused: 0, release: () => { times = 0; } };
  t.mock.method(fs, "readFileSync", (file, ...rest) => {
    if (files.includes(file) && held.refused < times) {
      held.refused += 1;
      throw Object.assign(new Error(`${code}: resource busy or locked, open '${file}'`), { code });
    }
    return readFileSync(file, ...rest);
  });
  return held;
}

// The app's settings and a library's, each with its file and how it is changed.
const bothSettings = ({ root, appSettingsPath, store }) => {
  const catalog = path.join(root, "one.afcatalog");
  fs.mkdirSync(catalog, { recursive: true });
  return [
    { file: appSettingsPath, update: store.updateAppSettings, read: store.readAppSettings },
    {
      file: path.join(catalog, "settings.json"),
      update: (change) => store.updateCatalogSettings(catalog, change),
      read: () => store.readCatalogSettings(catalog),
    },
  ];
};
async function put(file, text) {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  await fs.promises.writeFile(file, text);
}
// Not as the store writes it: written again, it would be other bytes.
const SAVED = '{"version":1,  "theme":"dark","aiProviders":{"openai":{"token":"sealed"}}}';

for (const code of ["EBUSY", "EPERM"]) {
  test(`settings that can't be read for a moment (${code}) are changed all the same`, async (t) => {
    await withStore(async (made) => {
      for (const { file, update } of bothSettings(made)) {
        await put(file, SAVED);
        const held = refuseReads(t, [file], code, 1);
        await update((current) => ({ ...current, locale: "en" }));
        assert.equal(held.refused, 1);
        assert.deepEqual(JSON.parse(await fs.promises.readFile(file, "utf-8")), { ...JSON.parse(SAVED), locale: "en" });
        t.mock.restoreAll();
      }
      assert.deepEqual(made.errors, []);
    });
  });

  test(`settings that can't be read (${code}) are left as they are, and the next change is made to all of them`, async (t) => {
    await withStore(async (made) => {
      const both = bothSettings(made);
      for (const { file } of both) await put(file, SAVED);
      const held = refuseReads(t, both.map(({ file }) => file), code);
      await Promise.all(both.map(async ({ file, update }) => {
        let asked = false;
        await assert.rejects(update((current) => { asked = true; return { ...current, locale: "en" }; }), { code });
        assert.equal(asked, false);
        assert.equal(await fs.promises.readFile(file, "utf-8"), SAVED);
        assert.deepEqual(await fs.promises.readdir(path.dirname(file)), ["settings.json"]);
      }));
      assert.equal(made.errors.length, 2);

      held.release();
      for (const { update, read } of both) {
        await update((current) => ({ ...current, locale: "zh-CN" }));
        assert.deepEqual(read(), { ...JSON.parse(SAVED), locale: "zh-CN" });
      }
      assert.equal(made.errors.length, 2);
    });
  });
}

test("a change that waits at a quit, for its file to be read or for the one before it, is made then, once", async (t) => {
  await withStore(async (made) => {
    for (const { file, update } of bothSettings(made)) {
      let asked = [];
      const add = (name) => (current) => {
        asked.push(name);
        return { ...current, changes: [...(current.changes || []), name] };
      };
      // As main.js does on will-quit.
      const quit = () => {
        removeUnfinished();
        finishWrites();
        const names = fs.readdirSync(path.dirname(file));
        return { asked: [...asked], names };
      };
      const written = async () => JSON.parse(await fs.promises.readFile(file, "utf-8"));
      await put(file, SAVED);
      const held = refuseReads(t, [file], "EBUSY");
      let changing = Promise.allSettled([update(add("first")), update(add("second"))]);
      while (!held.refused) await new Promise((resolve) => { setTimeout(resolve, 5); });
      assert.deepEqual(quit(), { asked: [], names: ["settings.json"] });
      assert.equal(await fs.promises.readFile(file, "utf-8"), SAVED, "still not to be read: left as it is");
      held.release();
      assert.deepEqual(quit(), { asked: ["first", "second"], names: ["settings.json"] });
      assert.deepEqual(await written(), { ...JSON.parse(SAVED), changes: ["first", "second"] });
      await changing; // no quit here: made again
      t.mock.restoreAll();

      // The first is being written, the second waits for it.
      await put(file, SAVED);
      asked = [];
      const refused = refuseRenames(t, 2);
      changing = Promise.allSettled([update(add("first")), update(add("second"))]);
      while (!refused.length) await new Promise((resolve) => { setTimeout(resolve, 5); });
      assert.deepEqual(asked, ["first"]);
      assert.deepEqual(quit(), { asked: ["first", "second"], names: ["settings.json"] });
      assert.deepEqual(await written(), { ...JSON.parse(SAVED), changes: ["first", "second"] });
      await changing;
      t.mock.restoreAll();
    }
  });
});

test("a library that went away is not made anew by a change to its settings, nor by one that waited", async (t) => {
  await withStore(async (made) => {
    const [, { file, update, read }] = bothSettings(made);
    const folder = path.dirname(file);
    const change = (name) => assert.rejects(update((current) => ({ ...current, [name]: true })), { code: "ENOENT" });
    await put(file, SAVED);
    const held = refuseReads(t, [file], "EBUSY", 1);
    const changing = Promise.all([change("first"), change("second")]);
    while (!held.refused) await new Promise((resolve) => { setImmediate(resolve); });
    await fs.promises.rename(folder, `${folder}-away`);
    await changing;
    await change("third");
    assert.equal(fs.existsSync(folder), false);

    await fs.promises.rename(`${folder}-away`, folder);
    assert.deepEqual(read(), JSON.parse(SAVED));
    await update((current) => ({ ...current, locale: "en" }));
    assert.deepEqual(read(), { ...JSON.parse(SAVED), locale: "en" });
  });
});

test("a change answers at once: a promise is refused, and nothing is written", async () => {
  await withStore(async (made) => {
    for (const { file, update } of bothSettings(made)) {
      await put(file, SAVED);
      await assert.rejects(update(async (current) => current), TypeError);
      assert.equal(await fs.promises.readFile(file, "utf-8"), SAVED);
    }
  });
});

test("settings that are not there yet, or are no JSON, start from nothing", async () => {
  await withStore(async (made) => {
    for (const { file, update, read } of bothSettings(made)) {
      for (const text of [null, "", '{"theme":"da', "[1]"]) {
        await fs.promises.rm(file, { force: true });
        if (text !== null) await put(file, text);
        assert.deepEqual(read(), {});
        let from = null;
        await update((current) => { from = { ...current }; return { ...current, version: 1, locale: "en" }; });
        assert.deepEqual(from, {});
        assert.deepEqual(read(), { version: 1, locale: "en" });
      }
    }
    assert.deepEqual(made.errors, []);
  });
});

test("who only looks at the app's settings while they can't be read sees what they last said", async (t) => {
  await withStore(async ({ appSettingsPath, store }) => {
    await put(appSettingsPath, SAVED);
    let held = refuseReads(t, [appSettingsPath], "EBUSY");
    assert.deepEqual(store.readAppSettings(), {}, "at the start: nothing is known, and nothing fails");
    held.release();
    assert.deepEqual(store.readAppSettings(), JSON.parse(SAVED));
    await store.updateAppSettings((current) => ({ ...current, lutFolders: ["/one"] }));

    t.mock.restoreAll();
    held = refuseReads(t, [appSettingsPath], "EBUSY");
    assert.deepEqual(store.readAppSettings(), { ...JSON.parse(SAVED), lutFolders: ["/one"] });
    assert.equal(held.refused, 1);
    held.release();
    await fs.promises.rm(appSettingsPath);
    assert.deepEqual(store.readAppSettings(), {});
  });
});

test("a list kept in a file is changed one change at a time, and one that fails stops none", async (t) => {
  await withStore(async ({ root }) => {
    const file = path.join(root, "list.json");
    const saved = '{"version":1,  "list":["a"]}';
    const add = (name) => changeList(file, ({ list = [], ...rest }) => ({ ...rest, list: [...list, name] }));
    const onDisk = async () => JSON.parse(await fs.promises.readFile(file, "utf-8"));
    await put(file, saved);

    let held = refuseReads(t, [file], "EBUSY");
    await assert.rejects(add("b"), { code: "EBUSY" });
    assert.equal(await fs.promises.readFile(file, "utf-8"), saved);
    held.release();

    const answers = await Promise.allSettled([
      add("c"),
      changeList(file, () => { throw new Error("no change"); }),
      add("d"),
      changeList(file, async () => ({ list: [] })),
      add("e"),
    ]);
    assert.deepEqual(answers.map(({ status }) => status), ["fulfilled", "rejected", "fulfilled", "rejected", "fulfilled"]);
    assert.deepEqual(await onDisk(), { version: 1, list: ["a", "c", "d", "e"] });

    // At a quit those that wait are made, as the settings' are.
    held = refuseReads(t, [file], "EBUSY");
    const waiting = Promise.allSettled([add("f"), add("g")]);
    while (!held.refused) await new Promise((resolve) => { setTimeout(resolve, 5); });
    held.release();
    finishWrites();
    assert.deepEqual(await onDisk(), { version: 1, list: ["a", "c", "d", "e", "f", "g"] });
    await waiting; // no quit here: made again

    await fs.promises.rm(file);
    await add("h");
    assert.deepEqual(await onDisk(), { list: ["h"] });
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
