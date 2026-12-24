// window.__afterframeTest as the app and the editor put their methods there (testApi.js).

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../api", () => ({ default: { setLocale: vi.fn() } }));
vi.mock("../i18n", () => ({ default: { changeLanguage: vi.fn() } }));

import { testHooks, installTestHooks } from "../testHooks";
import { installTestApi } from "./testApi";

const WITHOUT_DEPTH = { depth: false };
const page = () => window.__afterframeTest;

beforeEach(() => {
  vi.stubGlobal("window", {});
  installTestApi();
});
afterEach(() => {
  installTestHooks(null);
  vi.unstubAllGlobals();
});

describe("the editor's methods", () => {
  it("are there while it is open, beside the app's, and read its latest bag", () => {
    let open = null;
    testHooks().installApp({ editorItem: null, setEditorItem: (item) => { open = item; }, setEditorSourceId: () => {}, workspaceRef: { current: {} } });
    page().openEditor("/photos/a.jpg");
    expect(open).toEqual({ image_path: "/photos/a.jpg", stem: "a.jpg" });
    const apps = Object.keys(page()).sort();

    let bag = { previewSource: null };
    const close = testHooks().installEditor(() => bag);
    const { getPreviewReady } = page();
    expect(getPreviewReady()).toBe(false);
    bag = { previewSource: {} };
    // The one taken before says it too: made once.
    expect([getPreviewReady(), page().getPreviewReady]).toEqual([true, getPreviewReady]);
    close();
    expect(Object.keys(page()).sort()).toEqual(apps);
  });

  it("open a photo as the app's own actions do where it is said how, and as it is where not", async () => {
    const [set, openEditor] = [vi.fn(), vi.fn(async () => "what it did")];
    testHooks().installApp({ editorItem: null, setEditorItem: set, setEditorSourceId: () => {}, workspaceRef: { current: {} }, openEditor });
    expect(await page().openEditor("/photos/a.jpg", { from: "original" })).toBe("what it did");
    expect([openEditor.mock.calls, set.mock.calls]).toEqual([[["/photos/a.jpg", { from: "original" }]], []]);
    expect(page().openEditor("/photos/a.jpg")).toBe(undefined);
    expect([openEditor.mock.calls.length, set.mock.calls.length]).toEqual([1, 1]);
  });

  it("leave no depth engine behind: the next photo's save is this build's again", () => {
    const close = testHooks().installEditor(() => ({}));
    testHooks().setDepthEngine(true);
    expect(testHooks().capabilitiesFor(WITHOUT_DEPTH)).toEqual({ depth: true });
    close();
    expect(testHooks().capabilitiesFor(WITHOUT_DEPTH)).toBe(WITHOUT_DEPTH);
  });
});
