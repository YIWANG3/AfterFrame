import fs from "node:fs";
import { describe, expect, it } from "vitest";

// Include both sides independently so a missing file also fails the check.
const files = import.meta.glob([
  "./locales/*/*.json",
  "../../electron/i18n/locales/*/*.json",
  "../../features/*/renderer/locales/*.json",
], { eager: true, import: "default" });

function strings(object, prefix = "") {
  return Object.entries(object).flatMap(([key, value]) => {
    const path = prefix + key;
    return typeof value === "string" ? [[path, value]] : strings(value, path + ".");
  });
}

// i18next selects _one or _other in English. Chinese only needs _other,
// and falls back to the unsuffixed key when the text never varies.
function comparableKeys(entries, lang) {
  // Merging groups always involves at least two groups.
  const pluralOnly = ["people.mergeUnnamedPeopleTitle", "people.mergeUnnamedPetsTitle", "people.mergedCountToast"];
  const keys = new Set(entries.map(([key]) => key));
  for (const key of keys) {
    const base = key.replace(/_(one|other)$/, "");
    if (base === key) continue;
    if (lang === "en" && !pluralOnly.includes(base)) expect(keys, base).toContain(base + "_one");
    expect(keys, base).toContain(base + "_other");
  }
  return [...new Set([...keys].map((key) => key.replace(/_(one|other)$/, "")))].sort();
}

const invalidCopy = (value) => /——|\.afcatalog\s*文件(?!夹)/i.test(value);

describe("desktop translations", () => {
  const pairs = new Map();
  for (const [file, content] of Object.entries(files)) {
    const [, lang] = file.match(/\/locales\/(en|zh-CN)(?=\/|\.)/);
    const name = file.replace("/locales/" + lang, "/locales/{language}");
    if (!pairs.has(name)) pairs.set(name, {});
    pairs.get(name)[lang] = strings(content);
  }

  it("finds renderer, feature and native menu resources", () => {
    expect([...pairs.keys()].some((file) => file.startsWith("../../features/"))).toBe(true);
    expect(pairs.has("./locales/{language}/app.json")).toBe(true);
    expect(pairs.has("../../electron/i18n/locales/{language}/menu.json")).toBe(true);
  });

  for (const [name, pair] of pairs) {
    it(name, () => {
      expect(Object.keys(pair).sort()).toEqual(["en", "zh-CN"]);
      const zh = pair["zh-CN"];
      expect(comparableKeys(zh, "zh-CN")).toEqual(comparableKeys(pair.en, "en"));
      expect(zh.filter(([, value]) => invalidCopy(value)), "Use 文件夹 for .afcatalog and avoid ——").toEqual([]);
    });
  }

  // A key with no text is shown as itself. Looked up where the file's own hooks look: a text
  // in another group or file isn't found there either.
  it("has the text of each key named in the renderer's code", () => {
    const texts = new Map();
    for (const [name, pair] of pairs) {
      const [, id] = name.match(/features\/([^/]+)\//) ?? name.match(/^\.\/locales\/\{language\}\/(\w+)\.json$/) ?? [];
      if (id) texts.set(id, pair.en.map(([key]) => key));
    }
    // Whole, a plural or a platform's (key_other, key_web), or the group a "stats." + id or a list is in.
    const has = (space, key) => texts.get(space)?.some((text) => text === key || text.startsWith(key + "_") || text.startsWith(key.endsWith(".") ? key : key + "."));
    const missing = [];
    let looked = 0;
    for (const top of ["../", "../../features/"]) {
      const root = new URL(top, import.meta.url);
      for (const file of fs.readdirSync(root, { recursive: true })) {
        if (!/\.jsx?$/.test(file) || /\.test\.|testing\//.test(file)) continue;
        const code = fs.readFileSync(new URL(file.replaceAll("\\", "/"), root), "utf8");
        const places = [...code.matchAll(/useTranslation\((\[[^\]]*\]|"\w+")(?:, \{ keyPrefix: "([\w.]+)" \})?\)/g)]
          .flatMap(([, spaces, prefix]) => [...spaces.matchAll(/\w+/g)].map(([space]) => [space, prefix ? prefix + "." : ""]));
        if (places.length) places.push(...[...code.matchAll(/\bns: "(\w+)"/g)].map(([, space]) => [space, ""]));
        // A helper given its t may be given any.
        else places.push(...[...texts.keys()].map((space) => [space, ""]));
        for (const [, ...named] of code.matchAll(/\bt\(\s*(?:[^()"`]*\? )?"([\w.:]+)"(?:\s*:\s*"([\w.:]+)")?/g)) {
          for (const key of named.filter(Boolean)) {
            looked += 1;
            const [name, space] = key.split(":").reverse();
            if (!(space ? has(space, name) : places.some(([own, prefix]) => has(own, prefix + name)))) missing.push(`${file}: ${key}`);
          }
        }
      }
    }
    expect(looked).toBeGreaterThan(2000);
    expect(missing).toEqual([]);
  });

  // What the sidecar answers with, shown by its code alone: nothing in the renderer names it.
  it.each([
    ["nav", "reference", "reference_image.py", /"error": "(\w+)"/g],
    ["app", "sources", "external/sync.py", /(?:SourceError\(|"error": |if "locked" in str\(exc\) else )"(\w+)"/g],
  ])("has the text of each error of the sidecar's (%s: %s)", (file, group, source, codes) => {
    const code = fs.readFileSync(new URL(`../../../../services/sidecar/src/media_workspace/${source}`, import.meta.url), "utf8");
    const said = new Set([...code.matchAll(codes)].map(([, name]) => `${group}.${name}`));
    expect(said.size).toBeGreaterThan(2);
    for (const lang of ["en", "zh-CN"]) {
      const keys = pairs.get(`./locales/{language}/${file}.json`)[lang].map(([key]) => key);
      expect(keys, lang).toEqual(expect.arrayContaining([...said]));
    }
  });

  // Settings › Watermark sends the user into the editor by the names that stand there, all of
  // them in the frame's panel.
  it.each(["en", "zh-CN"])("sends to the frame's panel for the author, templates and logos (%s)", (lang) => {
    const of = (file) => Object.fromEntries(pairs.get(`./locales/{language}/${file}.json`)[lang]);
    const [settings, editor] = [of("settings"), of("editor")];
    for (const [key, names] of [
      ["watermark.profileSubtitle", ["rail.frame", "frame.info", "text.tokens.author"]],
      ["watermark.templatesSubtitle", ["rail.frame", "border.saveTemplate", "frame.templates"]],
      ["watermark.logosSubtitle", ["rail.frame", "frame.info", "frame.myLogo"]],
    ]) {
      for (const name of names) expect(settings[key], name).toContain(editor[name]);
      expect(settings[key]).not.toContain(editor["layers.artboard"]);
    }
  });

  // Where a job is looked at, paused or stopped is the panel ActivityCenter opens, by the
  // title that stands on it.
  it.each(["en", "zh-CN"])("calls the panel of running jobs by its title (%s)", (lang) => {
    const of = (file) => Object.fromEntries(pairs.get(`./locales/{language}/${file}.json`)[lang]);
    const title = of("nav")["activity.title"];
    for (const [file, keys] of [
      ["annotation", ["consent.busy", "consent.sampleFailed", "consent.hide"]],
      ["nav", ["semantic.observing", "semantic.paused", "semantic.background"]],
      ["settings", ["semantic.running", "annotation.importPolicy.stop", "library.colorsRunning", "people.indexSubtitle"]],
    ]) {
      const copy = of(file);
      for (const key of keys) expect(copy[key], key).toContain(title);
    }
  });

  // What a request to an AI service carries (annotation.py, annotate()): said in Settings as
  // in the dialog that asks. The web version sends no coordinates.
  it.each([["en", "GPS coordinates"], ["zh-CN", "GPS 坐标"]])("says wherever photos are sent that their coordinates go too (%s)", (lang, coordinates) => {
    const of = (file) => Object.fromEntries(pairs.get(`./locales/{language}/${file}.json`)[lang]);
    const [settings, annotation] = [of("settings"), of("annotation")];
    for (const copy of [settings["annotation.calloutBody"], settings["annotation.importPolicy.privacy"], annotation["consent.privacy"]]) {
      expect(copy).toContain(coordinates);
    }
    for (const copy of [settings["annotation.calloutBody_web"], annotation["consent.webPrivacy"]]) expect(copy).not.toContain(coordinates);
  });

  // Folders are the ones on disk, which are not annotated as one; collections are.
  it.each([["en", "folder"], ["zh-CN", "文件夹"]])("doesn't call the collection that is annotated a folder (%s)", (lang, folder) => {
    expect(Object.fromEntries(pairs.get("./locales/{language}/annotation.json")[lang])["consent.collection"]).not.toContain(folder);
  });

  it("rejects incomplete plural forms and Chinese copy mistakes", () => {
    expect(() => comparableKeys([["files_other"]], "en")).toThrow();
    expect(() => comparableKeys([["files_one"]], "zh-CN")).toThrow();
    expect(invalidCopy("照片——详情")).toBe(true);
    expect(invalidCopy("打开 .afcatalog 文件。")).toBe(true);
    expect(invalidCopy("打开 .afcatalog 文件夹，保留原始文件。")).toBe(false);
  });
});
