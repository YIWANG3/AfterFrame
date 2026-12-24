// Where Split's panels go: a folder that is remembered is used once it has been seen on disk,
// asked for at each opening, and one that is gone is not.

import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSplitDestination } from "./useSplitDestination";

const DIR = "/Volumes/drive/panels";
const fake = vi.hoisted(() => ({ api: { has: () => true } }));
vi.mock("../../../api", () => ({ default: fake.api }));

let root;
let to; // what the hook returned last
let stored;
function Host(props) {
  to = useSplitDestination(props);
  return null;
}
const show = (owner, originPath = "/photos/a.jpg") => act(async () => {
  root.render(<StrictMode><Host owner={owner} originPath={originPath} /></StrictMode>);
});
beforeEach(() => {
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = { ...on, nodeType: 9 };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  stored = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: (key) => stored.delete(key),
  });
  root = createRoot({ ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document });
  Object.assign(fake.api, { statDirs: vi.fn(async (dirs) => dirs), pickDirectory: vi.fn(async () => DIR) });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
const remember = () => stored.set("afterframe.pref.split.outputDir", JSON.stringify(DIR));

describe("where the panels go", () => {
  it("is a folder of their own beside the original, or beside it", async () => {
    await show("a photo");
    expect([to.outputDir, to.dir]).toEqual([null, "/photos/a_split"]);
    act(() => to.setSubfolder(false));
    expect([to.subfolder, to.dir]).toEqual([false, "/photos"]);
    expect(fake.api.statDirs).not.toHaveBeenCalled();
  });

  it("is the folder chosen, asked for from where they go now, and for the next photo as well", async () => {
    await show("a photo");
    await act(() => to.choose());
    expect(fake.api.pickDirectory).toHaveBeenCalledWith({ defaultPath: "/photos" });
    expect([to.outputDir, to.dir]).toEqual([DIR, `${DIR}/a_split`]);
    await show("another photo", "/photos/b.jpg");
    expect([to.outputDir, to.dir]).toEqual([DIR, `${DIR}/b_split`]);
    fake.api.pickDirectory = async () => null; // called off
    await act(() => to.choose());
    expect(to.outputDir).toBe(DIR);
    act(() => to.forget());
    expect([to.outputDir, stored.size]).toEqual([null, 0]);
  });

  it("is the remembered one only where it is seen on disk", async () => {
    remember();
    fake.api.statDirs = vi.fn(async () => []);
    await show(null);
    expect(fake.api.statDirs).not.toHaveBeenCalled(); // the editor is closed
    await show("a photo");
    expect(fake.api.statDirs).toHaveBeenLastCalledWith([DIR]);
    expect([to.outputDir, to.dir]).toEqual([null, "/photos/a_split"]);
    fake.api.statDirs = async (dirs) => dirs; // plugged in again
    await show("another photo");
    expect(to.outputDir).toBe(DIR);
  });

  it("is not said by an answer that comes for the photo before", async () => {
    remember();
    const answers = [];
    fake.api.statDirs = () => new Promise((resolve) => { answers.push(resolve); });
    await show("a photo");
    const late = answers.splice(0);
    await show("another photo");
    await act(async () => late.forEach((answer) => answer([DIR])));
    expect(to.outputDir).toBe(null);
    await act(async () => answers.forEach((answer) => answer([DIR])));
    expect(to.outputDir).toBe(DIR);
  });
});
