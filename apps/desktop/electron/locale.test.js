const test = require("node:test");
const assert = require("node:assert/strict");
const { createLocale } = require("./locale");

function setup(initial, getSystemLanguage) {
  let settings = initial;
  const handlers = new Map();
  const sync = new Map();
  const changes = [];
  const locale = createLocale({
    ipcMain: { handle: (c, fn) => handlers.set(c, fn), on: (c, fn) => sync.set(c, fn) },
    readAppSettings: () => settings,
    getSystemLanguage,
    updateAppSettings: async (mutate) => { settings = mutate(settings); return settings; },
    onChange: (lng) => changes.push(lng),
  });
  return { locale, handlers, sync, changes, settings: () => settings };
}

test("uses the saved choice or English if system language is unavailable", () => {
  assert.equal(setup({ locale: "zh-CN" }).locale.current(), "zh-CN");
  assert.equal(setup({ locale: "fr" }).locale.current(), "en");
  assert.equal(setup({}).locale.current(), "en");
  assert.equal(setup({}, () => { throw new Error("unavailable"); }).locale.current(), "en");
});

test("automatic detection uses the language regardless of region and leaves settings untouched", () => {
  for (const tag of ["zh", "zh-CN", "zh-Hans-US", "zh-Hant-HK", "ZH_TW", "zh_SG.UTF-8"]) {
    const { locale, sync, settings } = setup({ theme: "light" }, () => tag);
    const event = {};
    sync.get("app:get-locale")(event);
    assert.equal(event.returnValue, "zh-CN", tag);
    assert.equal(locale.current(), "zh-CN", tag);
    assert.deepEqual(settings(), { theme: "light" });
  }
  for (const tag of ["en-CN", "ja-JP", "fr", "", undefined, "zho"]) {
    assert.equal(setup({}, () => tag).locale.current(), "en", tag);
  }
  assert.equal(setup({ locale: "fr" }, () => "zh-CN").locale.current(), "zh-CN");
});

test("the system is read once per launch and selecting the detected language pins it", async () => {
  let reads = 0;
  const { locale, settings } = setup({}, () => { reads++; return "en-US"; });
  assert.equal(reads, 0);
  assert.equal(locale.current(), "en");
  assert.equal(locale.current(), "en");
  assert.equal(reads, 1);
  await locale.applyLocale("en");
  assert.equal(settings().locale, "en");
  const nextLaunch = setup(settings(), () => { reads++; return "zh-CN"; });
  assert.equal(nextLaunch.locale.current(), "en");
  assert.equal(reads, 1);
});

test("app:set-locale persists, notifies (menu rebuild) and answers the new value; unsupported values change nothing", async () => {
  const { locale, handlers, sync, changes, settings } = setup({ locale: "en" });
  assert.equal(await handlers.get("app:set-locale")({}, "zh-CN"), "zh-CN");
  assert.equal(locale.current(), "zh-CN");
  assert.equal(settings().locale, "zh-CN");
  assert.deepEqual(changes, ["zh-CN"]);
  assert.equal(await locale.applyLocale("de"), "zh-CN");
  assert.deepEqual(changes, ["zh-CN"]);
  const event = {};
  sync.get("app:get-locale")(event);
  assert.equal(event.returnValue, "zh-CN", "the synchronous read the preload makes at startup");
});
