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

  // Settings › Watermark sends the user into the editor by the names that stand there, all in
  // the artboard's panel; the insert bar's Frame leads to none of them.
  it.each(["en", "zh-CN"])("sends to the artboard's panel for the author and for templates (%s)", (lang) => {
    const of = (file) => Object.fromEntries(pairs.get(`./locales/{language}/${file}.json`)[lang]);
    const [settings, editor] = [of("settings"), of("editor")];
    for (const [key, names] of [
      ["watermark.profileSubtitle", ["frame.add", "frame.info", "text.tokens.author"]],
      ["watermark.templatesSubtitle", ["frame.templates", "border.saveTemplate"]],
    ]) {
      for (const name of names) expect(settings[key]).toContain(editor[name]);
      expect(settings[key]).not.toContain(`${editor["insert.frame"]} ›`);
    }
  });

  it("rejects incomplete plural forms and Chinese copy mistakes", () => {
    expect(() => comparableKeys([["files_other"]], "en")).toThrow();
    expect(() => comparableKeys([["files_one"]], "zh-CN")).toThrow();
    expect(invalidCopy("照片——详情")).toBe(true);
    expect(invalidCopy("打开 .afcatalog 文件。")).toBe(true);
    expect(invalidCopy("打开 .afcatalog 文件夹，保留原始文件。")).toBe(false);
  });
});
