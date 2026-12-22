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

    let bag = { tool: "crop" };
    const close = testHooks().installEditor(() => bag);
    const { getTool } = page();
    expect(getTool()).toBe("crop");
    bag = { tool: "frame" };
    // The one taken before says it too: made once.
    expect([getTool(), page().getTool]).toEqual(["frame", getTool]);
    close();
    expect(Object.keys(page()).sort()).toEqual(apps);
  });

  it("leave no depth engine behind: the next photo's save is this build's again", () => {
    const close = testHooks().installEditor(() => ({}));
    testHooks().setDepthEngine(true);
    expect(testHooks().capabilitiesFor(WITHOUT_DEPTH)).toEqual({ depth: true });
    close();
    expect(testHooks().capabilitiesFor(WITHOUT_DEPTH)).toBe(WITHOUT_DEPTH);
  });
});
