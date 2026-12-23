// The names of the photo's versions, in both languages: each way one is made has its own, with
// which one it is of those.

import { describe, expect, it } from "vitest";
import en from "../../../i18n/locales/en/editor.json";
import zh from "../../../i18n/locales/zh-CN/editor.json";
import { versionNameOf } from "./versionNames";

const word = (strings) => (key, values = {}) => key.split(".").reduce((now, part) => now?.[part], strings)
  .replace(/{{(\w+)}}/g, (_, name) => values[name]);

describe("a version of the photo", () => {
  it("is called by how it was made and which one of those it is, the original so", () => {
    const names = (strings) => [
      { via: null, number: 1 }, { via: "repaint", number: 1 }, { via: "flatten", number: 1 }, { via: "repaint", number: 12 },
    ].map((row) => versionNameOf(row, word(strings)));
    expect(names(en)).toEqual(["Original", "Repaint 1", "New version 1", "Repaint 12"]);
    expect(names(zh)).toEqual(["原图", "重绘 1", "新版本 1", "重绘 12"]);
  });
});
