// The folders of LUTs read where they are, changed: what is asked of the main process, in
// which order, when the library is read again, and what is said where one can't be added.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { hookHost } from "../../../src/testing/hookHost";
import en from "./locales/en.json";
import zh from "./locales/zh-CN.json";
import { useLutFolders } from "./useLutFolders";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../src/testing/hookHost")).hooks }));
const words = vi.hoisted(() => ({ locale: null }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key, { defaultValue }) => key.split(".").reduce((at, part) => at?.[part], words.locale) ?? defaultValue }),
}));
// `log`: what was done, in the order it was.
const main = vi.hoisted(() => ({ log: [], answer: null, removed: null, disk: null }));
vi.mock("../../../src/api", () => ({
  default: {
    addLutFolder: async (folder) => { main.log.push(["add", folder]); return main.answer; },
    removeLutFolder: async (folder) => { main.log.push(["remove", folder]); return main.removed; },
  },
}));

const folders = () => hookHost(useLutFolders, {
  reload: async () => {
    main.log.push(["reload"]);
    await main.disk;
  },
  onError: (text) => { main.log.push(["error", text]); },
}).tree;

beforeEach(() => {
  main.log = [];
  main.answer = { ok: true, folder: "/new" };
  main.removed = { ok: true };
  main.disk = null;
  words.locale = en;
});

describe("the folders of LUTs", () => {
  it("adds the one picked, and reads the library again", async () => {
    await folders().addFolder();
    expect(main.log).toEqual([["add", null], ["reload"]]);
  });

  it("points at where one is now: the new one is there before the old one goes", async () => {
    await folders().relocateFolder("/old");
    expect(main.log).toEqual([["add", null], ["remove", "/old"], ["reload"]]);
  });

  it("keeps the one that is back where it was", async () => {
    await folders().relocateFolder("/new");
    expect(main.log).toEqual([["add", null], ["reload"]]);
  });

  it("reads one no longer, and the library again", async () => {
    await folders().removeFolder("/old");
    expect(main.log).toEqual([["remove", "/old"], ["reload"]]);
  });

  it("changes nothing where none was picked", async () => {
    main.answer = { canceled: true };
    await folders().addFolder();
    await folders().relocateFolder("/old");
    expect(main.log).toEqual([["add", null], ["add", null]]);
  });

  it("says why one can't be added, in the app's language, and keeps the old one", async () => {
    for (const [locale, text] of [[en, "20 folders at most"], [zh, "最多添加 20 个文件夹"]]) {
      words.locale = locale;
      main.log = [];
      main.answer = { error: "too_many_folders" };
      await folders().addFolder();
      await folders().relocateFolder("/old");
      expect(main.log).toEqual([["add", null], ["error", text], ["add", null], ["error", text]]);
    }
  });

  it("says that a change could not be saved, in the app's language", async () => {
    for (const [locale, text] of [[en, "Couldn’t save that change. Please try again."], [zh, "没能保存这项设置，请重试。"]]) {
      words.locale = locale;
      main.log = [];
      main.answer = { error: "not_saved" };
      main.removed = { error: "not_saved" };
      await folders().addFolder();
      await folders().removeFolder("/old");
      expect(main.log).toEqual([["add", null], ["error", text], ["remove", "/old"], ["error", text]]);
    }
  });

  it("shows the new one where only the old one could not go, and says so without waiting for the disk", async () => {
    const said = [["add", null], ["remove", "/old"], ["reload"], ["error", "Couldn’t save that change. Please try again."]];
    let read;
    main.disk = new Promise((resolve) => { read = resolve; });
    main.removed = { error: "not_saved" };
    const first = folders().relocateFolder("/old");
    await vi.waitFor(() => expect(main.log).toEqual(said));

    // Tried again before the first is through: nothing is said of it afterwards.
    main.removed = { ok: true };
    const second = folders().relocateFolder("/old");
    await vi.waitFor(() => expect(main.log).toHaveLength(said.length + 3));
    read();
    await Promise.all([first, second]);
    expect(main.log).toEqual([...said, ["add", null], ["remove", "/old"], ["reload"]]);
  });

  it("says a code it has no words for as it is", async () => {
    main.answer = { error: "new_code" };
    await folders().addFolder();
    expect(main.log).toEqual([["add", null], ["error", "new_code"]]);
  });
});
