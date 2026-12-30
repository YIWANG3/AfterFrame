// Remove in the Missing view: only photos that were looked for and aren't there.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { confirm } from "../components/confirm";
import useMissingFiles from "./useMissingFiles";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key, values) => (values?.count ? `${key}:${values.count}` : key) }) }));
vi.mock("../components/confirm", () => ({ confirm: vi.fn() }));
vi.mock("../api", () => ({ default: {} }));

const pushToast = vi.fn();
let checked; // what the check of the disk says before it asks
let removed; // and what became of the ones it asked about
let workspace;
let files;
function Host() {
  files = useMissingFiles({ workspaceRef: { current: workspace }, pushToast });
  return null;
}
beforeEach(() => {
  pushToast.mockReset();
  confirm.mockReset().mockResolvedValue(true);
  checked = { missing: ["a", "b"], unsure: 0 };
  removed = { removed: 2, kept: 0, unsure: 0 };
  workspace = {
    info: { catalogPath: "/library.afcatalog" }, collectView: vi.fn(async () => ["a", "b", "c"].map((id) => ({ asset_id: id }))),
    stillMissing: vi.fn(async () => checked), deleteImageAssets: vi.fn(async () => removed),
  };
  renderToStaticMarkup(<Host />);
});
const toasts = () => pushToast.mock.calls.map(([toast]) => [toast.title, toast.message]);
const detail = () => confirm.mock.lastCall[0].detail;

it("removes the ones that are missing in the library it asked in, if they still are, and says so", async () => {
  confirm.mockImplementation(async () => { workspace.info = { catalogPath: "/other.afcatalog" }; return true; });
  await files.remove();
  expect(workspace.stillMissing.mock.calls).toEqual([[["a", "b", "c"]]]);
  expect(workspace.deleteImageAssets.mock.calls).toEqual([[[{ asset_id: "a" }, { asset_id: "b" }], { catalogPath: "/library.afcatalog", only: "missing" }]]);
  expect([detail(), toasts()]).toEqual(["missingView.removeDetail", [["missingView.removed:2", undefined]]]);
});

it("says how many there was no telling of, before it asked and after", async () => {
  checked = { missing: ["a", "b"], unsure: 1 };
  removed = { removed: 1, kept: 1, unsure: 1 };
  await files.remove(["a", "b", "c"]);
  expect([detail(), toasts()]).toEqual(["missingView.removeDetail missingView.unsure:1", [["missingView.removed:1", "missingView.unsure:2"]]]);
});

it.each([
  ["before it asks", { missing: [], unsure: 3 }, "missingView.unsure:3"],
  ["before it asks, as their files are there", { missing: [], unsure: 0 }, "missingView.allBack:3"],
])("asks nothing with none that is missing %s", async (_when, answer, title) => {
  checked = answer;
  await files.remove();
  expect([confirm.mock.calls, workspace.deleteImageAssets.mock.calls, toasts()]).toEqual([[], [], [[title, undefined]]]);
});

it.each([[2, "missingView.unsure:2"], [0, "missingView.allBack:2"]])("says why none was removed after all (%i unsure)", async (unsure, title) => {
  removed = { removed: 0, kept: 2, unsure };
  await files.remove();
  expect(toasts()).toEqual([[title, undefined]]);
});
