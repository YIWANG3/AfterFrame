// The onboarding's titles have a font cut down to basic Latin and their own
// Chinese characters. One that is missing would be drawn in another font, in the middle of a title:
// run scripts/onboarding-fonts.py again after changing them.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import titles from "../assets/fonts/onboarding/titles.json";

const read = (file) => readFileSync(new URL(file, import.meta.url), "utf8");

const has = new Set();
for (const [, ranges] of read("../index.css").matchAll(/fonts\/onboarding\/[^;]+;\s*unicode-range: ([^;]+);/g)) {
  for (const range of ranges.split(",")) {
    const [from, to = from] = range.trim().slice(2).split("-").map((hex) => parseInt(hex, 16));
    for (let code = from; code <= to; code += 1) has.add(String.fromCodePoint(code));
  }
}

it.each(["en", "zh-CN"])("has every character of the titles in %s", (locale) => {
  const words = JSON.parse(read(`../i18n/locales/${locale}/app.json`));
  for (const key of titles) {
    const title = key.split(".").reduce((part, name) => part?.[name], words);
    expect(title, key).toBeTruthy();
    expect([...title].filter((character) => !has.has(character)), key).toEqual([]);
  }
});

it("knows every title set in it", () => {
  const used = ["FirstRunSetup", "WelcomeOverlay", "SampleCatalogBanner", "AnalysisOffer"]
    .reduce((sum, name) => sum + read(`./${name}.jsx`).split("chalk-title").length - 1, 0);
  expect(used).toBe(4);
});
