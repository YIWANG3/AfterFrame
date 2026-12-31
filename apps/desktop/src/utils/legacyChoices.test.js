// What people had chosen up to 0.6.1, kept under bare localStorage keys, is
// read from its pref after the update. Each module moves its own keys as it
// loads, so each case loads the module over a storage as 0.6.1 left it.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../api", () => ({ default: { platform: "darwin", capabilities: {}, has: () => false, can: () => false } }));

let store;
// Object.keys sees what is stored, as on a browser's Storage.
const storage = () => new Proxy({}, {
  get: (_, name) => ({
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)); },
    removeItem: (key) => { store.delete(key); },
  })[name],
  ownKeys: () => [...store.keys()],
  getOwnPropertyDescriptor: (_, key) => (store.has(key) ? { value: store.get(key), enumerable: true, configurable: true } : undefined),
});
beforeEach(() => {
  store = new Map();
  vi.resetModules();
  vi.stubGlobal("localStorage", storage());
});

const A = "/Users/me/a.afcatalog";
const B = "/Volumes/Photos/b: 2.afcatalog";
const CASES = [
  ["the collections page's order", () => import("../components/FoldersView"), "folders.sort", "largest", "folders.sort", "largest"],
  ["its grid or list", () => import("../components/FoldersView"), "folders.view", "list", "folders.view", "list"],
  ["its way of browsing", () => import("../components/FoldersView"), "folders.browse", "levels", "folders.browse", "levels"],
  ["the Tags page's order", () => import("../components/TagsView"), "tags.sort", "name", "tags.sort", "name"],
  ["the statistics' range", () => import("../components/StatsView"), "stats.range", "12m", "stats.range", "12m"],
  ["the sidebar's covers", () => import("../components/Sidebar"), "sidebar.folderView", "covers", "sidebar.folderView", "covers"],
  ["the sidebar's order", () => import("../components/Sidebar"), "sidebar.folderSort", "newest", "sidebar.folderSort", "newest"],
  ["the open collections of a library", () => import("../components/Sidebar"), `sidebar.folderExpanded:${A}`, '["f1","f2"]', `sidebar.folderExpanded:${A}`, ["f1", "f2"]],
  ["those of another library", () => import("../components/Sidebar"), `sidebar.folderExpanded:${B}`, '["g1"]', `sidebar.folderExpanded:${B}`, ["g1"]],
  ["a folded section", () => import("../components/SidebarSection"), "sidebar.sectionOpen:diskFolders", "0", "sidebar.sectionOpen:diskFolders", false],
  ["an open section", () => import("../components/SidebarSection"), "sidebar.sectionOpen:smart", "1", "sidebar.sectionOpen:smart", true],
  ["the pets prompt closed in a library", () => import("../components/PeopleView"), `afterframe.petsPromptDismissed.${A}`, "1", `people.petsPromptDismissed:${A}`, true],
  ["the pets prompt closed without one", () => import("../components/PeopleView"), "afterframe.petsPromptDismissed.default", "1", "people.petsPromptDismissed:default", true],
  ["a library's target folder", () => import("../hooks/targetFolder"), `afterframe-target-folder:${B}`, "f7", `targetFolder:${B}`, "f7"],
  ["what the LUT list shows", () => import("../../features/lut/renderer/useLutTool"), "afterframe.lut.view", '{"filter":"favorites","hideLog":true,"columns":2}', "lut.view", { filter: "favorites", hideLog: true, columns: 2 }],
];

describe("a choice made before 0.6.2", () => {
  it.each(CASES)("%s is kept", async (_, load, legacyKey, raw, key, value) => {
    store.set(legacyKey, raw);
    await load();
    const { readPref } = await import("./prefs");
    expect(readPref(key, "none")).toEqual(value);
    expect(store.has(legacyKey)).toBe(false);
  });

  it("add to folder, turned off, is kept; the collage's own old key counts only without the shared one", async () => {
    store.set("afterframe-add-to-folder", "0");
    store.set("afterframe-collage-add-to-folder", "1");
    const { readAddToFolder } = await import("../hooks/useAddToFolder");
    expect(readAddToFolder()).toBe(false);
    expect([...store.keys()]).toEqual(["afterframe.pref.addToFolder"]);
  });

  it("the target folder is read for its own library", async () => {
    store.set(`afterframe-target-folder:${A}`, "f1");
    store.set(`afterframe-target-folder:${B}`, "f2");
    const { readTargetFolderId, writeTargetFolderId } = await import("../hooks/targetFolder");
    expect([readTargetFolderId(A), readTargetFolderId(B)]).toEqual(["f1", "f2"]);
    writeTargetFolderId(A, null);
    expect([readTargetFolderId(A), readTargetFolderId(B)]).toEqual([null, "f2"]);
  });

  it("nothing kept, nothing written", async () => {
    await Promise.all([import("../components/FoldersView"), import("../components/Sidebar"), import("../components/PeopleView"), import("../hooks/targetFolder")]);
    expect(store.size).toBe(0);
  });
});
