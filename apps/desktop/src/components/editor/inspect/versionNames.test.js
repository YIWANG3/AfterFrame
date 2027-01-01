// The names of the photo's versions, in both languages: each way one is made has its own, with
// which one it is of those; a repaint that only the library has goes by when it was made. And
// which of them can be compared with the original.

import i18next from "i18next";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import en from "../../../i18n/locales/en/editor.json";
import zh from "../../../i18n/locales/zh-CN/editor.json";
import { canCompare, versionNameOf, whyNotUsed } from "./versionNames";

const LANGUAGES = ["en", "zh-CN"];
const i18n = i18next.createInstance();
// The day's half may come after a space of its own kind.
const nameOf = (row) => LANGUAGES.map((lng) => versionNameOf(row, i18n.getFixedT(lng, "editor")).replace(/\s/g, " "));

beforeAll(() => i18n.init({ lng: "en", interpolation: { escapeValue: false }, resources: { en: { editor: en }, "zh-CN": { editor: zh } } }));

describe("a version of the photo", () => {
  it("is called by how it was made and which one of those it is, the original so", () => {
    expect([
      { via: null, number: 1 }, { via: "repaint", number: 1 }, { via: "flatten", number: 1 }, { via: "repaint", number: 12 },
    ].map(nameOf)).toEqual([["Original", "原图"], ["Repaint 1", "重绘 1"], ["New version 1", "新版本 1"], ["Repaint 12", "重绘 12"]]);
  });

  describe("that only the library has", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2026, 11, 24, 9));
    });
    afterEach(() => vi.useRealTimers());
    const made = (...at) => ({ via: "repaint", path: "/p/shot_ai-repaint.png", at: at.length ? new Date(...at).toISOString() : null });

    it("is called by the day it was made, where the user is, and by the time one of this year", () => {
      expect(nameOf(made(2026, 11, 23, 15, 4))).toEqual(["Repaint Dec 23, 3:04 PM", "重绘 12月23日 15:04"]);
      expect(nameOf(made(2025, 11, 23, 20, 30))).toEqual(["Repaint Dec 23, 2025", "重绘 2025年12月23日"]);
    });

    it("is called as its file where nobody knows when that was", () => {
      expect(nameOf(made())).toEqual(["shot_ai-repaint.png", "shot_ai-repaint.png"]);
    });
  });

  it("can be compared where its file and the original's are there to be shown", () => {
    const row = (state, canUse = true) => ({ state, canUse });
    const can = (one, original = row("ready")) => canCompare(one, original);
    expect([can(row("ready")), can(row("preparing")), can(row("changed"))]).toEqual([true, true, true]);
    for (const state of ["missing", "offline", "notInLibrary"]) expect(can(row(state, false)), state).toBe(false);
    // An edit on another version is opened without the original.
    for (const state of ["missing", "offline"]) expect(can(row("ready"), row(state, false)), state).toBe(false);
    expect(can(row("ready"), row("preparing"))).toBe(true);
  });

  it("says why the RAW can't be gone back to under a LUT, and nothing more of any other state", () => {
    const why = (state) => LANGUAGES.map((lng) => whyNotUsed({ state }, i18n.getFixedT(lng, "editor")));
    for (const text of why("lut")) expect(text).toMatch(/LUT.*RAW|RAW.*LUT/);
    for (const state of ["ready", "missing", "changed"]) expect(why(state)).toEqual([undefined, undefined]);
  });
});
