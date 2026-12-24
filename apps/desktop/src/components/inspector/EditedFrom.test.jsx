import i18next from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { beforeAll, describe, expect, it } from "vitest";
import en from "../../i18n/locales/en/inspector.json";
import zh from "../../i18n/locales/zh-CN/inspector.json";
import EditedFrom from "./EditedFrom";

const i18n = i18next.createInstance();
beforeAll(() => i18n.use(initReactI18next).init({
  lng: "en", resources: { en: { inspector: en }, "zh-CN": { inspector: zh } }, interpolation: { escapeValue: false }, react: { useSuspense: false },
}));

const ORIGINAL = { asset_id: "s1", name: "IMG_1234.CR3", slice: null };
const EDITS = { word: null, via: null, primary: "original", canEditOriginal: true, relinks: null };
const html = (props) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><EditedFrom source={ORIGINAL} state={EDITS} {...props} /></I18nextProvider>);
// A row as it reads, and its buttons: *the one that stands out*, (one that can't be pressed).
const read = (props) => {
  const markup = html(props);
  const buttons = [...markup.matchAll(/<button([^>]*data-primary[^>]*)>/g)].map(([, attributes]) => {
    const label = /aria-label="([^"]*)"/.exec(attributes)[1];
    const named = attributes.includes('data-primary="true"') ? `*${label}*` : label;
    return / disabled=""/.test(attributes) ? `(${named})` : named;
  });
  const line = markup.split("data-primary")[0].replace(/<button[^>]*$/, "").replace(/<[^>]*>/g, "|").replace(/\|+/g, "|");
  return [line.slice(1, -1), ...buttons];
};

describe("the row in both languages", () => {
  it.each([
    ["en", ["Edited from |IMG_1234.CR3|Original changed", "*Edit This File*", "Edit from Original"]],
    ["zh-CN", ["由 |IMG_1234.CR3| 编辑而来|原图换过", "*编辑这个文件*", "从原图再次编辑"]],
  ])("%s", async (language, expected) => {
    await i18n.changeLanguage(language);
    expect(read({ state: { word: "sourceChanged", primary: "file", canEditOriginal: true } })).toEqual(expected);
    await i18n.changeLanguage("en");
  });
});

it("has the two buttons in one place whatever the word, and Relink in the original's", () => {
  const from = "Edited from |IMG_1234.CR3|";
  expect(read({})).toEqual([from.slice(0, -1), "Edit This File", "*Edit from Original*"]);
  expect(read({ state: { word: "offline", primary: "original", canEditOriginal: false } })).toEqual([`${from}Original offline`, "Edit This File", "(*Edit from Original*)"]);
  const missing = { word: "missing", primary: "relink", canEditOriginal: false };
  expect(read({ state: missing })).toEqual([`${from}Original missing`, "Edit This File", "*Relink*"]);
  expect(read({ state: missing, relinking: true })).toEqual([`${from}Original missing`, "Edit This File", "(*Relinking…*)"]);
  // As wide as the button it stands for.
  expect(html({ state: missing })).toMatch(/<span class="invisible[^"]*">Edit from Original<\/span>/);
  expect(read({ state: { word: null, primary: null, canEditOriginal: false } })).toEqual([from.slice(0, -1)]);
});

it("has the word of the picture the edit is on, where that is one made of the original", async () => {
  const word = (via) => read({ state: { ...EDITS, word: "missing", via, primary: "relink" } })[0].split("|").at(-1);
  const words = () => [null, "repaint", "flatten"].map(word);
  expect(words()).toEqual(["Original missing", "Repaint missing", "New version missing"]);
  await i18n.changeLanguage("zh-CN");
  expect(words()).toEqual(["原图缺失", "重绘缺失", "新版本缺失"]);
  await i18n.changeLanguage("en");
});

it("names the original only as a link where the library has it", () => {
  const link = /data-testid="inspector-edited-from-original"/;
  expect(html({})).toMatch(link);
  const gone = { asset_id: null, name: "IMG_1234.CR3", slice: null };
  expect(html({ source: gone })).not.toMatch(link);
  expect(read({ source: gone })[0]).toBe("Edited from |IMG_1234.CR3");
  expect(read({ source: { ...gone, name: null } })[0]).toBe("Edited from |Unknown");
});
