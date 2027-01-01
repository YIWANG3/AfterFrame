// The tree of folders on disk says which library it is of: after a change of
// library the last one's stays on screen until the new one's comes, and what
// is opened in it must not be remembered for the new one.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import api from "../api";
import useDiskFolders from "./useDiskFolders";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
vi.mock("../components/confirm", () => ({ choose: vi.fn() }));
vi.mock("../api", () => ({ default: { has: () => true, can: () => true, listFolders: vi.fn(), getWatchedDirs: vi.fn(async () => []) } }));

let root;
let hook;
let answers;
function Host(props) {
  hook = useDiskFolders({ workspaceRef: { current: {} }, ...props });
  return null;
}
const show = (catalogKey, refreshKey) => act(async () => root.render(<Host catalogKey={catalogKey} refreshKey={refreshKey} />));
const answer = (path) => act(async () => answers.shift()({ folders: [{ path, parent: null, name: path }] }));
const shown = () => [hook.catalogKey, hook.folders.map(({ path }) => path)];

beforeEach(() => {
  answers = [];
  api.listFolders.mockReset().mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
  const events = { addEventListener() {}, removeEventListener() {} };
  const document = { ...events, nodeType: 9 };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...events, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot({ ...events, nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: document });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it("is the last library's until the new one's tree is here", async () => {
  await show("/a.afcatalog", 1);
  await answer("/photos/a");
  expect(shown()).toEqual(["/a.afcatalog", ["/photos/a"]]);
  await show("/b.afcatalog", 2);
  expect(shown()).toEqual(["/a.afcatalog", ["/photos/a"]]);
  await answer("/photos/b");
  expect(shown()).toEqual(["/b.afcatalog", ["/photos/b"]]);
});

it("is the new library's also when what was begun in the last one asks for it", async () => {
  await show("/a.afcatalog", 1);
  await answer("/photos/a");
  const { refresh } = hook;
  await show("/b.afcatalog", 1);
  await act(async () => { void refresh(); });
  await answer("/photos/b");
  expect(shown()).toEqual(["/b.afcatalog", ["/photos/b"]]);
});
